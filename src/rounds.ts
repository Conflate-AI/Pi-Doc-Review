/**
 * Review-round persistence and re-anchoring.
 *
 * Rounds live in a sidecar directory next to the document:
 *   docs/adr-001.md.review/round-001.json
 * Each round records the doc hash, the comments, overall feedback, focus
 * answers, and (rounds ≥ 2) the reconciliation of the previous round.
 *
 * Re-anchoring locates a previous comment's quoted text in the current
 * source: exact substring first, then whitespace-normalized. Quoted text
 * comes from rendered markdown, so matches against raw source are
 * best-effort — that's what the drift hash and quote are for.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type { PreviousComment, ResolutionStatus, ReviewRound } from "./types.ts";

export function sidecarDir(docPath: string): string {
	return `${docPath}.review`;
}

export function loadRounds(docPath: string): ReviewRound[] {
	const dir = sidecarDir(docPath);
	if (!fs.existsSync(dir)) return [];
	return fs
		.readdirSync(dir)
		.filter((f) => /^round-\d+\.json$/.test(f))
		.sort()
		.map((f) => {
			try {
				return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as ReviewRound;
			} catch {
				return null;
			}
		})
		.filter((r): r is ReviewRound => r !== null);
}

export function saveRound(docPath: string, round: ReviewRound): void {
	const dir = sidecarDir(docPath);
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, `round-${String(round.round).padStart(3, "0")}.json`);
	fs.writeFileSync(file, JSON.stringify(round, null, "\t"));
}

/** Collapse whitespace, remembering each output char's source index. */
function normMap(s: string): { text: string; map: number[] } {
	let text = "";
	const map: number[] = [];
	let lastWs = true; // trims leading whitespace
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (/\s/.test(ch)) {
			if (lastWs) continue;
			text += " ";
			map.push(i);
			lastWs = true;
		} else {
			text += ch;
			map.push(i);
			lastWs = false;
		}
	}
	while (text.endsWith(" ")) {
		text = text.slice(0, -1);
		map.pop();
	}
	return { text, map };
}

function lineAt(source: string, index: number): number {
	let line = 1;
	for (let i = 0; i < index && i < source.length; i++) {
		if (source[i] === "\n") line++;
	}
	return line;
}

function spanFor(source: string, start: number, end: number): { lineStart: number; lineEnd: number } {
	return {
		lineStart: lineAt(source, start),
		lineEnd: lineAt(source, Math.max(start, end - 1)),
	};
}

/** Locate quoted text in the current source; returns 1-based line span, or {} if not found. */
export function reAnchor(quotedText: string, source: string): { lineStart?: number; lineEnd?: number } {
	if (!quotedText.trim()) return {};

	const direct = source.indexOf(quotedText);
	if (direct >= 0) return spanFor(source, direct, direct + quotedText.length);

	const src = normMap(source);
	const quote = normMap(quotedText);
	if (!quote.text) return {};
	const idx = src.text.indexOf(quote.text);
	if (idx < 0 || idx + quote.text.length > src.map.length) return {};

	const startOrig = src.map[idx];
	const endOrig = src.map[idx + quote.text.length - 1];
	return spanFor(source, startOrig, endOrig + 1);
}

export type ResolutionClaim = { status: ResolutionStatus; note?: string };

/** Map previous-round comments onto the current doc, attaching agent claims.
 *
 * Items reopened (or left unverified) in the previous round's reconciliation
 * chain forward: they remain outstanding work even when the previous round
 * added no new comments, and stay visible until the reviewer resolves them. */
export function buildPreviousComments(
	lastRound: ReviewRound,
	source: string,
	resolutions: Map<string, ResolutionClaim>,
): PreviousComment[] {
	interface Item {
		id: string;
		severity: PreviousComment["severity"];
		quotedText: string;
		comment: string;
		section?: string;
	}
	const items: Item[] = lastRound.comments.map((c) => ({
		id: c.id,
		severity: c.severity,
		quotedText: c.quotedText,
		comment: c.comment,
		section: c.section,
	}));
	const inComments = new Set(lastRound.comments.map((c) => c.id));
	for (const r of lastRound.previousReconciliation ?? []) {
		const outstanding = r.verdict === "reopened" || r.verdict === "unverified";
		if (outstanding && !inComments.has(r.id)) {
			items.push({ id: r.id, severity: r.severity, quotedText: r.quotedText, comment: r.comment });
		}
	}
	return items.map((item) => ({
		id: item.id,
		severity: item.severity,
		quotedText: item.quotedText,
		comment: item.comment,
		section: item.section,
		...reAnchor(item.quotedText, source),
		agentClaim: resolutions.get(item.id),
	}));
}
