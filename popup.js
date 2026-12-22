/* global chrome, DeepWikiHistory */
const STORAGE_KEY = "deepwiki_threads_v1";

function downloadMarkdown(repoKey, exchanges) {
  const md = DeepWikiHistory.threadToMarkdown(repoKey, exchanges);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `deepwiki-${repoKey.replace("/", "-")}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function render() {
  const query = (document.getElementById("filter").value || "").trim().toLowerCase();
  const list = document.getElementById("list");
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const threads = data[STORAGE_KEY] || {};
  const entries = Object.entries(threads).filter(([repo, items]) => {
    if (!query) return true;
    if (repo.toLowerCase().includes(query)) return true;
    return items.some(
      (i) =>
        (i.question || "").toLowerCase().includes(query) ||
        (i.answer || "").toLowerCase().includes(query),
    );
  });

  list.textContent = "";
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = query
      ? "No saved DeepWiki threads match your filter."
      : "No saved DeepWiki Q&A threads yet. Ask a question on deepwiki.com to start recording.";
    list.appendChild(empty);
    return;
  }

  for (const [repo, items] of entries) {
    const card = document.createElement("div");
    card.className = "repo";
    const head = document.createElement("div");
    head.className = "repo-head";

    const link = document.createElement("a");
    link.className = "repo-name";
    link.href = `https://deepwiki.com/${repo}`;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = repo;

    const btns = document.createElement("div");
    btns.className = "btns";

    const exportBtn = document.createElement("button");
    exportBtn.textContent = "Export .md";
    exportBtn.addEventListener("click", () => downloadMarkdown(repo, items));

    const delBtn = document.createElement("button");
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      delete threads[repo];
      await chrome.storage.local.set({ [STORAGE_KEY]: threads });
      render();
    });

    btns.append(exportBtn, delBtn);
    head.append(link, btns);

    const meta = document.createElement("div");
    meta.className = "meta";
    const latest = items[items.length - 1];
    meta.textContent = `${items.length} exchange(s) — latest: ${(latest?.question || "").slice(0, 60)}`;

    card.append(head, meta);
    list.appendChild(card);
  }
}

document.getElementById("filter").addEventListener("input", render);
document.getElementById("clear-all").addEventListener("click", async () => {
  await chrome.storage.local.set({ [STORAGE_KEY]: {} });
  render();
});
render();
