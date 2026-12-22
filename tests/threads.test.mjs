import { describe, expect, it } from "bun:test";
import threadsLib from "../lib/threads.js";

const { extractRepoKey, upsertExchange, threadToMarkdown } = threadsLib;

describe("DeepWikiHistory helpers", () => {
  it("extracts owner/repo from deepwiki URLs", () => {
    expect(extractRepoKey("https://deepwiki.com/CognitionAI/devin-cli")).toBe("CognitionAI/devin-cli");
    expect(extractRepoKey("https://deepwiki.com/CognitionAI/devin-cli/2-architecture")).toBe("CognitionAI/devin-cli");
    expect(extractRepoKey("https://example.com/a/b")).toBeNull();
    expect(extractRepoKey("https://deepwiki.com/")).toBeNull();
  });

  it("upserts streaming answers in place and appends new questions", () => {
    let store = {};
    store = upsertExchange(store, "owner/repo", "How does auth work?", "It uses", "2026-12-22T10:00:00Z");
    store = upsertExchange(store, "owner/repo", "How does auth work?", "It uses OAuth2.", "2026-12-22T10:00:02Z");
    expect(store["owner/repo"]).toHaveLength(1);
    expect(store["owner/repo"][0].answer).toBe("It uses OAuth2.");

    store = upsertExchange(store, "owner/repo", "Where are tests?", "Under tests/.", "2026-12-22T10:01:00Z");
    expect(store["owner/repo"]).toHaveLength(2);
  });

  it("exports clean Markdown", () => {
    const md = threadToMarkdown("owner/repo", [
      { question: "What is X?", answer: "X is a tool.", updatedAt: "2026-12-22T10:00:00Z" },
    ]);
    expect(md).toContain("# DeepWiki Q&A — owner/repo");
    expect(md).toContain("## Q: What is X?");
    expect(md).toContain("X is a tool.");
  });
});
