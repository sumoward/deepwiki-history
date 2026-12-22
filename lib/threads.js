// Pure helpers shared by content.js, popup.js, and unit tests.
(function (root) {
  function extractRepoKey(urlString) {
    try {
      const u = new URL(urlString);
      if (!u.hostname.endsWith("deepwiki.com")) return null;
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts.length < 2) return null;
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
    next[repoKey] = existing.slice(-200);
    return next;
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

  const api = { extractRepoKey, upsertExchange, threadToMarkdown };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.DeepWikiHistory = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
