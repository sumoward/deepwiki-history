/* global chrome, DeepWikiHistory */
const STORAGE_KEY = "deepwiki_threads_v1";
const filter = document.getElementById("filter");
const list = document.getElementById("list");
const statusBanner = document.getElementById("status");
let renderVersion = 0;
let confirmation = null;
let confirmationTimer;
let mutationPending = false;

function showStatus(message, kind = "info") {
  statusBanner.dataset.kind = kind;
  statusBanner.textContent = message;
  statusBanner.hidden = !message;
}

function updateConfirmButtons() {
  for (const button of document.querySelectorAll("[data-confirm-key]")) {
    button.textContent = button.dataset.confirmKey === confirmation ? "Confirm?" : button.dataset.label;
    button.disabled = mutationPending;
  }
}

async function confirmMutation(key, message, success) {
  if (mutationPending) return;
  clearTimeout(confirmationTimer);
  if (confirmation !== key) {
    confirmation = key;
    updateConfirmButtons();
    confirmationTimer = setTimeout(() => {
      confirmation = null;
      updateConfirmButtons();
    }, 3000);
    return;
  }

  confirmation = null;
  mutationPending = true;
  updateConfirmButtons();
  try {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error(result?.error || "No response from the extension.");
    showStatus(success);
  } catch (error) {
    showStatus(`Could not update history: ${error.message}`, "error");
  } finally {
    mutationPending = false;
    updateConfirmButtons();
  }
}

function downloadMarkdown(repoKey, exchanges) {
  const md = DeepWikiHistory.threadToMarkdown(repoKey, exchanges);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `deepwiki-${repoKey.replace("/", "-")}.md`;
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function render() {
  const version = ++renderVersion;
  const query = filter.value.trim().toLowerCase();
  let threads;
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    threads = data[STORAGE_KEY] || {};
  } catch (error) {
    if (version === renderVersion) showStatus(`Could not load history: ${error.message}`, "read-error");
    return;
  }
  if (version !== renderVersion) return;
  if (statusBanner.dataset.kind === "read-error") showStatus("");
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
    exportBtn.addEventListener("click", () => {
      try {
        downloadMarkdown(repo, items);
        showStatus("Markdown export started.");
      } catch (error) {
        showStatus(`Could not export Markdown: ${error.message}`, "error");
      }
    });

    const delBtn = document.createElement("button");
    const key = `delete:${repo}`;
    delBtn.dataset.confirmKey = key;
    delBtn.dataset.label = "Delete";
    delBtn.title = `Delete saved history for ${repo}`;
    delBtn.addEventListener("click", () =>
      confirmMutation(key, { type: "DELETE_REPO", repo }, `Deleted saved history for ${repo}.`),
    );

    btns.append(exportBtn, delBtn);
    head.append(link, btns);

    const meta = document.createElement("div");
    meta.className = "meta";
    const latest = items[items.length - 1];
    meta.textContent = `${items.length} exchange(s) — latest: ${(latest?.question || "").slice(0, 60)}`;

    card.append(head, meta);
    list.appendChild(card);
  }
  updateConfirmButtons();
}

filter.addEventListener("input", render);
document.getElementById("clear-all").addEventListener("click", () =>
  confirmMutation("clear", { type: "CLEAR_ALL" }, "Cleared all saved history."),
);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && Object.hasOwn(changes, STORAGE_KEY)) render();
});
render();
