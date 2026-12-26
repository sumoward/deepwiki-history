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
  const searchUrl = "https://deepwiki.com/search/51be51d1-552a-4a0b-90ef-02eb57116cd6";
  const repoLink = (pathname) => Object.assign(new URL(pathname, searchUrl), visible());

  function visible(hidden = false) {
    return {
      getClientRects: () => [{}],
      closest: (selector) => hidden && selector.includes("[hidden]") ? {} : null,
    };
  }

  function liveTurn(index, { question, answer, link, hidden } = {}) {
    const panel = { innerText: answer?.trim() ? "Thought Process" : "Thinking..." };
    const reasoning = { ...visible(), innerText: "Internal research notes.", closest: () => panel };
    const body = { ...visible(), innerText: answer };
    const heading = {
      ...visible(),
      cloneNode() {
        let buttonText = "Copy link to query";
        return {
          get textContent() { return question + buttonText; },
          querySelectorAll: (selector) => selector === "button" ? [{ remove() { buttonText = ""; } }] : [],
        };
      },
    };
    return {
      ...visible(hidden),
      index,
      body,
      links: link ? [repoLink(link)] : [],
      contains: (element) => element === panel,
      querySelector: (selector) => selector === "span.text-xl" ? heading : null,
      querySelectorAll(selector) {
        if (selector === ".prose-custom") return [reasoning, body];
        if (selector.startsWith("a[href")) return this.links;
        return [];
      },
    };
  }

  function start(nodes, chrome, { url = "https://deepwiki.com/owner/one", turns = [], pageLinks = [] } = {}) {
    const timers = makeTimers();
    let onMutation;
    const listeners = {};
    const window = {
      location: new URL(url),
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
          if (selector === '[data-query-display="true"]') return turns;
          if (selector.startsWith("a[href")) return [...pageLinks, ...turns.flatMap((turn) => turn.links)];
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

  it("captures only completed, visible search turns under their linked repo", async () => {
    const question = "What is the main entry point for React Fiber?";
    const answer = "The package-level entry point is packages/react-reconciler/index.js.";
    const first = liveTurn(0, { question, answer, link: "/facebook/react" });
    const second = liveTurn(1, {
      question: "How does updateContainer schedule work?",
      answer: " ",
      link: "/facebook/react",
    });
    const hidden = liveTurn(2, { ...exchange, link: "/facebook/react", hidden: true });
    const blank = liveTurn(3, { question: " ", answer, link: "/facebook/react" });
    const sent = [];
    const capture = start([], {
      runtime: { async sendMessage(snapshot) { sent.push(snapshot); return { ok: true }; } },
    }, { url: searchUrl, turns: [first, second, hidden, blank] });

    await capture.timers.flush();
    expect(sent).toEqual([{
      type: "UPSERT_SNAPSHOT", repo: "facebook/react", exchanges: [{ question, answer }],
    }]);
    second.body.innerText = "It enqueues an update.";
    capture.onMutation();
    await capture.timers.flush();
    expect(sent[1].exchanges).toEqual([
      { question, answer },
      { question: "How does updateContainer schedule work?", answer: second.body.innerText },
    ]);
    capture.onMutation();
    await capture.timers.flush();
    expect(sent).toHaveLength(2);
  });

  it("persists the restored search transcript through the service worker on the initial scan", async () => {
    let stored = {};
    let listener;
    const chrome = {
      runtime: {
        onMessage: { addListener(fn) { listener = fn; } },
        sendMessage(message) {
          return new Promise((resolve) => listener(message, {}, resolve));
        },
      },
      storage: {
        local: { async get() { return stored; }, async set(value) { stored = value; } },
      },
    };
    load("background.js", { chrome, importScripts() {} });
    const second = { question: "How does updateContainer schedule work?", answer: "It enqueues an update." };
    const turns = [
      liveTurn(0, { ...exchange, link: "/facebook/react" }),
      liveTurn(1, { ...second, link: "/facebook/react" }),
    ];
    const capture = start([], chrome, { url: searchUrl, turns });
    await capture.timers.flush();
    expect(Object.keys(stored[key])).toEqual(["facebook/react"]);
    expect(stored[key]["facebook/react"].map(({ question, answer }) => ({ question, answer }))).toEqual([
      exchange, second,
    ]);
  });

  it("uses an unambiguous page link as fallback and keeps explicit turn repos separate", async () => {
    const turns = [
      liveTurn(0, { ...exchange, link: "/search/another-thread" }),
      liveTurn(1, { ...exchange, link: "/facebook/react" }),
    ];
    const pageLinks = [repoLink("/")];
    const sent = [];
    const capture = start([], {
      runtime: { async sendMessage(snapshot) { sent.push(snapshot); return { ok: true }; } },
    }, { url: searchUrl, turns, pageLinks });

    await capture.timers.flush();
    expect(sent.map(({ repo, exchanges }) => [repo, exchanges])).toEqual([
      ["facebook/react", [exchange, exchange]],
    ]);

    pageLinks.push(repoLink("/vuejs/core"));
    turns.push(liveTurn(2, { ...exchange, link: "/vuejs/core" }));
    capture.onMutation();
    await capture.timers.flush();
    expect(sent.slice(1).map(({ repo, exchanges }) => [repo, exchanges])).toEqual([
      ["facebook/react", [exchange]],
      ["vuejs/core", [exchange]],
    ]);
  });

  it("does not attribute an old live turn to the new repo during SPA navigation and retries failed saves", async () => {
    const turns = [liveTurn(0, { ...exchange, link: "/facebook/react" })];
    const sent = [];
    const capture = start([], {
      runtime: {
        async sendMessage(snapshot) {
          sent.push(snapshot);
          return { ok: sent.length !== 2 };
        },
      },
    }, { url: searchUrl, turns });
    await capture.timers.flush();
    capture.window.location.href = "https://deepwiki.com/vuejs/core";
    capture.listeners.currententrychange();
    await capture.timers.flush();
    expect(sent.map(({ repo }) => repo)).toEqual(["facebook/react"]);

    turns[0] = liveTurn(0, { ...exchange, link: "/vuejs/core" });
    capture.window.location.href = "https://deepwiki.com/search/another-thread";
    capture.listeners.currententrychange();
    await capture.timers.flush();
    capture.onMutation();
    await capture.timers.flush();
    expect(sent.map(({ repo }) => repo)).toEqual(["facebook/react", "vuejs/core", "vuejs/core"]);
    expect(sent[2]).toEqual(sent[1]);
  });

  it("skips a lingering linkless turn after changing repos until it clears or changes", async () => {
    const old = liveTurn(0, { ...exchange });
    const changed = liveTurn(1, { question: "Another question?", answer: "Old repo answer." });
    const turns = [old, changed];
    const sent = [];
    const capture = start([], {
      runtime: { async sendMessage(snapshot) { sent.push(snapshot); return { ok: true }; } },
    }, { url: "https://deepwiki.com/facebook/react", turns });

    await capture.timers.flush();
    expect(sent.map(({ repo }) => repo)).toEqual(["facebook/react"]);
    capture.window.location.href = "https://deepwiki.com/vuejs/core";
    capture.listeners.currententrychange();
    await capture.timers.flush();
    capture.onMutation();
    await capture.timers.flush();
    expect(sent).toHaveLength(1);

    turns.shift();
    changed.body.innerText = "New repo answer.";
    capture.onMutation();
    await capture.timers.flush();
    expect(sent[1]).toEqual({
      type: "UPSERT_SNAPSHOT",
      repo: "vuejs/core",
      exchanges: [{ question: "Another question?", answer: "New repo answer." }],
    });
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
