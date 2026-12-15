import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPreviousComments, loadRounds, reAnchor, saveRound, sidecarDir } from "../src/rounds.ts";
import type { ReviewRound } from "../src/types.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
	dirs.length = 0;
});

function makeDoc(name: string, content = "# Doc\n\nBody.\n"): { docPath: string; source: string } {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pdr-rounds-"));
	dirs.push(dir);
	const docPath = path.join(dir, name);
	fs.writeFileSync(docPath, content);
	return { docPath, source: content };
}

function round(n: number, comments: ReviewRound["comments"] = []): ReviewRound {
	return {
		round: n,
		timestamp: "2026-01-01T00:00:00Z",
		docHash: `hash-${n}`,
		overallFeedback: n === 1 ? "first pass" : undefined,
		comments,
	};
}

describe("round persistence", () => {
	it("returns empty when no sidecar exists", () => {
		const { docPath } = makeDoc("a.md");
		expect(loadRounds(docPath)).toEqual([]);
	});

	it("saves and loads rounds with zero-padded filenames", () => {
		const { docPath } = makeDoc("a.md");
		saveRound(docPath, round(1));
		saveRound(docPath, round(2));
		const dir = sidecarDir(docPath);
		expect(fs.readdirSync(dir).sort()).toEqual(["round-001.json", "round-002.json"]);
		const loaded = loadRounds(docPath);
		expect(loaded).toHaveLength(2);
		expect(loaded[0].docHash).toBe("hash-1");
		expect(loaded[1].docHash).toBe("hash-2");
		expect(loaded[0].overallFeedback).toBe("first pass");
	});

	it("skips corrupt round files instead of throwing", () => {
		const { docPath } = makeDoc("a.md");
		saveRound(docPath, round(1));
		fs.writeFileSync(path.join(sidecarDir(docPath), "round-002.json"), "{not json");
		expect(loadRounds(docPath)).toHaveLength(1);
	});
});

describe("reAnchor", () => {
	it("finds exact matches and reports their source lines", () => {
		const source = "# T\n\nfirst para\n\nsecond para here\n";
		const r = reAnchor("second para here", source);
		expect(r).toEqual({ lineStart: 5, lineEnd: 5 });
	});

	it("handles multi-line quoted text", () => {
		const source = "line one\nline two\nline three\n";
		const r = reAnchor("line one\nline two", source);
		expect(r).toEqual({ lineStart: 1, lineEnd: 2 });
	});

	it("collapses whitespace differences", () => {
		const source = "alpha  beta\n\ngamma delta\n";
		const r = reAnchor("alpha beta gamma delta", source);
		expect(r).toEqual({ lineStart: 1, lineEnd: 3 });
	});

	it("returns empty for text that is not present", () => {
		expect(reAnchor("not in here at all", "# T\n\nbody\n")).toEqual({});
		expect(reAnchor("", "# T\n")).toEqual({});
	});
});

describe("buildPreviousComments", () => {
	const source = "# T\n\nthe original text\n\nother\n";

	it("re-anchors comments and attaches agent claims", () => {
		const last = round(1, [
			{ id: "c1", severity: "blocker", lineStart: 3, lineEnd: 3, quotedText: "the original text", comment: "fix", section: "T" },
			{ id: "c2", severity: "suggestion", lineStart: 5, lineEnd: 5, quotedText: "words that are gone", comment: "old comment" },
		]);
		const prev = buildPreviousComments(
			last,
			source,
			new Map([["c1", { status: "resolved", note: "changed the wording" }]]),
		);
		expect(prev).toHaveLength(2);
		expect(prev[0].id).toBe("c1");
		expect(prev[0].lineStart).toBe(3);
		expect(prev[0].agentClaim).toEqual({ status: "resolved", note: "changed the wording" });
		// c2's quote is not in the current doc — no lines, no claim
		expect(prev[1].lineStart).toBeUndefined();
		expect(prev[1].agentClaim).toBeUndefined();
	});

	it("chains reopened items forward when the previous round has no new comments", () => {
		const { docPath } = makeDoc("chain.md", "# T\n\nstill broken text\n");
		const last: ReviewRound = {
			round: 4,
			timestamp: "2026-01-01T00:00:00Z",
			docHash: "h4",
			comments: [],
			previousReconciliation: [
				{
					id: "c-open",
					severity: "blocker",
					quotedText: "still broken text",
					comment: "this is broken",
					verdict: "reopened",
				},
				{
					id: "c-verified",
					severity: "suggestion",
					quotedText: "gone forever",
					comment: "was fine",
					verdict: "verified",
				},
			],
		};
		const prev = buildPreviousComments(last, "# T\n\nstill broken text\n", new Map());
		// only the reopened item chains forward; verified ones are settled
		expect(prev).toHaveLength(1);
		expect(prev[0].id).toBe("c-open");
		expect(prev[0].lineStart).toBe(3);
	});
});
