/**
 * Loopback HTTP server hosting review sessions.
 *
 * One server instance serves all concurrent reviews. Each review gets a
 * session id + token; the UI URL is /review/<id>?token=<token>. Security:
 * binds 127.0.0.1 only, rejects non-loopback Host headers, one-shot sessions
 * (submit deregisters), POST body cap, JSON only.
 */

import * as path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import * as http from "node:http";
import * as crypto from "node:crypto";
import type { SubmitPayload, ReviewOutcome, PreviousComment } from "./types.ts";
import { buildReviewPage } from "./page.ts";
import { openInFileManager } from "./open.ts";

export interface ReviewSession {
	id: string;
	token: string;
	/** Page title (doc title). */
	title: string;
	/** Doc path as invoked. */
	path: string;
	/** Annotated HTML of the document. */
	docHtml: string;
	contentHash: string;
	/** Optional agent focus questions. */
	focus: string[];
	/** Comments from the previous round, re-anchored (rounds ≥ 2). */
	previous?: PreviousComment[];
	/** 1-based round number (rounds.length + 1 when a sidecar exists). */
	roundNumber?: number;
	/** Resolved with the outcome on submit/approve/cancel. */
	resolve: (outcome: ReviewOutcome) => void;
}

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

export class ReviewServer {
	private server: http.Server | null = null;
	private port = 0;
	private sessions = new Map<string, ReviewSession>();

	/** Start the server if not already running. Returns the bound port. */
	async ensureStarted(): Promise<number> {
		if (this.server) return this.port;
		const srv = http.createServer((req, res) => this.route(req, res));
		await new Promise<void>((resolve, reject) => {
			srv.once("error", reject);
			// Bind to an ephemeral loopback port; retry on the (unlikely) race of
			// another process grabbing ours between close and reuse.
			srv.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = srv.address();
		if (!addr || typeof addr === "string") throw new Error("Failed to bind review server");
		this.server = srv;
		this.port = addr.port;
		return this.port;
	}

	get url(): string {
		return `http://127.0.0.1:${this.port}`;
	}

	/** Register a session and return its review URL. */
	register(session: Omit<ReviewSession, "id" | "token">): { url: string; session: ReviewSession } {
		const full: ReviewSession = {
			...session,
			id: crypto.randomUUID(),
			token: crypto.randomUUID(),
		};
		this.sessions.set(full.id, full);
		return { url: `${this.url}/review/${full.id}?token=${full.token}`, session: full };
	}

	/** Remove a session without resolving it (abort cleanup). */
	deregister(sessionId: string): void {
		this.sessions.delete(sessionId);
	}

	/** Number of open sessions (for tests/status). */
	get openCount(): number {
		return this.sessions.size;
	}

	async close(): Promise<void> {
		const srv = this.server;
		this.server = null;
		this.sessions.clear();
		if (!srv) return;
		await new Promise<void>((resolve) => srv.close(() => resolve()));
	}

	// ------------------------------------------------------------------
	// Routing
	// ------------------------------------------------------------------

	private route(req: IncomingMessage, res: ServerResponse): void {
		try {
			// Reject anything that claims a non-loopback host (DNS rebinding).
			const host = req.headers.host ?? "";
			const hostName = host.split(":")[0];
			if (hostName !== "127.0.0.1" && hostName !== "localhost") {
				res.writeHead(403, { "content-type": "text/plain" });
				res.end("Forbidden");
				return;
			}

			const url = new URL(req.url ?? "/", `http://127.0.0.1`);
			const parts = url.pathname.split("/").filter(Boolean);

			if (req.method === "GET" && parts[0] === "review" && parts.length === 2) {
				this.handleReviewGet(parts[1], url.searchParams.get("token"), res);
				return;
			}

			if (req.method === "POST" && parts[0] === "submit") {
				void this.handleSubmit(req, res);
				return;
			}

			if (req.method === "POST" && parts[0] === "reveal") {
				void this.handleReveal(req, res);
				return;
			}

			if (req.method === "GET" && parts.length === 0) {
				// Tokenless landing (e.g. user copied only the origin) — harmless stub.
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				res.end(
					`<!doctype html><meta charset="utf-8"><title>pi-doc-review</title>` +
						`<p>pi-doc-review is running. Open a review link from your agent session.</p>`,
				);
				return;
			}

			res.writeHead(404, { "content-type": "text/plain" });
			res.end("Not found");
		} catch (err) {
			res.writeHead(500, { "content-type": "text/plain" });
			res.end("Internal error");
			this.logError(err);
		}
	}

	private handleReviewGet(id: string, token: string | null, res: ServerResponse): void {
		const session = this.sessions.get(id);
		if (!session) {
			res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
			res.end(
				`<!doctype html><meta charset="utf-8"><title>Review not found</title>` +
					`<p>This review no longer exists (already submitted, cancelled, or the agent session ended).</p>`,
			);
			return;
		}
		if (token !== session.token) {
			res.writeHead(403, { "content-type": "text/plain" });
			res.end("Forbidden");
			return;
		}
		res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
		res.end(buildReviewPage(session));
	}

	private async handleSubmit(req: IncomingMessage, res: ServerResponse): Promise<void> {
		let body: string;
		try {
			body = await readBody(req, res, MAX_BODY_BYTES);
		} catch (err) {
			const code = err instanceof PayloadTooLargeError ? 413 : 400;
			if (code !== 413 && !res.headersSent) {
				res.writeHead(code, { "content-type": "text/plain" });
				res.end("Bad request");
			}
			return;
		}

		let payload: SubmitPayload;
		try {
			payload = JSON.parse(body) as SubmitPayload;
		} catch {
			res.writeHead(400, { "content-type": "text/plain" });
			res.end("Invalid JSON");
			return;
		}

		const session = this.sessions.get(payload?.sessionId ?? "");
		if (!session) {
			res.writeHead(404, { "content-type": "text/plain" });
			res.end("Unknown session");
			return;
		}
		if (payload.token !== session.token) {
			res.writeHead(403, { "content-type": "text/plain" });
			res.end("Forbidden");
			return;
		}

		// One-shot: deregister before resolving so a duplicate submit 404s.
		this.sessions.delete(session.id);

		const outcome: ReviewOutcome = {
			action: payload.action,
			overallFeedback: payload.overallFeedback || undefined,
			focusAnswers: payload.focusAnswers,
			comments: payload.comments,
			contentHash: session.contentHash,
			previousVerdicts: payload.previousVerdicts,
			previousNotes: payload.previousNotes,
		};

		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ ok: true }));

		session.resolve(outcome);
	}

	/** Open the reviewed doc's containing folder in the OS file browser. */
	private async handleReveal(req: IncomingMessage, res: ServerResponse): Promise<void> {
		let body: string;
		try {
			body = await readBody(req, res, MAX_BODY_BYTES);
		} catch (err) {
			if (!(err instanceof PayloadTooLargeError) && !res.headersSent) {
				res.writeHead(400, { "content-type": "text/plain" });
				res.end("Bad request");
			}
			return;
		}

		let payload: { sessionId?: string; token?: string };
		try {
			payload = JSON.parse(body) as { sessionId?: string; token?: string };
		} catch {
			res.writeHead(400, { "content-type": "text/plain" });
			res.end("Invalid JSON");
			return;
		}

		const session = this.sessions.get(payload?.sessionId ?? "");
		if (!session) {
			res.writeHead(404, { "content-type": "text/plain" });
			res.end("Unknown session");
			return;
		}
		if (payload.token !== session.token) {
			res.writeHead(403, { "content-type": "text/plain" });
			res.end("Forbidden");
			return;
		}

		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ ok: true }));

		openInFileManager(path.dirname(session.path));
	}

	private logError(err: unknown): void {
		// Keep the server alive on handler errors; report to stderr.
		console.error("[pi-doc-review]", err);
	}
}

class PayloadTooLargeError extends Error {}

function readBody(req: IncomingMessage, res: ServerResponse, maxBytes: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		let over = false;
		req.on("data", (chunk: Buffer) => {
			if (over) return;
			size += chunk.length;
			if (size > maxBytes) {
				over = true;
				chunks.length = 0;
				// Send the 413 before tearing down the socket so the client sees it.
				res.writeHead(413, { "content-type": "text/plain", connection: "close" });
				res.end("Payload too large", () => {
					req.destroy();
					reject(new PayloadTooLargeError());
				});
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => {
			if (!over) resolve(Buffer.concat(chunks).toString("utf8"));
		});
		req.on("error", (err) => {
			if (!over) reject(err);
		});
	});
}
