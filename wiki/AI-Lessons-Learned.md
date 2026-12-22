# AI Lessons Learned — `deepwiki-history`

- **Keep MV3 business logic pure and testable outside Chrome:** Separating `lib/threads.js` from `content.js` and `popup.js` lets `bun test` verify URL parsing, streaming upsert deduplication, and Markdown export without a browser harness.
- **Debounce DOM mutation capture:** DeepWiki streams tokens continuously; debouncing `MutationObserver` callbacks (800 ms) and hashing visible exchanges avoids hammering `chrome.storage.local`.
