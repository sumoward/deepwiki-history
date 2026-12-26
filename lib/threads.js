// Pure helpers shared by content.js, popup.js, and unit tests.
(function (root) {
  const MAX_EXCHANGES = 200;

  function parseDeepWikiRepo(urlString) {
    try {
      const isPath = urlString.startsWith("/") && !urlString.startsWith("//");
      const u = new URL(urlString, isPath ? "https://deepwiki.com" : undefined);
      if (u.protocol !== "https:" || !["deepwiki.com", "www.deepwiki.com"].includes(u.hostname)) return null;
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts.length < 2 || parts[0].toLowerCase() === "search") return null;
      return `${parts[0]}/${parts[1]}`;
    } catch {
      return null;
    }
  }

  function upsertExchange(threads, repoKey, question, answer, nowIso) {
    const q = (question || "").trim();
    const a = (answer || "").trim();
    if (!repoKey || (!q && !a)) return threads;
    const next = { ...threads };
    const existing = Array.isArray(next[repoKey]) ? [...next[repoKey]] : [];
    const last = existing[existing.length - 1];
    if (last && last.question === q) {
      // Update streaming answer in place.
      existing[existing.length - 1] = { ...last, answer: a, updatedAt: nowIso };
    } else {
      existing.push({
        id: `${Date.now()}-${existing.length}`,
        question: q,
        answer: a,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    next[repoKey] = existing.slice(-MAX_EXCHANGES);
    return next;
  }

  function reconcileSnapshot(threads, repoKey, exchanges, nowIso) {
    if (!repoKey || !Array.isArray(exchanges)) return threads;
    const incoming = exchanges
      .map(({ question, answer }) => ({ question: (question || "").trim(), answer: (answer || "").trim() }))
      .filter(({ question, answer }) => question || answer)
      .slice(-MAX_EXCHANGES);
    if (!incoming.length) return threads;

    const saved = Array.isArray(threads[repoKey]) ? threads[repoKey] : [];
    function tailOverlap(turns) {
      for (let size = Math.min(saved.length, turns.length); size > 0; size--) {
        const start = saved.length - size;
        const matches = turns.slice(0, size).every(({ question, answer }, i) => {
          const stored = saved[start + i];
          if (stored.question !== question) return false;
          if (stored.answer === answer) return true;
          return i === size - 1 && (size > 1 || answer.startsWith(stored.answer) || stored.answer.startsWith(answer));
        });
        if (matches) return size;
      }
      return 0;
    }

    let remaining = incoming;
    let overlap = tailOverlap(remaining);
    if (!overlap) {
      let prefixLength = 0;
      for (let start = 0; start < saved.length && prefixLength < incoming.length; start++) {
        let size = 0;
        while (size < incoming.length && start + size < saved.length &&
          incoming[size].question === saved[start + size].question &&
          incoming[size].answer === saved[start + size].answer) size++;
        prefixLength = Math.max(prefixLength, size);
      }
      if (prefixLength === incoming.length) return threads;
      if (prefixLength) {
        remaining = incoming.slice(prefixLength);
        overlap = tailOverlap(remaining);
      }
    }

    const next = [...saved];
    if (overlap) {
      const last = next[next.length - 1];
      const { answer } = remaining[overlap - 1];
      if (last.answer !== answer) next[next.length - 1] = { ...last, answer, updatedAt: nowIso };
    }
    let idIndex = 0;
    const existingIds = new Set(saved.map(({ id }) => id));
    for (const turn of remaining.slice(overlap)) {
      let id;
      do {
        id = `${nowIso}-snapshot-${idIndex++}`;
      } while (existingIds.has(id));
      next.push({ ...turn, id, createdAt: nowIso, updatedAt: nowIso });
    }
    if (saved.length <= MAX_EXCHANGES && next.length === saved.length && next.at(-1) === saved.at(-1)) return threads;
    return { ...threads, [repoKey]: next.slice(-MAX_EXCHANGES) };
  }

  function threadToMarkdown(repoKey, exchanges) {
    const lines = [`# DeepWiki Q&A — ${repoKey}`, ""];
    for (const item of exchanges || []) {
      lines.push(`## Q: ${item.question || "(untitled)"}`);
      if (item.updatedAt) lines.push(`*Saved: ${item.updatedAt}*`);
      lines.push("", item.answer || "", "", "---", "");
    }
    return lines.join("\n").trim() + "\n";
  }

  const api = { extractRepoKey: parseDeepWikiRepo, parseDeepWikiRepo, upsertExchange, reconcileSnapshot, threadToMarkdown };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DeepWikiHistory = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
