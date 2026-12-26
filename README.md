# DeepWiki History (Chrome MV3 Extension)

Lightweight Manifest V3 Chrome extension that saves visible **DeepWiki** Q&A turns and exports any repository's saved history to Markdown.

Built in response to [`CognitionAI/deepwiki#26`](https://github.com/CognitionAI/deepwiki/issues/26) ("Chat history preservation").

## How it works

- **Local history:** The extension stores the latest 200 captured exchanges per `owner/repo` in the current Chrome profile using `chrome.storage.local`. The extension does not sync or send history to a server. Reloading a page does not erase saved history.
- **Best-effort capture:** The extension scans when a page loads, after chat changes, and when navigation changes the repository without a full reload. It saves only visible pairs in recognized DeepWiki chat markup, with nonempty text in both the question and the answer. A streaming answer can update a saved turn; restored turns are skipped only when reconciliation recognizes the transcript.
- **Serialized writes:** The MV3 service worker (`background.js`) processes captures and deletions one at a time against fresh storage, so simultaneous actions from tabs or the popup don't overwrite each other's changes with stale data.
- **Popup:** Search by repo, question, or answer to filter repository cards. Each card shows an exchange count and a short preview of the latest question, not the full transcript. **Export .md** downloads the repo's full saved history as `deepwiki-<owner>-<repo>.md`, not just matching excerpts. **Delete** and **Clear all** require a second click within three seconds. They clear stored history without pausing capture: a later transcript change in an open tab can save the visible turns again.
- **Permissions:** The only named permission is `storage`. Content scripts run only on `https://deepwiki.com/*` and `https://www.deepwiki.com/*`.

## Install (Unpacked)
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this repository folder.
3. Visit any `https://deepwiki.com/<owner>/<repo>` page and ask a question — click the extension icon to find the repo and export its saved history.

## Automated checks

`bun test` runs the helper and extension-script tests. CI also checks JavaScript syntax with Node.js and validates the manifest references.

```bash
bun test
```

## Manual smoke test in Chrome

Use a test Chrome profile or history you can safely delete.

After editing the extension, click **Reload** on its card in `chrome://extensions` first, then refresh the DeepWiki tab to inject the updated scripts.

1. Load the unpacked extension, open a live DeepWiki repository (for example, [CognitionAI/devin-cli](https://deepwiki.com/CognitionAI/devin-cli)), and ask two questions. While the second answer streams, reopen the popup to check that the earlier turn isn't duplicated. Once the answer finishes, export Markdown and confirm both questions and final answers are present.
2. Reload the repo page and confirm existing history is still in the popup. If the site restores the same transcript you just saved, confirm it doesn't create duplicate turns.
3. Follow a DeepWiki link to a different repository without reloading the tab if the site supports it. Ask another question and confirm it appears under the new repository. Ask on both repos in separate tabs around the same time and confirm both saves appear.
4. Filter by text in an answer, check that an unmatched search shows an empty state, then clear the filter. Click **Delete** once, wait for it to reset, and verify nothing was removed. Click **Delete** twice within three seconds and verify only that repo is removed. Confirm **Clear all** the same way and check the empty state. With a chat still open, ask another question, wait for an answer, and verify that visible turns can reappear in saved history.
