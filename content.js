/* global chrome, DeepWikiHistory */
(() => {
  const STORAGE_KEY = "deepwiki_threads_v1";
  const CHAT = "[data-chat], [data-chat-container], [data-testid='chat'], [data-testid='chat-container'], [data-testid='chat-messages'], [role='log'], .chat-container, .chat-messages";
  const QUESTION = "[data-message-role='user'], [data-role='user'], [data-testid='question'], [data-testid='user-message'], .user-message";
  const ANSWER = "[data-message-role='assistant'], [data-role='assistant'], [data-testid='answer'], [data-testid='assistant-message'], .assistant-message, .answer-message";
  const MESSAGE = `${QUESTION}, ${ANSWER}`;
  let lastRepo = null;
  let lastSignature = "";
  let lastCollectedSignature = "";
  let staleSignature = "";

  function collectVisibleExchanges() {
    const pairs = [];
    const pending = new Map();
    for (const el of document.querySelectorAll(MESSAGE)) {
      const chat = el.closest(CHAT);
      if (!chat || !el.getClientRects().length || el.closest("[hidden], [aria-hidden='true']")) continue;
      if (el.parentElement?.closest(MESSAGE)?.closest(CHAT) === chat) continue;
      const text = (el.innerText || "").trim();
      if (!text) continue;
      if (el.matches(QUESTION)) {
        pending.set(chat, text);
      } else if (pending.has(chat)) {
        pairs.push({ question: pending.get(chat), answer: text });
        pending.delete(chat);
      }
    }
    return pairs;
  }

  async function saveSnapshot(repo, exchanges) {
    if (typeof chrome.runtime?.sendMessage === "function") {
      const result = await chrome.runtime.sendMessage({ type: "UPSERT_SNAPSHOT", repo, exchanges });
      if (!result?.ok) throw new Error(result?.error || "Could not save history.");
      return;
    }

    const data = await chrome.storage.local.get(STORAGE_KEY);
    const threads = data[STORAGE_KEY] || {};
    const next = DeepWikiHistory.reconcileSnapshot(threads, repo, exchanges, new Date().toISOString());
    if (next !== threads) await chrome.storage.local.set({ [STORAGE_KEY]: next });
  }

  async function syncNow() {
    const repo = DeepWikiHistory.parseDeepWikiRepo(window.location.href);
    const pairs = repo ? collectVisibleExchanges() : [];
    const signature = pairs.length ? JSON.stringify(pairs) : "";
    if (repo !== lastRepo) {
      staleSignature = repo && lastRepo !== null ? lastCollectedSignature : "";
      lastRepo = repo;
      lastSignature = "";
    }
    lastCollectedSignature = signature;
    if (staleSignature && signature === staleSignature) return;
    staleSignature = "";
    if (!signature || signature === lastSignature) return;
    await saveSnapshot(repo, pairs);
    lastSignature = signature;
  }

  let queue = Promise.resolve();
  const queueSync = () => {
    queue = queue.then(syncNow).catch(() => {});
  };
  let timer = null;
  const scheduleSync = () => {
    clearTimeout(timer);
    timer = setTimeout(queueSync, 800);
  };

  const observer = new MutationObserver(scheduleSync);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("popstate", scheduleSync);
  window.navigation?.addEventListener("currententrychange", scheduleSync);
  window.addEventListener("pagehide", queueSync);
  scheduleSync();
})();
