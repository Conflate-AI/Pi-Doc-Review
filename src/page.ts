/**
 * Builds the self-contained review page HTML for a session.
 *
 * Vanilla JS, no build step, no external assets. Client features:
 * - rendered doc (server-annotated with data-line-start/end)
 * - text selection → floating comment bubble (severity + text)
 * - CSS Custom Highlight API renders comment ranges in the doc
 * - sidebar: overall feedback, focus answers, comment list
 * - footer: Submit feedback / Approve / Cancel
 * - localStorage autosave keyed by session id
 */

import type { ReviewSession } from "./server.ts";
import type { Comment, Severity } from "./types.ts";

/** Dark-palette custom properties, injected into both the prefers-color-scheme
 * media block and the [data-theme="dark"] override. */
const DARK_VARS = [
	"\t\t--bg: #0d1117; --fg: #e6edf3; --muted: #8b949e; --border: #30363d;",
	"\t\t--accent: #2f81f7; --sidebar-bg: #161b22;",
	"\t\t--blocker: #f85149; --blocker-bg: rgba(248,81,73,0.16);",
	"\t\t--suggestion: #d29922; --suggestion-bg: rgba(187,128,9,0.16);",
	"\t\t--question: #ab7df8; --question-bg: rgba(163,113,247,0.16);",
	"\t\t--primary-bg: #238636; --primary-bg-hover: #2ea043;",
	"\t\t--approve-bg: #1f6feb; --approve-bg-hover: #388bfd;",
	"\t\t--overlay-bg: rgba(1,4,9,0.85); --modal-scrim: rgba(1,4,9,0.6);",
	"\t\t--float-shadow: 0 8px 24px rgba(1,4,9,0.6);",
].join("\n");

function jsonForScript(value: unknown): string {
	return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function buildReviewPage(session: ReviewSession): string {
	const boot = {
		sessionId: session.id,
		token: session.token,
		title: session.title,
		path: session.path,
		contentHash: session.contentHash,
		focus: session.focus,
		previous: session.previous ?? [],
		roundNumber: session.roundNumber ?? 1,
	};

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review: ${escapeHtml(session.title)}</title>
<script>try{var m=localStorage.getItem("pi-doc-review:theme");if(m==="light"||m==="dark")document.documentElement.dataset.theme=m;}catch(e){}</script>
<style>
:root {
	color-scheme: light;
	--bg: #ffffff; --fg: #1f2328; --muted: #656d76; --border: #d1d9e0;
	--accent: #0969da; --sidebar-bg: #f6f8fa;
	--blocker: #cf222e; --blocker-bg: #ffebe9;
	--suggestion: #9a6700; --suggestion-bg: #fff8c5;
	--question: #8250df; --question-bg: #fbefff;
	--primary-bg: #1f883d; --primary-bg-hover: #1a7f37;
	--approve-bg: #0969da; --approve-bg-hover: #0757ba;
	--overlay-bg: rgba(255,255,255,0.9); --modal-scrim: rgba(31,35,40,0.4);
	--float-shadow: 0 8px 24px rgba(140,149,159,0.3);
}
@media (prefers-color-scheme: dark) {
	:root:not([data-theme="light"]) {
		color-scheme: dark;
${DARK_VARS}
	}
}
:root[data-theme="dark"] {
	color-scheme: dark;
${DARK_VARS}
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; height: 100%; }
body {
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
	color: var(--fg); background: var(--bg); display: flex; flex-direction: column;
}
header {
	display: flex; align-items: center; gap: 12px; padding: 10px 20px;
	border-bottom: 1px solid var(--border); flex-shrink: 0;
}
header .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--suggestion); }
header h1 { font-size: 15px; margin: 0; font-weight: 600; }
header .path { color: var(--muted); font-size: 12px; font-family: ui-monospace, monospace; cursor: pointer; }
header .path:hover { text-decoration: underline; color: var(--fg); }
#layout { display: flex; flex: 1; min-height: 0; }
#doc {
	flex: 1; overflow-y: auto; padding: 32px 48px 120px; min-width: 0;
}
#doc article { max-width: 860px; margin: 0 auto; line-height: 1.6; font-size: 15px; }
#doc h1, #doc h2, #doc h3 { line-height: 1.25; margin-top: 24px; margin-bottom: 12px; }
#doc pre { background: var(--sidebar-bg); padding: 12px; border-radius: 6px; overflow-x: auto; }
#doc code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.9em; }
#doc pre code { background: none; padding: 0; }
#doc code { background: var(--sidebar-bg); padding: 0.2em 0.4em; border-radius: 4px; }
#doc table { border-collapse: collapse; }
#doc th, #doc td { border: 1px solid var(--border); padding: 6px 12px; }
#doc blockquote { border-left: 3px solid var(--border); margin-left: 0; padding-left: 16px; color: var(--muted); }
#sidebar {
	width: 340px; flex-shrink: 0; border-left: 1px solid var(--border);
	background: var(--sidebar-bg); display: flex; flex-direction: column; overflow: hidden;
}
#sidebar .pane { padding: 14px; overflow-y: auto; flex: 1; }
#sidebar h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); margin: 0 0 8px; }
#sidebar label { display: block; font-size: 13px; font-weight: 600; margin: 14px 0 4px; }
#sidebar label:first-child { margin-top: 0; }
textarea, input[type=text] {
	width: 100%; border: 1px solid var(--border); border-radius: 6px;
	padding: 8px; font: inherit; font-size: 13px; resize: vertical; background: var(--bg);
}
#overall { min-height: 72px; }
.focus-item { margin-bottom: 10px; }
.focus-item .q { font-size: 13px; margin-bottom: 4px; }
#comment-list { list-style: none; margin: 8px 0 0; padding: 0; }
#comment-list li {
	background: var(--bg); border: 1px solid var(--border); border-radius: 6px;
	padding: 8px 10px; margin-bottom: 8px; font-size: 13px;
}
#comment-list .meta { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; }
#comment-list .lines { color: var(--muted); font-family: ui-monospace, monospace; font-size: 11px; }
#comment-list .quote { color: var(--muted); font-style: italic; margin: 4px 0; border-left: 2px solid var(--border); padding-left: 8px; }
#comment-list .text { white-space: pre-wrap; }
#comment-list .del { margin-left: auto; background: none; border: none; color: var(--muted); cursor: pointer; font-size: 14px; padding: 0 2px; }
#comment-list .del:hover { color: var(--blocker); }
/* Table of contents */
#toc-box { border: 1px solid var(--border); border-radius: 6px; background: var(--bg); margin-bottom: 6px; }
#toc-box summary {
	cursor: pointer; font-size: 12px; font-weight: 600; text-transform: uppercase;
	letter-spacing: 0.05em; color: var(--muted); padding: 8px 10px; user-select: none;
}
#toc { max-height: 220px; overflow-y: auto; padding: 0 6px 8px; }
#toc a {
	display: block; text-decoration: none; color: var(--fg); font-size: 13px;
	padding: 3px 8px; border-radius: 4px; border-left: 2px solid transparent;
	white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
}
#toc a:hover { background: var(--sidebar-bg); }
#toc a.lvl2 { padding-left: 22px; }
#toc a.lvl3 { padding-left: 36px; }
#toc a.active { border-left-color: var(--accent); color: var(--accent); font-weight: 600; }
#toc a .toc-count { color: var(--suggestion); font-size: 11px; font-weight: 600; margin-left: 5px; }
.sev { display: inline-block; font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 10px; }
.sev-blocker { background: var(--blocker-bg); color: var(--blocker); }
.sev-suggestion { background: var(--suggestion-bg); color: var(--suggestion); }
.sev-question { background: var(--question-bg); color: var(--question); }
footer {
	display: flex; align-items: center; gap: 10px; padding: 12px 20px;
	border-top: 1px solid var(--border); background: var(--bg); flex-shrink: 0;
}
footer .count { color: var(--muted); font-size: 13px; margin-right: auto; }
button {
	font: inherit; font-size: 13px; font-weight: 600; padding: 7px 16px;
	border-radius: 6px; border: 1px solid var(--border); background: var(--bg);
	color: var(--fg); cursor: pointer;
}
button:hover { background: var(--sidebar-bg); }
button:disabled { opacity: 0.5; cursor: not-allowed; }
button.primary { background: var(--primary-bg); border-color: rgba(31,35,40,0.15); color: #fff; }
button.primary:hover { background: var(--primary-bg-hover); }
button.approve { background: var(--approve-bg); border-color: rgba(31,35,40,0.15); color: #fff; }
button.approve:hover { background: var(--approve-bg-hover); }
#theme-toggle { margin-left: auto; font-weight: 500; font-size: 12px; padding: 4px 10px; }
/* Comment bubble */
#bubble {
	position: fixed; display: none; z-index: 10; width: 320px;
	background: var(--bg); border: 1px solid var(--border); border-radius: 8px;
	box-shadow: var(--float-shadow); padding: 10px;
}
#bubble select { font: inherit; font-size: 12px; margin-bottom: 6px; padding: 4px; border-radius: 6px; border: 1px solid var(--border); }
#bubble textarea { min-height: 56px; }
#bubble .row { display: flex; gap: 8px; margin-top: 8px; justify-content: flex-end; }
/* Comment highlights via Custom Highlight API */
::highlight(cmt-blocker) { background-color: rgba(248,81,73,0.28); text-decoration: underline; text-decoration-color: var(--blocker); }
::highlight(cmt-suggestion) { background-color: rgba(187,128,9,0.28); text-decoration: underline; text-decoration-color: var(--suggestion); }
::highlight(cmt-question) { background-color: rgba(163,113,247,0.28); text-decoration: underline; text-decoration-color: var(--question); }
::highlight(cmt-pending) { background-color: rgba(9,105,218,0.3); }
::highlight(cmt-prev) { background-color: rgba(139,148,158,0.3); text-decoration: underline dotted; }
header .round-chip { font-size: 11px; font-weight: 600; color: var(--accent); border: 1px solid var(--accent); border-radius: 10px; padding: 1px 8px; }
#prev-box { border: 1px solid var(--border); border-radius: 6px; background: var(--bg); padding: 10px; margin-top: 14px; }
#prev-list { list-style: none; margin: 0; padding: 0; }
#prev-list li { border-top: 1px solid var(--border); padding: 8px 0; font-size: 13px; }
#prev-list li:first-child { border-top: none; padding-top: 0; }
#prev-list .claim { color: var(--muted); font-size: 12px; margin: 4px 0; }
#prev-list .claim .status { font-weight: 600; }
#prev-list .vbtns { display: flex; gap: 6px; }
#prev-list .vbtn { font-size: 11px; padding: 2px 10px; }
#prev-list .vbtn.active-v { background: var(--primary-bg); color: #fff; border-color: transparent; }
#prev-list .vbtn.active-r { background: var(--blocker); color: #fff; border-color: transparent; }
#btn-accept-all { font-size: 11px; padding: 2px 10px; font-weight: 500; }
#prev-list .yournote { color: var(--fg); font-size: 12px; margin-top: 2px; }
#prev-list .inline-reopen { margin-top: 6px; }
#prev-list .inline-reopen textarea { min-height: 48px; }
#prev-list .inline-reopen .row { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; }
#prev-list .inline-reopen .row button { font-size: 11px; padding: 3px 10px; }
/* Modal */
#modal-overlay {
	position: fixed; inset: 0; display: none; align-items: center; justify-content: center;
	background: var(--modal-scrim); z-index: 50;
}
#modal-overlay.show { display: flex; }
#modal {
	background: var(--bg); border-radius: 10px; box-shadow: var(--float-shadow);
	padding: 20px; width: 400px; max-width: 90vw;
}
#modal h3 { margin: 0 0 8px; font-size: 15px; }
#modal p { margin: 0 0 12px; font-size: 13px; color: var(--muted); }
#modal textarea { min-height: 64px; margin-bottom: 12px; }
#modal .row { display: flex; gap: 8px; justify-content: flex-end; }
.flash { animation: flashfade 2.4s ease-out; border-radius: 4px; }
@keyframes flashfade {
	0%, 60% { background-color: var(--suggestion-bg); outline: 2px solid var(--suggestion); }
	100% { background-color: transparent; outline: 2px solid transparent; }
}
/* Done overlay */
#done {
	position: fixed; inset: 0; display: none; align-items: center; justify-content: center;
	background: var(--overlay-bg); z-index: 100; flex-direction: column; gap: 8px;
}
#done.show { display: flex; }
#done .big { font-size: 20px; font-weight: 600; }
#done .sub { color: var(--muted); }
</style>
</head>
<body>
<header>
	<span class="dot" id="status-dot"></span>
	<h1>${escapeHtml(session.title)}</h1>
	${session.roundNumber && session.roundNumber > 1 ? '<span class="round-chip">Round ' + session.roundNumber + "</span>" : ""}
	<span class="path" id="doc-path" title="Open containing folder">${escapeHtml(session.path)}</span>
	<button id="theme-toggle" title="Cycle theme (currently system)">${"\u25d0"} System</button>
</header>
<div id="layout">
	<div id="doc"><article id="article">${session.docHtml}</article></div>
	<div id="sidebar">
		<div class="pane">
			<details id="toc-box" open style="display:none">
				<summary>Contents</summary>
				<nav id="toc"></nav>
			</details>
			<label for="overall">Overall feedback</label>
			<textarea id="overall" placeholder="Feedback on the document as a whole…"></textarea>
			<div id="focus-box"></div>
			<div id="prev-box" style="display:none">
				<h2 style="display:flex;align-items:center;justify-content:space-between;gap:8px">
					<span>Previous round (<span id="prev-count">0</span>)</span>
					<button id="btn-accept-all" style="display:none">Accept claims</button>
				</h2>
				<ul id="prev-list"></ul>
			</div>
			<h2 style="margin-top:18px">Comments (<span id="c-count">0</span>)</h2>
			<ul id="comment-list"></ul>
		</div>
	</div>
</div>
<footer>
	<span class="count" id="f-count">No comments yet</span>
	<button id="btn-cancel">Cancel review</button>
	<button id="btn-approve" class="approve">Approve</button>
	<button id="btn-submit" class="primary" disabled>Submit feedback</button>
</footer>
<div id="bubble">
	<select id="b-sev">
		<option value="suggestion">Suggestion</option>
		<option value="blocker">Blocker</option>
		<option value="question">Question</option>
	</select>
	<textarea id="b-text" placeholder="Type your comment… (Ctrl+Enter to add)"></textarea>
	<div class="row">
		<button id="b-copy">Copy text</button>
		<button id="b-add" class="primary">Add comment</button>
	</div>
</div>
<div id="modal-overlay">
	<div id="modal">
		<h3 id="modal-title"></h3>
		<p id="modal-body"></p>
		<textarea id="modal-reason" placeholder="Why are you cancelling? (optional)"></textarea>
		<div class="row">
			<button id="modal-no"></button>
			<button id="modal-yes"></button>
		</div>
	</div>
</div>
<div id="done">
	<div class="big" id="done-title">Feedback sent</div>
	<div class="sub">You can close this tab and return to the agent.</div>
</div>
<script id="boot" type="application/json">${jsonForScript(boot)}</script>
<script>
(function () {
	"use strict";
	var boot = JSON.parse(document.getElementById("boot").textContent);
	var article = document.getElementById("article");
	var KEY = "pi-doc-review:" + boot.sessionId;

	// ----- theme (system / light / dark, persisted globally) ----------------
	var THEME_KEY = "pi-doc-review:theme";
	var themeBtn = document.getElementById("theme-toggle");
	var themeMode = null;
	try { themeMode = localStorage.getItem(THEME_KEY); } catch (e) { /* storage unavailable */ }
	if (themeMode !== "light" && themeMode !== "dark") themeMode = "system";
	function applyTheme(mode) {
		if (mode === "system") delete document.documentElement.dataset.theme;
		else document.documentElement.dataset.theme = mode;
		themeBtn.textContent = mode === "system" ? "\u25d0 System" : mode === "light" ? "\u2600 Light" : "\u263e Dark";
		themeBtn.title = "Cycle theme (currently " + mode + ")";
	}
	applyTheme(themeMode);
	themeBtn.addEventListener("click", function () {
		themeMode = themeMode === "system" ? "light" : themeMode === "light" ? "dark" : "system";
		applyTheme(themeMode);
		try { localStorage.setItem(THEME_KEY, themeMode); } catch (e) { /* ignore */ }
	});

	// ----- state -----------------------------------------------------------
	var comments = []; // {id, severity, lineStart, lineEnd, quotedText, comment, section, ranges: [Range]}
	var editingRange = null; // Range being commented on

	// ----- section chain precompute -----------------------------------------
	(function tagSections() {
		var chain = [];
		var walker = document.createTreeWalker(article, NodeFilter.SHOW_ELEMENT);
		var el;
		while ((el = walker.nextNode())) {
			var tag = el.tagName.toLowerCase();
			if (/^h[1-6]$/.test(tag)) {
				el.dataset.section = chain.join(" > ");
				chain.length = Number(tag.slice(1));
				chain[Number(tag.slice(1)) - 1] = el.textContent.trim();
				continue;
			}
			if (el.dataset && el.dataset.lineStart !== undefined) {
				el.dataset.section = chain.join(" > ");
			}
		}
	})();

	// ----- previous round (review rounds) ---------------------------------------
	var previous = boot.previous || [];
	var prevVerdicts = {}; // id -> "verified" | "reopened"
	var prevNotes = {}; // id -> reviewer reason (reopened)
	var BS = String.fromCharCode(92);

	function findQuoteRange(quoted) {
		if (!quoted) return null;
		var walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
		var nodes = [], offs = [], full = '';
		var n;
		while ((n = walker.nextNode())) { nodes.push(n); offs.push(full.length); full += n.nodeValue; }
		if (!full) return null;
		function locate(idx) {
			for (var i = nodes.length - 1; i >= 0; i--) {
				if (offs[i] <= idx) return { node: nodes[i], offset: idx - offs[i] };
			}
			return null;
		}
		function rangeFor(start, end) {
			var s = locate(start), e = locate(end);
			if (!s || !e) return null;
			try {
				var r = document.createRange();
				r.setStart(s.node, s.offset);
				r.setEnd(e.node, e.offset);
				return r;
			} catch (err) { return null; }
		}
		var i = full.indexOf(quoted);
		if (i >= 0) return rangeFor(i, i + quoted.length);
		// whitespace-normalized fallback: words joined by whitespace pattern
		var words = quoted.split(/\\s+/).filter(Boolean).map(function (w) {
			return w.replace(/[.*+?^$"{}()|[\]\\]/g, function (ch) { return BS + ch; });
		});
		if (!words.length) return null;
		var m = new RegExp(words.join(BS + "s+")).exec(full);
		if (!m) return null;
		return rangeFor(m.index, m.index + m[0].length);
	}

	function flashEl(el) {
		if (!el) return;
		el.classList.remove("flash");
		void el.offsetWidth;
		el.classList.add("flash");
		el.scrollIntoView({ behavior: "smooth", block: "center" });
	}

	// Best-guess location for a quote that no longer exists verbatim: score
	// every block by word overlap and return the closest if it clears a third.
	function fuzzyLocate(quoted) {
		var qWords = quoted.toLowerCase().split(/\s+/).filter(function (w) { return w.length > 2; });
		if (!qWords.length) return null;
		var best = null, bestScore = 0;
		var blocks = article.querySelectorAll("[data-line-start]");
		blocks.forEach(function (b) {
			var seen = {};
			var hits = 0;
			(b.textContent || "").toLowerCase().split(/\s+/).forEach(function (w) {
				if (qWords.indexOf(w) !== -1 && !seen[w]) { seen[w] = 1; hits++; }
			});
			var score = hits / qWords.length;
			if (score > bestScore || (score === bestScore && best && (b.textContent || "").length < (best.textContent || "").length)) {
				bestScore = score;
				best = b;
			}
		});
		return bestScore >= 0.34 ? best : null;
	}

	function sectionHeadingEl(pc) {
		if (!pc.section) return null;
		var parts = pc.section.split(" > ");
		var last = parts[parts.length - 1].trim().toLowerCase();
		var heads = article.querySelectorAll("h1, h2, h3, h4, h5, h6");
		for (var i = 0; i < heads.length; i++) {
			if ((heads[i].textContent || "").trim().toLowerCase() === last) return heads[i];
		}
		return null;
	}

	// Previous comment → exact quote, else fuzzy block, else section heading.
	function showPrevLocation(pc) {
		var r = findQuoteRange(pc.quotedText);
		if (r) { flashEl(r.startContainer.parentElement); return; }
		var block = fuzzyLocate(pc.quotedText);
		if (block) { flashEl(block); return; }
		flashEl(sectionHeadingEl(pc));
	}

	function claimHtml(pc) {
		if (!pc.agentClaim) return "No agent claim";
		var st = pc.agentClaim.status;
		var label = st === "resolved" ? "Agent says: resolved" : st === "addressed-differently" ? "Agent says: addressed differently" : "Agent says: carried over";
	return '<span class="status">' + escapeHtml(label) + "</span>" + (pc.agentClaim.note ? " — " + escapeHtml(pc.agentClaim.note) : "");
	}

	function renderPrevList() {
		var list = document.getElementById("prev-list");
		list.innerHTML = "";
		previous.forEach(function (pc) {
			var li = document.createElement("li");
			var lines = pc.lineStart ? (pc.lineStart === pc.lineEnd ? "L" + pc.lineStart : "L" + pc.lineStart + "–" + pc.lineEnd) : "";
			li.innerHTML = '<div class="meta">' + sevChip(pc.severity) +
				(lines ? '<span class="lines">' + lines + (pc.section ? " · " + escapeHtml(pc.section) : "") + "</span>" : "") +
				'</div><div class="quote">"' + escapeHtml(truncate(pc.quotedText, 120)) + '"</div>' +
				'<div class="text">' + escapeHtml(pc.comment) + "</div>" +
				'<div class="claim">' + claimHtml(pc) + (prevVerdicts[pc.id] === "reopened" && prevNotes[pc.id] ? '<div class="yournote">You: ' + escapeHtml(prevNotes[pc.id]) + "</div>" : "") + "</div>" +
				'<div class="vbtns"><button class="vbtn bv">✓ Fixed</button><button class="vbtn br">✕ Reopen</button></div>' +
			'<div class="inline-reopen" style="display:none">' +
			'<textarea class="reopen-note" placeholder="Why are you reopening? (the agent will see this)"></textarea>' +
			'<div class="row"><button class="rb-cancel">Never mind</button><button class="rb-confirm primary">Reopen</button></div>' +
			"</div>";
			var bv = li.querySelector(".bv"), br = li.querySelector(".br");
			function paint() {
				bv.classList.toggle("active-v", prevVerdicts[pc.id] === "verified");
				br.classList.toggle("active-r", prevVerdicts[pc.id] === "reopened");
			}
			bv.title = "Confirm: the agent fixed this";
			br.title = "Reject the claim — still needs work";
			bv.addEventListener("click", function () {
				if (prevVerdicts[pc.id] === "verified") delete prevVerdicts[pc.id];
				else {
					prevVerdicts[pc.id] = "verified";
					delete prevNotes[pc.id]; // cancelling a reopen clears its reason
				}
				save();
				renderPrevList();
			});
			var editor = li.querySelector(".inline-reopen");
			var noteTa = li.querySelector(".reopen-note");
			function hideEditor() { editor.style.display = "none"; }
			function showEditor() {
				editor.style.display = "";
				noteTa.value = prevNotes[pc.id] || ""; // editable: pre-filled with existing reason
				noteTa.focus();
			}
			br.addEventListener("click", showEditor);
			li.querySelector(".rb-cancel").addEventListener("click", hideEditor);
			li.querySelector(".rb-confirm").addEventListener("click", function () {
				prevVerdicts[pc.id] = "reopened";
				if (noteTa.value.trim()) prevNotes[pc.id] = noteTa.value.trim();
				save();
				renderPrevList();
			});
			// re-show editor pre-filled when the comment is already reopened and
			// the card re-rendered (the You: line shows the saved note)
			li.style.cursor = "pointer";
			li.title = "Show where this was";
			li.addEventListener("click", function (ev) {
				if (ev.target.closest("button")) return;
				showPrevLocation(pc);
			});
			paint();
			list.appendChild(li);
		});
		document.getElementById("btn-accept-all").style.display = "";
		updateButtons(); // verdict changes enable Submit
	}

	function buildPrevBox() {
		if (!previous.length) return;
		document.getElementById("prev-box").style.display = "";
		document.getElementById("prev-count").textContent = String(previous.length);
		renderPrevList();
		if (window.Highlight) {
			try {
				var ranges = [];
				previous.forEach(function (pc) {
					var r = findQuoteRange(pc.quotedText);
					if (r) ranges.push(r);
				});
				if (ranges.length) CSS.highlights.set("cmt-prev", new Highlight(...ranges));
			} catch (e) { /* ranges invalid */ }
		}
	}

	document.getElementById("btn-accept-all").addEventListener("click", function () {
		previous.forEach(function (pc) {
			if (prevVerdicts[pc.id]) return;
			var st = pc.agentClaim ? pc.agentClaim.status : null;
			prevVerdicts[pc.id] = (st === "resolved" || st === "addressed-differently") ? "verified" : "reopened";
		});
		renderPrevList();
		save();
	});

	// ----- auto-growing textareas --------------------------- -----------------------------------------------
	function autoGrow(ta, max) {
		ta.style.height = "auto";
		ta.style.height = Math.min(ta.scrollHeight + 2, max || 320) + "px";
	}

	// ----- persistence ------------------------------------------------------
	function save() {
		try {
			var plain = comments.map(function (c) {
				return { id: c.id, severity: c.severity, lineStart: c.lineStart, lineEnd: c.lineEnd, quotedText: c.quotedText, comment: c.comment, section: c.section };
			});
			var focusAnswers = {};
			document.querySelectorAll(".focus-answer").forEach(function (ta) {
				if (ta.value) focusAnswers[ta.dataset.q] = ta.value;
			});
			localStorage.setItem(KEY, JSON.stringify({
				comments: plain,
				overall: document.getElementById("overall").value,
				focusAnswers: focusAnswers,
				prevVerdicts: prevVerdicts,
				prevNotes: prevNotes
			}));
		} catch (e) { /* storage may be unavailable */ }
	}
	function restore() {
		try {
			var raw = localStorage.getItem(KEY);
			if (!raw) return;
			var data = JSON.parse(raw);
			document.getElementById("overall").value = data.overall || "";
			if (data.focusAnswers) {
				Object.keys(data.focusAnswers).forEach(function (q) {
					var ta = document.querySelector('.focus-answer[data-q="' + cssEscape(q) + '"]');
					if (ta) ta.value = data.focusAnswers[q];
				});
			}
			if (data.prevVerdicts) prevVerdicts = data.prevVerdicts;
			if (data.prevNotes) prevNotes = data.prevNotes;
			autoGrow(document.getElementById("overall"));
			document.querySelectorAll(".focus-answer").forEach(function (ta) { autoGrow(ta); });
			if (previous.length) renderPrevList();
			(data.comments || []).forEach(function (c) { addComment(c, null); });
		} catch (e) { /* ignore corrupt state */ }
	}

	// ----- focus questions ---------------------------------------------------
	function buildFocus() {
		var box = document.getElementById("focus-box");
		if (!boot.focus || !boot.focus.length) return;
		var html = '<label>Agent focus questions</label>';
		boot.focus.forEach(function (q, i) {
			html += '<div class="focus-item"><div class="q">' + escapeHtml(String(i + 1) + ". " + q) + '</div>' +
				'<textarea class="focus-answer" data-q="' + escapeHtml(q) + '" placeholder="Your answer…"></textarea></div>';
		});
		box.innerHTML = html;
		box.querySelectorAll("textarea").forEach(function (ta) {
			autoGrow(ta);
			ta.addEventListener("input", function () {
				autoGrow(ta);
				updateButtons();
				save();
			});
		});
	}

	// ----- selection → anchor -------------------------------------------------
	function stampedAncestor(node) {
		var el = node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
		while (el && el !== article) {
			if (el.dataset && el.dataset.lineStart !== undefined) return el;
			el = el.parentElement;
		}
		return null;
	}
	function anchorFromSelection(sel) {
		if (!sel.rangeCount || sel.isCollapsed) return null;
		var range = sel.getRangeAt(0);
		if (!article.contains(range.startContainer) || !article.contains(range.endContainer)) return null;
		var startEl = stampedAncestor(range.startContainer);
		var endEl = stampedAncestor(range.endContainer);
		if (!startEl || !endEl) return null;
		var lineStart = Math.min(Number(startEl.dataset.lineStart), Number(endEl.dataset.lineStart));
		var lineEnd = Math.max(Number(startEl.dataset.lineEnd), Number(endEl.dataset.lineEnd));
		var quoted = sel.toString().replace(/\\s+/g, " ").trim();
		if (!quoted) return null;
		var section = endEl.dataset.section || startEl.dataset.section || "";
		return { range: range, lineStart: lineStart, lineEnd: lineEnd, quotedText: quoted, section: section };
	}

	// ----- comment bubble ------------------------------------------------------
	var bubble = document.getElementById("bubble");
	var bSev = document.getElementById("b-sev");
	var bText = document.getElementById("b-text");
	var bAdd = document.getElementById("b-add");

	document.addEventListener("mouseup", function (e) {
		// Interactions inside the bubble (typing, clicking Add) collapse the
		// selection — don't treat that as "selection gone".
		if (bubble.contains(e.target)) return;
		setTimeout(function () {
			var anchor = anchorFromSelection(window.getSelection());
			if (!anchor) { hideBubble(); return; }
			editingRange = anchor;
			var rect = anchor.range.getBoundingClientRect();
			bubble.style.display = "block";
			var top = rect.bottom + 8;
			var left = Math.max(8, rect.left);
			bubble.style.top = top + "px";
			bubble.style.left = left + "px";
			// Keep the selection visible while the comment box has focus —
			// focusing the textarea clears the native selection.
			if (window.Highlight) {
				try { CSS.highlights.set("cmt-pending", new Highlight(anchor.range)); } catch (err) { /* range invalid */ }
			}
			// no focus steal: the native selection stays live so the
			// reviewer can copy it (Ctrl+C) before commenting
		}, 0);
	});
	function hideBubble() {
		bubble.style.display = "none";
		editingRange = null;
		if (window.Highlight) { try { CSS.highlights.delete("cmt-pending"); } catch (err) {} }
	}
	document.addEventListener("keydown", function (e) {
		if (e.key === "Escape" && bubble.style.display === "block") hideBubble();
	});

	function addComment(from, range) {
		var c = {
			id: "c" + Date.now() + Math.random().toString(36).slice(2, 7),
			severity: from.severity,
			lineStart: from.lineStart,
			lineEnd: from.lineEnd,
			quotedText: from.quotedText,
			comment: from.comment,
			section: from.section
		};
		comments.push(c);
		if (range) {
			c.ranges = [range];
			applyHighlight(c);
		}
		renderComments();
		save();
	}

	bAdd.addEventListener("click", function () {
		var text = bText.value.trim();
		if (!text || !editingRange) return;
		addComment({
			severity: bSev.value,
			lineStart: editingRange.lineStart,
			lineEnd: editingRange.lineEnd,
			quotedText: editingRange.quotedText,
			comment: text,
			section: editingRange.section
		}, editingRange.range);
		bText.value = "";
		autoGrow(bText, 160);
		hideBubble();
		window.getSelection().removeAllRanges();
	});
	bText.addEventListener("input", function () { autoGrow(bText, 160); });
	document.getElementById("b-copy").addEventListener("click", function () {
		if (!editingRange) return;
		var btn = this;
		navigator.clipboard.writeText(editingRange.quotedText).then(function () {
			btn.textContent = "Copied";
			setTimeout(function () { btn.textContent = "Copy text"; }, 1200);
		}).catch(function () { /* clipboard unavailable */ });
	});
	bText.addEventListener("keydown", function (e) {
		if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); bAdd.click(); }
	});

	// ----- highlights ------------------------------------------------------------
	function applyHighlight(c) {
		if (!window.Highlight || !c.ranges) return;
		try {
			CSS.highlights.set("cmt-" + c.id, new Highlight(...c.ranges));
		} catch (e) { /* range no longer valid */ }
	}
	function removeHighlight(c) {
		if (window.Highlight) { try { CSS.highlights.delete("cmt-" + c.id); } catch (e) {} }
	}

	// ----- comment list ------------------------------------------------------------
	function sevChip(sev) {
		return '<span class="sev sev-' + sev + '">' + sev + "</span>";
	}
	function renderComments() {
		var list = document.getElementById("comment-list");
		list.innerHTML = comments.map(function (c, i) {
			var lines = c.lineStart === c.lineEnd ? "L" + c.lineStart : "L" + c.lineStart + "–" + c.lineEnd;
			return '<li data-idx="' + i + '">' +
				'<div class="meta">' + sevChip(c.severity) +
				'<span class="lines">' + lines + (c.section ? " · " + escapeHtml(c.section) : "") + "</span>" +
				'<button class="del" title="Delete comment">✕</button></div>' +
				(c.quotedText ? '<div class="quote">"' + escapeHtml(truncate(c.quotedText, 120)) + '"</div>' : "") +
				'<div class="text">' + escapeHtml(c.comment) + "</div>" +
				"</li>";
		}).join("");
		list.querySelectorAll(".del").forEach(function (btn) {
			btn.addEventListener("click", function () {
				var li = btn.closest("li");
				var c = comments[Number(li.dataset.idx)];
				removeHighlight(c);
				comments = comments.filter(function (x) { return x !== c; });
				renderComments();
				save();
			});
		});
		list.querySelectorAll("li").forEach(function (li) {
			li.style.cursor = "pointer";
			li.title = "Show in document";
			li.addEventListener("click", function (ev) {
				if (ev.target.closest("button")) return;
				var c = comments[Number(li.dataset.idx)];
				if (c && c.ranges && c.ranges.length) {
					flashEl(c.ranges[0].startContainer.parentElement);
				}
			});
		});
		var n = comments.length;
		document.getElementById("c-count").textContent = String(n);
		document.getElementById("f-count").textContent =
			n === 0 ? "No comments yet" : n === 1 ? "1 comment" : n + " comments";
		updateTocCounts();
		updateButtons();
	}
	function truncate(s, n) {
		return s.length > n ? s.slice(0, n - 1) + "…" : s;
	}
	function updateButtons() {
		var hasOverall = document.getElementById("overall").value.trim().length > 0;
		var hasFocus = Array.prototype.some.call(document.querySelectorAll(".focus-answer"), function (ta) {
			return ta.value.trim().length > 0;
		});
		var hasPrev = Object.keys(prevVerdicts).length > 0;
		document.getElementById("btn-submit").disabled = comments.length === 0 && !hasOverall && !hasFocus && !hasPrev;
	}
	document.getElementById("overall").addEventListener("input", function () {
		autoGrow(this);
		updateButtons();
		save();
	});

	// ----- in-page modal (no native prompt/confirm) -------------------------
	function showModal(opts) {
		return new Promise(function (resolve) {
			var ov = document.getElementById("modal-overlay");
			document.getElementById("modal-title").textContent = opts.title;
			var body = document.getElementById("modal-body");
			if (opts.body) { body.style.display = ""; body.textContent = opts.body; }
			else { body.style.display = "none"; }
			var reason = document.getElementById("modal-reason");
			if (opts.reason) { reason.style.display = ""; reason.value = ""; }
			else { reason.style.display = "none"; }
			document.getElementById("modal-yes").textContent = opts.yes;
			document.getElementById("modal-no").textContent = opts.no;
			ov.classList.add("show");
			if (opts.reason) reason.focus();
			function done(val) {
				ov.classList.remove("show");
				document.getElementById("modal-yes").removeEventListener("click", onYes);
				document.getElementById("modal-no").removeEventListener("click", onNo);
				document.removeEventListener("keydown", onKey);
				resolve(val);
			}
			function onYes() { done({ confirmed: true, reason: reason.value.trim() }); }
			function onNo() { done({ confirmed: false }); }
			function onKey(e) { if (e.key === "Escape") done({ confirmed: false }); }
			document.getElementById("modal-yes").addEventListener("click", onYes);
			document.getElementById("modal-no").addEventListener("click", onNo);
			document.addEventListener("keydown", onKey);
		});
	}

	// ----- submit / approve / cancel ---------------------------------------------------
	function payload(action) {
		var focusAnswers = {};
		document.querySelectorAll(".focus-answer").forEach(function (ta) {
			if (ta.value) focusAnswers[ta.dataset.q] = ta.value;
		});
		return {
			sessionId: boot.sessionId,
			token: boot.token,
			action: action,
			overallFeedback: document.getElementById("overall").value.trim() || undefined,
			focusAnswers: focusAnswers,
			comments: comments.map(function (c) {
				return { id: c.id, severity: c.severity, lineStart: c.lineStart, lineEnd: c.lineEnd, quotedText: c.quotedText, comment: c.comment, section: c.section };
			}),
			previousVerdicts: Object.keys(prevVerdicts).length ? prevVerdicts : undefined,
			previousNotes: Object.keys(prevNotes).length ? prevNotes : undefined
		};
	}
	function finish(title) {
		localStorage.removeItem(KEY);
		document.getElementById("done-title").textContent = title;
		document.getElementById("done").classList.add("show");
		document.querySelectorAll("button, textarea, select").forEach(function (el) { el.disabled = true; });
	}
	function send(action) {
		fetch("/submit", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload(action))
		}).then(function (r) {
			if (r.ok) {
				finish(action === "approve" ? "Approved" : action === "cancel" ? "Review cancelled" : "Feedback sent");
			} else {
				alert("Could not submit review (HTTP " + r.status + "). The review may have been closed by the agent.");
			}
		}).catch(function () {
			alert("Could not reach the review server. The agent session may have ended.");
		});
	}
	document.getElementById("btn-submit").addEventListener("click", function () { send("submit"); });
	document.getElementById("btn-approve").addEventListener("click", function () {
		if (comments.length === 0) { send("approve"); return; }
		showModal({
			title: "Approve with " + comments.length + " open comment" + (comments.length === 1 ? "" : "s") + "?",
			body: "Your comments will be included with the approval.",
			yes: "Approve",
			no: "Go back"
		}).then(function (m) {
			if (m.confirmed) send("approve");
		});
	});
	document.getElementById("btn-cancel").addEventListener("click", function () {
		showModal({
			title: "Cancel this review?",
			body: "The agent will be told the review was cancelled and will wait for your next instruction.",
			reason: true,
			yes: "Cancel review",
			no: "Keep reviewing"
		}).then(function (m) {
			if (!m.confirmed) return;
			var p = payload("cancel");
			p.overallFeedback = m.reason || p.overallFeedback;
			localStorage.removeItem(KEY);
			finish("Review cancelled");
			fetch("/submit", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(p)
			});
		});
	});

	// ----- open containing folder ----------------------------------------------
	document.getElementById("doc-path").addEventListener("click", function () {
		fetch("/reveal", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ sessionId: boot.sessionId, token: boot.token })
		});
	});

	// ----- helpers ---------------------------------------------------------
	function escapeHtml(s) {
		return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
	}
	function cssEscape(s) {
		return window.CSS.escape ? CSS.escape(s) : s.replace(/"/g, "&quot;");
	}

	// ----- table of contents -------------------------------------------------
	var tocEntries = []; // { el, text, level, lineStart, link, count }
	function buildToc() {
		var box = document.getElementById("toc-box");
		var nav = document.getElementById("toc");
		var heads = article.querySelectorAll("h1, h2, h3");
		if (!heads.length) { box.style.display = "none"; return; }
		heads.forEach(function (h, i) {
			var level = Number(h.tagName.slice(1));
			var entry = {
				el: h,
				text: h.textContent.trim(),
				level: level,
				lineStart: h.dataset.lineStart !== undefined ? Number(h.dataset.lineStart) : null,
				link: null,
				count: null
			};
			var a = document.createElement("a");
			a.className = "lvl" + level;
			a.appendChild(document.createTextNode(entry.text));
			var count = document.createElement("span");
			count.className = "toc-count";
			count.style.display = "none";
			a.appendChild(count);
			a.addEventListener("click", function (ev) {
				ev.preventDefault();
				h.scrollIntoView({ behavior: "smooth", block: "start" });
			});
			entry.link = a;
			entry.count = count;
			tocEntries.push(entry);
			nav.appendChild(a);
		});
		box.style.display = "";
		updateTocCounts();
		spyScroll();
	}
	function enclosingHeadingIdx(line) {
		var idx = -1;
		for (var i = 0; i < tocEntries.length; i++) {
			if (tocEntries[i].lineStart === null) continue;
			if (tocEntries[i].lineStart <= line) idx = i;
			else break;
		}
		return idx;
	}
	function updateTocCounts() {
		if (!tocEntries.length) return;
		var totals = {};
		comments.forEach(function (c) {
			var i = enclosingHeadingIdx(c.lineStart);
			if (i >= 0) totals[i] = (totals[i] || 0) + 1;
		});
		tocEntries.forEach(function (t, i) {
			var n = totals[i] || 0;
			t.count.textContent = n ? String(n) : "";
			t.count.style.display = n ? "" : "none";
		});
	}
	var docEl = document.getElementById("doc");
	var spyTick = false;
	docEl.addEventListener("scroll", function () {
		if (spyTick) return;
		spyTick = true;
		requestAnimationFrame(function () { spyTick = false; spyScroll(); });
	});
	function spyScroll() {
		var active = -1;
		for (var i = 0; i < tocEntries.length; i++) {
			if (tocEntries[i].el.getBoundingClientRect().top <= 80) active = i;
		}
		tocEntries.forEach(function (t, i) {
			t.link.classList.toggle("active", i === active);
		});
	}

	// ----- boot ---------------------------------------------------------------
	buildFocus();
	buildToc();
	buildPrevBox();
	restore();
	renderComments();
})();
</script>
</body>
</html>`;
}

function escapeHtml(s: string): string {
	return s
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}
