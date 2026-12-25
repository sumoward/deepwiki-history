/* global chrome, DeepWikiHistory, importScripts */
importScripts("lib/threads.js");

const STORAGE_KEY = "deepwiki_threads_v1";
const MUTATIONS = new Set(["UPSERT_SNAPSHOT", "DELETE_REPO", "CLEAR_ALL"]);
let queue = Promise.resolve();

async function mutate({ type, repo, exchanges }) {
  if (type !== "CLEAR_ALL" && (typeof repo !== "string" || !repo.includes("/"))) {
    throw new Error("Invalid repository.");
  }
  if (type === "UPSERT_SNAPSHOT" && (!Array.isArray(exchanges) || !exchanges.every((turn) =>
    turn && typeof turn.question === "string" && typeof turn.answer === "string"
  ))) {
    throw new Error("Invalid transcript.");
  }

  const data = await chrome.storage.local.get(STORAGE_KEY);
  const threads = data[STORAGE_KEY] || {};
  if (type === "UPSERT_SNAPSHOT") {
    const next = DeepWikiHistory.reconcileSnapshot(threads, repo, exchanges, new Date().toISOString());
    if (next !== threads) await chrome.storage.local.set({ [STORAGE_KEY]: next });
  } else if (type === "DELETE_REPO") {
    delete threads[repo];
    await chrome.storage.local.set({ [STORAGE_KEY]: threads });
  } else {
    await chrome.storage.local.set({ [STORAGE_KEY]: {} });
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!MUTATIONS.has(message?.type)) return;
  const operation = queue.then(() => mutate(message));
  queue = operation.catch(() => {});
  operation.then(
    () => sendResponse({ ok: true }),
    (error) => sendResponse({ ok: false, error: error.message }),
  );
  return true;
});
