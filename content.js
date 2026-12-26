/* global chrome, DeepWikiHistory */
(() => {
  const STORAGE_KEY = "deepwiki_threads_v1";
  const CHAT = "[data-chat], [data-chat-container], [data-testid='chat'], [data-testid='chat-container'], [data-testid='chat-messages'], [role='log'], .chat-container, .chat-messages";
  const QUESTION = "[data-message-role='user'], [data-role='user'], [data-testid='question'], [data-testid='user-message'], .user-message";
  const ANSWER = "[data-message-role='assistant'], [data-role='assistant'], [data-testid='answer'], [data-testid='assistant-message'], .assistant-message, .answer-message";
  const MESSAGE = `${QUESTION}, ${ANSWER}`;
  const TURN = '[data-query-display="true"]';
  const REPO_LINK = 'a[href^="/"]:not([href^="//"])';
  let lastRepo = null;
  let lastSignature = "";
  let lastCollectedSignature = "";
  let staleSignature = "";
  const liveSignatures = new Map();
  let liveTurnOrigins = new Map();

  function isVisible(el) {
    return el.getClientRects().length && !el.closest("[hidden], [aria-hidden='true']");
  }

  function findLinkedRepo(root) {
    const repos = new Set();
    for (const link of root.querySelectorAll(REPO_LINK)) {
      if (!isVisible(link) || link.closest(".prose-custom") || link.origin !== window.location.origin) continue;
      const repo = DeepWikiHistory.parseDeepWikiRepo(link.pathname);
      if (repo && link.pathname.replace(/\/$/, "") === `/${repo}`) repos.add(repo);
    }
    return repos.size === 1 ? repos.values().next().value : null;
  }

  function collectLiveSnapshots(turns, pageRepo) {
    const snapshots = new Map();
    const origins = new Map();
    let linkedPageRepo;
    for (const turn of turns) {
      if (!isVisible(turn)) continue;
      const heading = turn.querySelector("span.text-xl") || turn.querySelector("h1, h2, h3, h4, h5, h6");
      if (!heading || !isVisible(heading)) continue;
      const body = Array.from(turn.querySelectorAll(".prose-custom")).find((element) => {
        const disclosure = element.closest("[data-state]");
        return isVisible(element) && (!disclosure || !turn.contains(disclosure));
      });
      const answer = (body?.innerText || "").trim();
      if (!answer) continue;

      const questionNode = heading.cloneNode(true);
      for (const button of questionNode.querySelectorAll("button")) button.remove();
      const question = questionNode.textContent.trim();
      if (!question) continue;

      const turnRepo = findLinkedRepo(turn);
      if (!pageRepo && !turnRepo && linkedPageRepo === undefined) linkedPageRepo = findLinkedRepo(document);
      const repo = pageRepo || turnRepo || linkedPageRepo;
      const previous = liveTurnOrigins.get(turn);
      const previousRepo = previous?.question === question && previous.answer === answer ? previous.repo : null;
      const originRepo = turnRepo || previousRepo || repo;
      if (originRepo) origins.set(turn, { repo: originRepo, question, answer });
      if (!repo) continue;
      if (originRepo !== repo) continue;
      if (!snapshots.has(repo)) snapshots.set(repo, []);
      snapshots.get(repo).push({ question, answer });
    }
    liveTurnOrigins = origins;
    return snapshots;
  }

  function collectVisibleExchanges() {
    const pairs = [];
    const pending = new Map();
    for (const el of document.querySelectorAll(MESSAGE)) {
      const chat = el.closest(CHAT);
      if (!chat || !isVisible(el)) continue;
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
    const repo = DeepWikiHistory.parseDeepWikiRepo(window.location.pathname);
    const turns = document.querySelectorAll(TURN);
    if (turns.length) {
      const snapshots = collectLiveSnapshots(turns, repo);
      for (const savedRepo of liveSignatures.keys()) {
        if (!snapshots.has(savedRepo)) liveSignatures.delete(savedRepo);
      }
      for (const [liveRepo, exchanges] of snapshots) {
        const signature = JSON.stringify(exchanges);
        if (liveSignatures.get(liveRepo) !== signature) {
          await saveSnapshot(liveRepo, exchanges).then(() => liveSignatures.set(liveRepo, signature), () => {});
        }
      }
      return;
    }
    liveSignatures.clear();
    liveTurnOrigins.clear();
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
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributeFilter: ["href", "hidden", "aria-hidden", "data-query-display"],
  });
  window.addEventListener("popstate", scheduleSync);
  window.navigation?.addEventListener("currententrychange", scheduleSync);
  window.addEventListener("pagehide", queueSync);
  scheduleSync();
})();
