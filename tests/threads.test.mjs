import { describe, expect, it } from "bun:test";
import threadsLib from "../lib/threads.js";

const { extractRepoKey, parseDeepWikiRepo, upsertExchange, reconcileSnapshot, threadToMarkdown } = threadsLib;

const repo = "owner/repo";
const initialTime = "2026-12-22T10:00:00Z";
const later = "2026-12-22T10:01:00Z";

describe("DeepWikiHistory helpers", () => {
  it("extracts owner/repo from deepwiki URLs", () => {
    expect(extractRepoKey("https://deepwiki.com/CognitionAI/devin-cli")).toBe("CognitionAI/devin-cli");
    expect(extractRepoKey("https://deepwiki.com/CognitionAI/devin-cli/2-architecture")).toBe("CognitionAI/devin-cli");
    expect(extractRepoKey("https://example.com/a/b")).toBeNull();
    expect(extractRepoKey("https://deepwiki.com/")).toBeNull();
  });

  it("extracts repo pathnames and rejects the search route", () => {
    const searchPath = "/search/51be51d1-552a-4a0b-90ef-02eb57116cd6";
    expect(parseDeepWikiRepo("/facebook/react")).toBe("facebook/react");
    expect(parseDeepWikiRepo(searchPath)).toBeNull();
    expect(parseDeepWikiRepo(`https://deepwiki.com${searchPath}`)).toBeNull();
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

  it("accepts only HTTPS DeepWiki hosts", () => {
    expect(parseDeepWikiRepo("https://www.deepwiki.com/owner/repo")).toBe(repo);
    for (const url of [
      "http://deepwiki.com/owner/repo",
      "javascript:deepwiki.com/owner/repo",
      "https://evildeepwiki.com/owner/repo",
      "https://foo.deepwiki.com/owner/repo",
      "not a URL",
    ]) expect(parseDeepWikiRepo(url)).toBeNull();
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

describe("reconcileSnapshot", () => {
  const first = { question: "Repeat this?", answer: "First reply" };
  const second = { question: "Repeat this?", answer: "Draft" };
  const final = { ...second, answer: "Draft, now complete" };

  it("updates only the streaming turn and preserves intentionally repeated questions", () => {
    const initial = reconcileSnapshot({}, repo, [first, second], initialTime);
    const next = reconcileSnapshot(initial, repo, [first, final], later);
    expect(next[repo]).toHaveLength(2);
    expect(next[repo][0]).toBe(initial[repo][0]);
    expect(next[repo][1]).toEqual({ ...initial[repo][1], ...final, updatedAt: later });
    expect(initial[repo][1].answer).toBe("Draft");
    expect(reconcileSnapshot(next, repo, [first, final], later)).toBe(next);
  });

  it("uses the longest suffix/prefix match and appends only the remainder", () => {
    const third = { question: "One more?", answer: "Yes" };
    const initial = reconcileSnapshot({}, repo, [third, first, second], initialTime);
    const next = reconcileSnapshot(initial, repo, [first, final, third], later);
    expect(next[repo].map(({ answer }) => answer)).toEqual(["Yes", "First reply", final.answer, "Yes"]);
    expect(new Set(next[repo].map(({ id }) => id)).size).toBe(4);
  });

  it("retains different answers to the same question from separate tabs", () => {
    const initial = reconcileSnapshot({}, repo, [first], initialTime);
    const next = reconcileSnapshot(initial, repo, [second], later);
    expect(next[repo]).toHaveLength(2);
    expect(next[repo][0]).toBe(initial[repo][0]);
    expect(next[repo][1]).toMatchObject(second);
  });

  it("does not append a restored older chat already stored before newer turns", () => {
    const earlier = { question: "Before the restored chat?", answer: "Earlier answer" };
    const newer = { question: "After the restored chat?", answer: "Newer answer" };
    const initial = reconcileSnapshot({}, repo, [earlier, first, second, newer], initialTime);
    expect(reconcileSnapshot(initial, repo, [first, second], later)).toBe(initial);
  });

  it("appends only the follow-up in an older search and updates its streaming answer", () => {
    const newer = { question: "From a newer search?", answer: "Newer answer" };
    const followUp = { question: first.question, answer: "A fresh answer" };
    const completed = { ...followUp, answer: "A fresh answer, now complete" };
    const initial = reconcileSnapshot({}, repo, [first, second, newer], initialTime);
    const followedUp = reconcileSnapshot(initial, repo, [first, second, followUp], later);
    expect(followedUp[repo].map(({ answer }) => answer)).toEqual([
      first.answer, second.answer, newer.answer, followUp.answer,
    ]);
    const streamed = reconcileSnapshot(followedUp, repo, [first, second, completed], later);
    expect(streamed[repo].map(({ answer }) => answer)).toEqual([
      first.answer, second.answer, newer.answer, completed.answer,
    ]);
    expect(streamed[repo].at(-1).id).toBe(followedUp[repo].at(-1).id);
    expect(reconcileSnapshot(streamed, repo, [first, second, completed], later)).toBe(streamed);
  });

  it("updates a matching tail draft even when an older answer already matches exactly", () => {
    const done = { question: "Q", answer: "Done" };
    const draft = { question: "Q", answer: "Do" };
    const initial = reconcileSnapshot({}, repo, [done, draft], initialTime);
    const next = reconcileSnapshot(initial, repo, [done], later);
    expect(next[repo]).toHaveLength(2);
    expect(next[repo][0]).toBe(initial[repo][0]);
    expect(next[repo][1]).toEqual({ ...initial[repo][1], answer: "Done", updatedAt: later });
  });

  it("updates a non-prefix streaming rewrite after an exact preceding turn", () => {
    const draft = { question: "Where is this documented?", answer: "The [README]" };
    const rewritten = { ...draft, answer: "The README (docs/index.md)" };
    const initial = reconcileSnapshot({}, repo, [first, draft], initialTime);
    const next = reconcileSnapshot(initial, repo, [first, rewritten], later);
    expect(next[repo]).toHaveLength(2);
    expect(next[repo][0]).toBe(initial[repo][0]);
    expect(next[repo][1]).toEqual({ ...initial[repo][1], answer: rewritten.answer, updatedAt: later });
  });

  it("appends a snapshot without overlap and ignores empty input", () => {
    const initial = reconcileSnapshot({}, repo, [first], initialTime);
    const other = { question: "Unrelated", answer: "New reply" };
    expect(reconcileSnapshot(initial, repo, [other], initialTime)[repo]).toHaveLength(2);
    expect(reconcileSnapshot(initial, repo, [], later)).toBe(initial);
    expect(reconcileSnapshot(initial, repo, [{ question: " ", answer: " " }], later)).toBe(initial);
  });

  it("keeps the newest 200 without duplicating an oversized transcript on the next update", () => {
    const turns = Array.from({ length: 201 }, (_, i) => ({ question: `Question ${i}`, answer: `Reply ${i}` }));
    const initial = reconcileSnapshot({}, repo, turns, initialTime);
    const next = reconcileSnapshot(initial, repo, [...turns, first], later);
    expect(initial[repo]).toHaveLength(200);
    expect(next[repo]).toHaveLength(200);
    expect(next[repo][0]).toBe(initial[repo][1]);
    expect(next[repo].at(-1).question).toBe(first.question);
  });
});
