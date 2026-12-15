# pi-doc-review

Browser-based markdown document review for [pi](https://pi.dev). The agent writes a doc
(PRD, ADR, design doc, draft), then calls the `review_doc` tool: the document opens in a
browser tab as rendered markdown, you highlight text and leave Google-Docs-style
comments, and your feedback — with source line numbers, quoted text, and severity —
comes back to the agent as structured tool output. No more copying feedback into the
terminal by hand.

> Requires pi ≥ 1.8 and a desktop session with a default browser. Local use only (v1).

## What it does

Registers one blocking tool:

```
review_doc({ path, focus?, title? })
```

1. The extension renders the markdown (GFM: tables, task lists, code fences) with
   source-line annotations stamped onto every block element.
2. A loopback HTTP server serves the review page; a new browser tab opens (one tab per
   review — several reviews can be open at once, each resolving independently).
3. **The tool call blocks until you act — there is no timeout.**
4. In the browser you can:
   - **Select text → comment** with a severity (`blocker` / `suggestion` / `question`);
     the selection stays highlighted while you type (CSS Custom Highlight API) and
     converts to the severity color when the comment is added
   - **Overall feedback** — a pinned box for document-wide remarks
   - **Answer agent focus questions** — if the agent passed `focus`, they appear as a
     Q&A block
   - **Submit feedback**, **Approve** outright (with an in-page confirmation if
     comments are open), or **Cancel** — via in-page modals, with an optional reason
   - All state autosaves to localStorage, so an accidentally closed tab can be reopened
     and the draft restored
5. The tool result returns:
   - `submit` → overall feedback + numbered comments (`[severity] L42–45 (§ Section):
     "quoted text"` + your comment) + focus answers
   - `approve` → approval verdict; open comments are included for the record
   - `cancel` → cancellation with your reason; the result instructs the agent to stop
     and wait for your next instruction (do not retry or revise unless asked)

Line numbers refer to the version you reviewed; the result also carries the quoted text
so the agent can still locate sections if the file changed since render (a content hash
is included for drift detection).

A review is bound to the session that opened it: reloading or ending that session
closes the open review (same as `pi-interview`).

## Install

```
pi install npm:pi-doc-review
```

or from a local checkout:

```
pi install /path/to/Pi-Doc-Review
```

Restart pi. Then just ask: *"Draft an ADR at docs/adr-001.md and have me review it."*

## Development

```
npm install --legacy-peer-deps   # npm arborist bug with "*" peer deps
npx tsc --noEmit                 # typecheck
npx vitest run                   # tests (render pipeline + server)
```

Pi packages are symlinked from the global install into `node_modules/@earendil-works/`
and `node_modules/typebox` (same approach as Pi-Context-Controller).

## Architecture

```
src/
├── extension.ts   entry: review_doc tool, result formatting, abort handling
├── render.ts      unified pipeline: md → mdast (+source positions) → annotated HTML
├── server.ts      loopback HTTP, per-session token, one-shot submit, size/host guards
├── page.ts        self-contained review UI (vanilla JS, no build step)
├── open.ts        xdg-open / open / cmd start
└── types.ts       shared types
```

Design details and the decision record: see [SPEC.md](SPEC.md).

### Why no Tiptap

Tiptap's Comments extension is paid + cloud-required, and its strengths (editable-doc
position tracking, collaboration) don't apply to a read-only single-user review. The
mdast→HTML pipeline keeps source positions on every node directly — no ProseMirror
source-map machinery. See SPEC.md for the full record.

## Security

- HTTP server binds `127.0.0.1` only; rejects non-loopback `Host` headers
- Per-review random token required on GET and POST; sessions are one-shot
- 1 MB POST body cap, JSON only
- Raw HTML in markdown is stripped (no script injection through the rendered doc)

## Status

Phase 1 complete and verified end-to-end in live sessions: submit (inline comments +
severity, overall feedback, focus answers), approve, cancel with reason, concurrent
reviews, line/section anchoring with drift hash.

## Roadmap

- Phase 2: TUI renderers for the tool call/result, hover-sync polish, dark theme
- Phase 3: async mode (agent keeps working; feedback arrives via `sendMessage`),
  review rounds with resolved/unresolved carryover, comment reply threads, document
  version history, batch review
