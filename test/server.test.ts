import { afterEach, describe, expect, it } from "vitest";
import * as http from "node:http";
import { ReviewServer } from "../src/server.ts";
import type { ReviewOutcome } from "../src/types.ts";

const DOC_HTML = `<h2 data-line-start="1" data-line-end="1">Hi</h2><p data-line-start="3" data-line-end="3">Body text here.</p>`;

// setup: call register directly since it returns {url, session}.
async function setup(focus: string[] = []) {
	const server = new ReviewServer();
	const port = await server.ensureStarted();
	let resolveOutcome!: (o: ReviewOutcome) => void;
	const outcomePromise = new Promise<ReviewOutcome>((r) => (resolveOutcome = r));
	const { url, session } = server.register({
		title: "Test doc",
		path: "/tmp/test.md",
		docHtml: DOC_HTML,
		contentHash: "abc123",
		focus,
		resolve: resolveOutcome,
	});
	const origin = new URL(url).origin;
	return { server, port, url: origin, session, outcomePromise };
}

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
	for (const fn of cleanup) await fn();
	cleanup = [];
});

describe("ReviewServer", () => {
	it("binds to a loopback port and serves the review page with the token", async () => {
		const { server, url, session, outcomePromise } = await setup();
		cleanup.push(() => server.close());

		const good = await fetch(`${url}/review/${session.id}?token=${session.token}`);
		expect(good.status).toBe(200);
		const body = await good.text();
		expect(body).toContain("Test doc");
		expect(body).toContain(session.id);
		expect(body).toContain('data-line-start="3"');
		void outcomePromise;
	});

	it("rejects wrong tokens", async () => {
		const { server, url, session } = await setup();
		cleanup.push(() => server.close());
		const res = await fetch(`${url}/review/${session.id}?token=wrong`);
		expect(res.status).toBe(403);
	});

	it("404s unknown sessions", async () => {
		const { server, url } = await setup();
		cleanup.push(() => server.close());
		const res = await fetch(`${url}/review/nope?token=x`);
		expect(res.status).toBe(404);
	});

	it("rejects non-loopback Host headers (DNS rebinding guard)", async () => {
		const { server, port, session } = await setup();
		cleanup.push(() => server.close());
		// fetch() refuses to spoof the Host header; use a raw request.
		const res = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
			const req = http.request(
				{ host: "127.0.0.1", port, path: `/review/${session.id}?token=${session.token}`, headers: { host: "evil.example.com" } },
				resolve,
			);
			req.on("error", reject);
			req.end();
		});
		expect(res.statusCode).toBe(403);
	});

	it("resolves the session promise on submit and deregisters (one-shot)", async () => {
		const { server, url, session, outcomePromise } = await setup(["What about scope?"]);
		cleanup.push(() => server.close());

		const payload = {
			sessionId: session.id,
			token: session.token,
			action: "submit",
			overallFeedback: "Overall: good, tighten section 2",
			focusAnswers: { "What about scope?": "Scope is fine" },
			comments: [
				{
					id: "c1",
					severity: "blocker",
					lineStart: 3,
					lineEnd: 3,
					quotedText: "Body text here.",
					comment: "This is wrong",
					section: "Hi",
				},
			],
		};
		const res = await fetch(`${url}/submit`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
		expect(res.status).toBe(200);

		const outcome = await outcomePromise;
		expect(outcome.action).toBe("submit");
		expect(outcome.overallFeedback).toBe("Overall: good, tighten section 2");
		expect(outcome.comments?.[0]?.severity).toBe("blocker");
		expect(outcome.contentHash).toBe("abc123");

		// One-shot: second submit 404s
		const again = await fetch(`${url}/submit`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
		expect(again.status).toBe(404);
	});

	it("resolves with action approve/cancel", async () => {
		const { server, url, session, outcomePromise } = await setup();
		cleanup.push(() => server.close());
		await fetch(`${url}/submit`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ sessionId: session.id, token: session.token, action: "approve" }),
		});
		const outcome = await outcomePromise;
		expect(outcome.action).toBe("approve");
	});

	it("rejects oversized POST bodies", async () => {
		const { server, url, session } = await setup();
		cleanup.push(() => server.close());
		const big = "x".repeat(1024 * 1024 + 10);
		const res = await fetch(`${url}/submit`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ sessionId: session.id, token: session.token, action: "submit", overallFeedback: big }),
		});
		expect(res.status).toBe(413);
	});

	it("rejects invalid JSON", async () => {
		const { server, url } = await setup();
		cleanup.push(() => server.close());
		const res = await fetch(`${url}/submit`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "not json",
		});
		expect(res.status).toBe(400);
	});

	it("tokenless GET on origin returns landing page", async () => {
		const { server, url } = await setup();
		cleanup.push(() => server.close());
		const res = await fetch(`${url}/`);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain("pi-doc-review is running");
	});

	it("reveal endpoint is token-gated", async () => {
		const { server, url, session } = await setup();
		cleanup.push(() => server.close());
		// Wrong token: 403 and no file manager spawned
		const bad = await fetch(`${url}/reveal`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ sessionId: session.id, token: "wrong" }),
		});
		expect(bad.status).toBe(403);
		// Unknown session: 404
		const gone = await fetch(`${url}/reveal`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ sessionId: "nope", token: "x" }),
		});
		expect(gone.status).toBe(404);
	});
});
