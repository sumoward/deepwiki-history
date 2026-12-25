import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import DeepWikiHistory from "../lib/threads.js";

const key = "deepwiki_threads_v1";
const exchange = { question: "Question?", answer: "Answer." };
const settle = () => new Promise(setImmediate);

function load(file, globals) {
  runInNewContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { DeepWikiHistory, ...globals });
}

function makeTimers() {
  let next = 0;
  const callbacks = new Map();
  return {
    setTimeout(callback) {
      callbacks.set(++next, callback);
      return next;
    },
    clearTimeout(id) {
      callbacks.delete(id);
    },
    async flush() {
      for (const [id, fn] of callbacks) {
        callbacks.delete(id);
        fn();
      }
      await settle();
    },
  };
}

describe("content capture", () => {
  function start(nodes, chrome) {
    const timers = makeTimers();
    let onMutation;
    const listeners = {};
    const window = {
      location: { href: "https://deepwiki.com/owner/one" },
      navigation: { addEventListener(event, fn) { listeners[event] = fn; } },
      addEventListener(event, fn) { listeners[event] = fn; },
    };
    load("content.js", {
      chrome,
      ...timers,
      window,
      document: {
        body: {},
        querySelectorAll(selector) {
          return nodes.filter((node) => selector.includes(`[data-message-role='${node.role}']`));
        },
      },
      MutationObserver: class {
        constructor(fn) { onMutation = fn; }
        observe() {}
      },
    });
    return { timers, listeners, window, onMutation };
  }

  function message(role, text, chat) {
    return {
      role,
      innerText: text,
      matches: (selector) => selector.includes(`[data-message-role='${role}']`),
      closest: (selector) => selector.includes("[data-chat]") ? chat : null,
      getClientRects: () => [{}],
    };
  }

  it("scans initially, pairs only within the chat, and retries errors", async () => {
    const chat = {};
    const nodes = [
      message("user", exchange.question, chat),
      message("assistant", "Outside article", null),
      message("article", "Unrelated chat article", chat),
      message("assistant", "Other chat", {}),
      message("assistant", exchange.answer, chat),
    ];
    const sent = [];
    const capture = start(nodes, {
      runtime: {
        async sendMessage(snapshot) {
          sent.push(snapshot);
          return { ok: sent.length !== 1 };
        },
      },
    });
    await capture.timers.flush();
    expect(sent).toEqual([{ type: "UPSERT_SNAPSHOT", repo: "owner/one", exchanges: [exchange] }]);
    capture.onMutation();
    await capture.timers.flush();
    expect(sent).toEqual([sent[0], sent[0]]);
    capture.onMutation();
    await capture.timers.flush();
    expect(sent).toHaveLength(2);
  });

  it("waits for the previous repo's transcript to change or clear after SPA navigation", async () => {
    const chat = {};
    const question = message("user", exchange.question, chat);
    const answer = message("assistant", exchange.answer, chat);
    const nodes = [question, answer];
    const sent = [];
    const capture = start(nodes, {
      runtime: { async sendMessage(snapshot) { sent.push(snapshot); return { ok: true }; } },
    });
    await capture.timers.flush();
    capture.window.location.href = "https://deepwiki.com/owner/two";
    capture.listeners.currententrychange();
    await capture.timers.flush();
    capture.onMutation();
    await capture.timers.flush();
    expect(sent.map(({ repo }) => repo)).toEqual(["owner/one"]);

    answer.innerText = "Answer from repo two.";
    capture.onMutation();
    await capture.timers.flush();
    expect(sent[1]).toEqual({
      type: "UPSERT_SNAPSHOT",
      repo: "owner/two",
      exchanges: [{ ...exchange, answer: answer.innerText }],
    });

    capture.window.location.href = "https://deepwiki.com/owner/three";
    capture.listeners.currententrychange();
    await capture.timers.flush();
    nodes.length = 0;
    capture.onMutation();
    await capture.timers.flush();
    expect(sent).toHaveLength(2);
    nodes.push(question, answer);
    capture.onMutation();
    await capture.timers.flush();
    expect(sent[2]).toEqual({ ...sent[1], repo: "owner/three" });
  });

  it("skips an empty transcript and uses storage only when runtime messaging is unavailable", async () => {
    const nodes = [];
    let stored = {};
    const capture = start(nodes, {
      storage: { local: { async get() { return stored; }, async set(value) { stored = value; } } },
    });
    await capture.timers.flush();
    expect(stored).toEqual({});
    const chat = {};
    nodes.push(message("user", exchange.question, chat), message("assistant", exchange.answer, chat));
    capture.onMutation();
    await capture.timers.flush();
    expect(stored[key]["owner/one"][0]).toMatchObject(exchange);
  });
});

describe("background storage", () => {
  it("keeps writes ordered, recovers after errors, and handles empty snapshots", async () => {
    let listener;
    let store = {};
    let rejectWrite = false;
    load("background.js", {
      importScripts: (path) => expect(path).toBe("lib/threads.js"),
      chrome: {
        runtime: { onMessage: { addListener(fn) { listener = fn; } } },
        storage: {
          local: {
            async get() { return { [key]: structuredClone(store) }; },
            async set(value) {
              if (rejectWrite) {
                rejectWrite = false;
                throw new Error("quota exceeded");
              }
              store = value[key];
            },
          },
        },
      },
    });
    const send = (type, repo, exchanges) => new Promise((resolve) => {
      expect(listener({ type, repo, exchanges }, {}, resolve)).toBe(true);
    });
    await Promise.all([
      send("UPSERT_SNAPSHOT", "owner/one", [exchange]),
      send("UPSERT_SNAPSHOT", "owner/two", [exchange]),
    ]);
    expect(Object.keys(store)).toEqual(["owner/one", "owner/two"]);
    rejectWrite = true;
    const replies = await Promise.all([
      send("DELETE_REPO", "owner/one"),
      send("DELETE_REPO", "owner/two"),
      send("UPSERT_SNAPSHOT", "owner/three", []),
    ]);
    expect(replies).toEqual([{ ok: false, error: "quota exceeded" }, { ok: true }, { ok: true }]);
    expect(Object.keys(store)).toEqual(["owner/one"]);
    expect(await send("CLEAR_ALL")).toEqual({ ok: true });
    expect(store).toEqual({});
  });
});

describe("popup safeguards", () => {
  function makeElement() {
    const listeners = {};
    return {
      dataset: {},
      children: [],
      value: "",
      hidden: true,
      set textContent(value) {
        this.text = value;
        this.children = [];
      },
      get textContent() { return this.text; },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.append(child); },
      addEventListener(name, fn) { listeners[name] = fn; },
      click() { return listeners.click?.(); },
      input() { return listeners.input?.(); },
    };
  }

  it("confirms deletion, refreshes and filters history, and reports errors and export", async () => {
    const timers = makeTimers();
    const filter = makeElement();
    const list = makeElement();
    const status = makeElement();
    const clear = makeElement();
    Object.assign(clear.dataset, { confirmKey: "clear", label: "Clear all" });
    const elements = { filter, list, status, "clear-all": clear };
    const newestButtons = () => list.children[0].children[0].children[1].children;
    const sent = [];
    let readFails = true;
    let reply = { ok: true };
    let store = {};
    let onChanged;
    load("popup.js", {
      ...timers,
      Blob,
      URL: { createObjectURL: () => "blob:mock", revokeObjectURL() {} },
      document: {
        getElementById: (id) => elements[id],
        createElement: makeElement,
        querySelectorAll() {
          return [clear, ...list.children.flatMap((card) => card.children[0]?.children[1]?.children[1] || [])];
        },
      },
      chrome: {
        storage: {
          local: { async get() { if (readFails) throw new Error("unavailable"); return { [key]: store }; } },
          onChanged: { addListener(fn) { onChanged = fn; } },
        },
        runtime: { async sendMessage(message) { sent.push(message); return reply; } },
      },
    });
    await settle();
    expect(status.textContent).toContain("Could not load history");
    readFails = false;
    onChanged({ [key]: {} }, "local");
    await settle();
    expect(status.hidden).toBe(true);
    expect(list.children[0].textContent).toContain("No saved DeepWiki Q&A threads yet");

    store = { "owner/one": [exchange] };
    onChanged({ [key]: {} }, "local");
    await settle();
    filter.value = "answer";
    await filter.input();
    const [exportButton, remove] = newestButtons();
    await exportButton.click();
    expect(status.textContent).toContain("Markdown export started");
    await remove.click();
    expect(remove.textContent).toBe("Confirm?");
    expect(sent).toEqual([]);
    await timers.flush();
    expect(remove.textContent).toBe("Delete");
    await remove.click();
    await remove.click();
    expect(sent).toEqual([{ type: "DELETE_REPO", repo: "owner/one" }]);
    expect(status.textContent).toContain("Deleted saved history");

    reply = { ok: false, error: "unavailable" };
    await clear.click();
    expect(clear.textContent).toBe("Confirm?");
    await clear.click();
    expect(sent.at(-1)).toEqual({ type: "CLEAR_ALL" });
    expect(status.textContent).toBe("Could not update history: unavailable");
  });
});
