/**
 * pi-doc-review — browser-based markdown document review for pi-coding-agent.
 *
 * Registers a `review_doc` tool. When the agent calls it, the extension renders
 * the markdown file (GFM) with source line annotations, serves it on a loopback
 * HTTP server, opens a browser tab, and blocks until the user submits inline
 * comments and/or overall feedback, approves, or cancels. The structured
 * feedback is returned as the tool result.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { Type } from "typebox";
import type { Static } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { AgentToolResult } from "@earendil-works/pi-agent-core";
import { StringEnum } from "@earendil-works/pi-ai";
import { renderMarkdown } from "./render.ts";
import { ReviewServer } from "./server.ts";
import { openInBrowser } from "./open.ts";
import { loadRounds, saveRound, buildPreviousComments } from "./rounds.ts";
import type { ReviewOutcome, PreviousComment, ResolutionStatus } from "./types.ts";

const MARKDOWN_EXTS = new Set([".md", ".markdown", ".mdx"]);

const ReviewDocParams = Type.Object({
	path: Type.String({ description: "Path to the markdown document to review (absolute, or relative to the working directory)" }),
	focus: Type.Optional(
		Type.Array(Type.String(), {
			description: "Optional questions the reviewer should specifically answer during review. Keep short — shown as a banner in the review UI",
		}),
	),
	title: Type.Optional(Type.String({ description: "Display title for the review page. Defaults to the first H1 heading or the file name" })),
	resolutions: Type.Optional(
		Type.Array(
			Type.Object({
				commentId: Type.String({ description: "id of the previous-round comment (from the prior review result)" }),
				status: StringEnum(["resolved", "addressed-differently", "carried-over"] as const),
				note: Type.Optional(Type.String({ description: "Brief explanation — required for addressed-differently" })),
			}),
			{
				description:
					"When re-reviewing after fixing the doc: what you did about each previous-round comment. " +
					"The reviewer will verify these claims in the UI — they are not final until confirmed.",
			},
		),
	),
});

type ReviewDocParamsT = Static<typeof ReviewDocParams>;

// ---------------------------------------------------------------------------
// Result formatting
// ---------------------------------------------------------------------------

function formatOutcome(
	params: ReviewDocParamsT,
	resolvedPath: string,
	outcome: ReviewOutcome,
	roundCtx: { roundNumber: number; previous: PreviousComment[] },
): string {
	if (outcome.action === "approve") {
		const comments = outcome.comments ?? [];
		let text = `Document review: ${resolvedPath}\nStatus: APPROVED — the reviewer approved the document with no changes requested.`;
		if (outcome.overallFeedback) text += `\nReviewer note: ${outcome.overallFeedback}`;
		if (comments.length > 0) {
			text += `\n\nThe reviewer approved despite ${comments.length} open comment${comments.length === 1 ? "" : "s"} (for the record, no action required unless you disagree):`;
			comments.forEach((c, i) => {
				const range = c.lineStart === c.lineEnd ? `L${c.lineStart}` : `L${c.lineStart}–${c.lineEnd}`;
				const section = c.section ? ` (§ ${c.section})` : "";
				text += `\n${i + 1}. [${c.severity}] ${range}${section}: "${truncate(c.quotedText, 200)}"\n   ${c.comment}`;
			});
		}
		text += formatFocusAnswers(outcome);
		return text;
	}

	if (outcome.action === "cancel") {
		let text = `Document review of ${resolvedPath} was CANCELLED by the user before any feedback was given.`;
		if (outcome.overallFeedback) text += `\nReviewer said: ${outcome.overallFeedback}`;
		text += `\nStop and wait for the user's next instruction. Do not revise or retry the document unless asked.`;
		return text;
	}

	// submit == changes requested
	const comments = outcome.comments ?? [];
	const lines: string[] = [];
	const roundTag = roundCtx.roundNumber > 1 ? ` (round ${roundCtx.roundNumber})` : ``;
	const reopenedCount = Object.values(outcome.previousVerdicts ?? {}).filter((v) => v === "reopened").length;
	const countTag = [`${comments.length} comment${comments.length === 1 ? "" : "s"}`, ...(reopenedCount > 0 ? [`${reopenedCount} reopened`] : [])].join(", ");
	lines.push(`## Document review: ${resolvedPath}${roundTag}`);
	lines.push(`Status: CHANGES REQUESTED (${countTag})`);

	lines.push(formatReconciliation(roundCtx.previous, outcome));

	if (outcome.overallFeedback) {
		lines.push(``, `### Overall feedback`, outcome.overallFeedback);
	}

	if (comments.length > 0) {
		lines.push(``, `### Comments`);
		comments.forEach((c, i) => {
			const range = c.lineStart === c.lineEnd ? `L${c.lineStart}` : `L${c.lineStart}–${c.lineEnd}`;
			const section = c.section ? ` (§ ${c.section})` : "";
			lines.push(`${i + 1}. [${c.severity}] ${range}${section} (id ${c.id}): "${truncate(c.quotedText, 200)}"`, `   ${c.comment}`);
		});
		lines.push(
			``,
			`Note: line numbers refer to the version the reviewer read (hash ${outcome.contentHash ?? "n/a"}).`,
			`If the file changed since, locate sections by the quoted text instead.`,
		);
	}

	lines.push(formatFocusAnswers(outcome));
	return lines.join(`\n`).trimEnd();
}

function formatReconciliation(previous: PreviousComment[], outcome: ReviewOutcome): string {
	if (previous.length === 0) return ``;
	const verdicts = outcome.previousVerdicts ?? {};
	const lines = [``, `### Previous-round comments (check these against your fixes)`];
	previous.forEach((pc) => {
		const v = verdicts[pc.id] ?? "unverified";
		const marker =
			v === "verified"
				? "VERIFIED-FIXED (no action)"
				: v === "reopened"
					? "REOPENED-NOT-FIXED (still outstanding — address in the next revision)"
					: "UNVERIFIED (treat as not fixed unless the reviewer confirms otherwise)";
		const loc = pc.lineStart
			? pc.lineStart === pc.lineEnd
				? `L${pc.lineStart}`
				: `L${pc.lineStart}–${pc.lineEnd}`
			: `not locatable in current doc`;
		const section = pc.section ? ` (§ ${pc.section})` : "";
		const claim = pc.agentClaim
			? `agent claimed: ${pc.agentClaim.status}${pc.agentClaim.note ? ` (${pc.agentClaim.note})` : ""}`
			: `no agent claim`;
		const why = v === "reopened" && outcome.previousNotes?.[pc.id] ? `\n  Reopened because: ${outcome.previousNotes[pc.id]}` : ``;
		lines.push(
			`- [${marker}] [${pc.severity}] ${loc}${section} (${pc.id})`,
			`  Original: "${truncate(pc.quotedText, 160)}" — ${truncate(pc.comment, 200)}`,
			`  ${claim}${why}`,
		);
	});
	return lines.join(`\n`);
}

function formatFocusAnswers(outcome: ReviewOutcome): string {
	const answers = outcome.focusAnswers ?? {};
	const keys = Object.keys(answers);
	if (keys.length === 0) return ``;
	const lines = [``, `### Answers to your focus questions`];
	for (const q of keys) lines.push(`- Q: ${q}`, `  A: ${answers[q]}`);
	return lines.join(`\n`);
}

function truncate(s: string, n: number): string {
	const flat = s.replace(/\s+/g, ` `).trim();
	return flat.length > n ? flat.slice(0, n - 1) + `…` : flat;
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
	const server = new ReviewServer();

	pi.on("session_shutdown", async () => {
		await server.close();
	});

	pi.registerTool({
		name: `review_doc`,
		label: `Review document`,
		description:
			`Open a markdown document in the user's browser for review and wait for their feedback. ` +
			`The user can highlight sections, attach comments (with severity: blocker/suggestion/question), ` +
			`and give overall feedback, then submit; or approve the document outright; or cancel. ` +
			`Use after writing or revising a document the user asked to review (PRDs, ADRs, design docs, drafts). ` +
			`Returns structured comments with source line numbers, quoted text, severity, and comment ids. ` +
			`Review rounds: if this doc was reviewed before, the previous round's comments appear in the result ` +
			`under "Previous-round comments" — after fixing the doc, call review_doc again and pass ` +
			`resolutions describing what you did about each previous comment (resolved / addressed-differently / carried-over); ` +
			`the reviewer verifies those claims in the UI. Reopened or unverified comments remain outstanding — ` +
				`address them in the next revision. ` +
			`IMPORTANT: on a cancelled result, stop and wait for the user's next instruction — do not retry or revise unless asked. ` +
			`This tool blocks until the user acts; there is no timeout.`,
		promptSnippet: `Review a markdown document in the browser and return the user's inline comments and verdict`,
		promptGuidelines: [
			`Use review_doc after writing or substantially revising a markdown document when the user wants to review it — pass the file path and optionally focus questions to answer during review.`,
		],
		parameters: ReviewDocParams,

		async execute(_toolCallId, params: ReviewDocParamsT, signal, onUpdate, ctx) {
			void onUpdate;

			// Resolve + validate the file
			const cwd = (ctx as { cwd?: string } | undefined)?.cwd ?? process.cwd();
			const resolvedPath = path.resolve(cwd, params.path);
			let source: string;
			try {
				const stat = fs.statSync(resolvedPath);
				if (!stat.isFile()) throw new Error(`not a file`);
				source = fs.readFileSync(resolvedPath, `utf8`);
			} catch (err) {
				return {
					content: [
						{
							type: `text`,
							text: `Cannot review ${params.path}: file not readable (${err instanceof Error ? err.message : String(err)}). Check the path and try again.`,
						},
					],
					isError: true,
					details: undefined,
				} satisfies AgentToolResult;
			}
			if (!MARKDOWN_EXTS.has(path.extname(resolvedPath).toLowerCase())) {
				return {
					content: [
						{
							type: `text`,
							text: `Cannot review ${params.path}: not a markdown file (.md, .markdown, .mdx).`,
						},
					],
					isError: true,
					details: undefined,
				} satisfies AgentToolResult;
			}

			// Title: explicit > first H1 > basename
			const h1 = /^#\s+(.+)$/m.exec(source);
			const title = params.title?.trim() || h1?.[1]?.trim() || path.basename(resolvedPath);

			// Review rounds: sidecar from previous reviews of this doc
			const rounds = loadRounds(resolvedPath);
			const lastRound = rounds[rounds.length - 1] ?? null;
			const resMap = new Map<string, { status: ResolutionStatus; note?: string }>(
				(params.resolutions ?? []).map((r) => [r.commentId, { status: r.status as ResolutionStatus, note: r.note }]),
			);
			const previous = lastRound ? buildPreviousComments(lastRound, source, resMap) : [];
			const roundNumber = rounds.length + 1;

			// Render + serve, then block on the user's verdict
			const { html, contentHash } = await renderMarkdown(source);
			await server.ensureStarted();

			const outcome = await new Promise<ReviewOutcome>((resolve, reject) => {
				const { url: sessionUrl, session } = server.register({
					title,
					path: resolvedPath,
					docHtml: html,
					contentHash,
					focus: params.focus ?? [],
					previous,
					roundNumber,
					resolve: (o) => {
						signal?.removeEventListener(`abort`, onAbort);
						resolve(o);
					},
				});

				const onAbort = () => {
					// Clean up the session so the browser tab can't resolve a dead tool call.
					server.deregister(session.id);
					reject(signal?.reason ?? new Error(`Review aborted`));
				};
				if (signal) {
					if (signal.aborted) {
						onAbort();
						return;
					}
					signal.addEventListener(`abort`, onAbort, { once: true });
				}

				openInBrowser(sessionUrl);
			});

			// Persist the round on changes-requested (approve/cancel leave history as-is)
			if (outcome.action === "submit") {
				const reconciliation = previous.map((pc) => ({
					id: pc.id,
					severity: pc.severity,
					quotedText: pc.quotedText,
					comment: pc.comment,
					agentClaim: pc.agentClaim,
					verdict: outcome.previousVerdicts?.[pc.id] ?? ("unverified" as const),
					reviewerNote: outcome.previousNotes?.[pc.id],
				}));
				saveRound(resolvedPath, {
					round: roundNumber,
					timestamp: new Date().toISOString(),
					docHash: contentHash,
					overallFeedback: outcome.overallFeedback,
					focusAnswers: outcome.focusAnswers,
					comments: outcome.comments ?? [],
					...(previous.length ? { previousReconciliation: reconciliation } : {}),
				});
			}

			return {
				content: [
					{
						type: `text`,
						text: formatOutcome(params, resolvedPath, outcome, { roundNumber, previous }),
					},
				],
				details: {
					action: outcome.action,
					commentCount: outcome.comments?.length ?? 0,
					round: roundNumber,
				},
			} satisfies AgentToolResult;
		},
	});
}
