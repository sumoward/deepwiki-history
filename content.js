/* global chrome, DeepWikiHistory */
(() => {
  const STORAGE_KEY = "deepwiki_threads_v1";
  let lastSavedHash = "";

  function collectVisibleExchanges() {
    // DeepWiki renders user prompts and markdown responses in chat/QA blocks.
    // Query resilient semantic selectors and fall back to article/prose pairs.
    const pairs = [];
    const articles = Array.from(document.querySelectorAll("main article, [data-message-role], .prose"));
    let pendingQ = "";
    for (const el of articles) {
      const role = el.getAttribute("data-message-role") || "";
      const text = (el.innerText || "").trim();
      if (!text) continue;
      if (role === "user" || el.matches("[data-testid*='question'], .user-message")) {
        pendingQ = text;
      } else if (pendingQ) {
        pairs.push({ question: pendingQ, answer: text });
        pendingQ = "";
      }
    }
    return pairs;
  }

  async function syncNow() {
    const repoKey = DeepWikiHistory.extractRepoKey(window.location.href);
    if (!repoKey) return;
    const pairs = collectVisibleExchanges();
    if (!pairs.length) return;
    const hash = JSON.stringify(pairs);
    if (hash === lastSavedHash) return;
    lastSavedHash = hash;

    const data = await chrome.storage.local.get(STORAGE_KEY);
    let threads = data[STORAGE_KEY] || {};
    const now = new Date().toISOString();
    for (const p of pairs) {
      threads = DeepWikiHistory.upsertExchange(threads, repoKey, p.question, p.answer, now);
    }
    await chrome.storage.local.set({ [STORAGE_KEY]: threads });
  }

  let timer = null;
  const scheduleSync = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      syncNow().catch(() => {});
    }, 800);
  };

  const observer = new MutationObserver(scheduleSync);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener("beforeunload", () => {
    syncNow().catch(() => {});
  });
})();
