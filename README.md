# DeepWiki History (Chrome MV3 Extension)

Lightweight Manifest V3 Chrome extension that automatically saves your **DeepWiki** (`https://deepwiki.com/*`) Q&A threads locally across reloads and exports any repository's thread to Markdown.

Built in response to [`CognitionAI/deepwiki#26`](https://github.com/CognitionAI/deepwiki/issues/26) ("Chat history preservation").

## Features
- **Automatic local capture** per `owner/repo` via `chrome.storage.local` (100% local, zero external servers).
- **Streaming-safe upsert** so incremental answers update the same exchange cleanly instead of duplicating rows.
- **Popup search & 1-click Markdown export** (`deepwiki-<owner>-<repo>.md`).

## Install (Unpacked)
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select this repository folder.
3. Visit any `https://deepwiki.com/<owner>/<repo>` page and ask a question — click the extension icon to browse or export saved threads.

## Test
```bash
bun test
```
