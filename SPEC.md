# Pi-Doc-Review — Specification

Browser-based markdown review for pi-coding-agent. The agent invokes a `review_doc` tool;
the extension serves the rendered document in a browser tab; the user highlights text,
leaves anchored comments plus overall feedback, and submits; the tool result returns the
structured feedback to the agent.

Inspired by `pi-interview`'s invoke-and-wait mechanism. Differs from it in the core
problem: mapping rendered-text selections back to source line numbers.

## Decisions (agreed with user)

| Decision | Choice |
| --- | --- |
| Front-end framework | **No Tiptap / no framework.** Tiptap's Comments extension is paid + cloud-required; its strengths (editable-doc position tracking, collab) are irrelevant for read-only review. Vanilla JS + unified pipeline, zero front-end build step. |
| Line anchoring | Server-side parse with `remark-parse` + `remark-gfm` → mdast carries `position.{start,end}.line` on every node → custom serializer stamps `data-line-start`/`data-line-end` on block elements. |
| Highlight rendering | CSS Custom Highlight API — annotates text without mutating the DOM, so later selections/ranges never break. Chrome 105+ (user uses Chrome). |
| Blocking vs async | **Blocking** tool call. Async is a later option. |
| Timeout | **None.** User steps away routinely; the review stays open until acted on. |
| Cancel | Cancel button in the UI with optional free-text reason → tool resolves `status: "cancelled"` → agent stops and waits for next instruction (do not retry). |
| Verdicts | Approve / Request changes / Cancel buttons. Approve = zero-comment fast path. |
| Severity per comment | Included: `blocker` / `suggestion` / `question`. |
| Agent focus questions | Tool accepts optional `focus: string[]`; shown as a banner in the UI. |
| Holistic feedback | Persistent "Overall feedback" textarea pinned at top of sidebar; first-class in payload. |
| Multiple docs | Agent may invoke repeatedly; each review gets its own browser tab. Per-review session token, one shared loopback HTTP server. |
| Round tracking | **Out of scope for v1.** Later: rounds, resolved/unresolved carryover. |
| Persistence | None. Result goes to the agent in-context, same as typed feedback today. |
| Environment | Local Linux (CachyOS), Chrome default browser, `xdg-open`. No ssh/remote support in v1. |
| Markdown flavor | GFM (tables etc.). |

## Architecture

```
agent (LLM) ──calls──► review_doc tool (blocks)
                          │
                          ├─ render: unified pipeline → mdast → annotated HTML
                          ├─ server: loopback HTTP, one port, /review/<id>?token=...
                          ├─ xdg-open → Chrome tab
                          └─ await promise ──────┐
                                                 │
user reads doc, selects text, comments, submits │
                                                 │
POST /submit ──► resolve promise ──► tool result ─┴─► agent acts on feedback
```

### Module layout

```
Pi-Doc-Review/
├── package.json          pi-package manifest, unified deps
├── tsconfig.json
├── vitest.config.ts
├── SPEC.md               this file
├── README.md
├── src/
│   ├── extension.ts      entry: registers review_doc tool + /doc-review command
│   ├── render.ts         markdown → annotated HTML (unified pipeline)
│   ├── server.ts         loopback HTTP server, session registry, routing
│   ├── types.ts          shared types: params, comments, results, session state
│   └── open.ts           browser launch (xdg-open / platform open)
├── web/
│   └── index.html        self-contained review UI (vanilla JS, no build)
└── test/
    ├── render.test.ts    line-number stamping, GFM, edge cases
    └── server.test.ts    session lifecycle, token auth, submit routing
```

### Why not Tiptap (record)

- `@tiptap-pro/extension-comments` requires a paid subscription **and** Tiptap Cloud
  documents; was not among the extensions MIT-open-sourced in June 2025.
- Tiptap is built for *editable* documents (position mapping through edits, collab).
  Ours is read-only, single-user, single-round.
- The mdast→ProseMirror source-map problem (marks flatten, text nodes merge) is exactly
  the complexity we avoid by rendering mdast directly to HTML — each node keeps its
  mdast position; no intermediate tree that loses them.
- Precedent: `veronica-builds/html-collaborator` does Google-Docs-style review over
  read-only docs with the CSS Custom Highlight API, MIT, no Tiptap.

## Line anchoring design

1. `unified().use(remarkParse).use(remarkGfm).parse(md)` → mdast. Every node has
   `position: { start: { line, column }, end: { line, column } }` (1-based).
2. mdast → hast via `remark-rehype`, → HTML via `rehype-stringify`. During the hast
   pass, for each **block-level** element (headings, paragraphs, list items, table
   cells via row/section wrappers, code blocks, blockquotes), stamp
   `data-line-start` / `data-line-end` from the originating mdast node.
   - List items: stamp the `<li>`; nested lists inherit narrower ranges on their own
     children.
   - Tables: GFM tables parse to rows with positions; stamp `<tr>` (or cells) so a
     comment on one cell maps to that row's lines.
   - Fenced code: `<pre><code>` gets the fence lines (including fence markers).
   - Inline elements don't need stamps; a selection inside one paragraph resolves to
     the paragraph's lines.
3. **Selection → anchor** (client JS):
   - `window.getSelection()` → `range`
   - walk from `range.startContainer` / `endContainer` up to the nearest element with
     `data-line-start`; intersect the two line ranges
   - `quotedText = selection.toString()` (the rendered text — same as source text for
     prose; fences/stars are stripped)
   - anchor = `{ lineStart, lineEnd, quotedText }`
4. **Drift safety**: the payload includes `contentHash` (sha256 of source at render
   time). The tool result tells the agent: quoted text is authoritative; line numbers
   are hints from the rendered version.

Edge cases:
- Selection spanning multiple blocks → use the union range; quote is whatever was
  selected.
- Selection inside a table cell → row lines.
- Collapsed/whitespace-only selection → bubble doesn't show.
- Selection in the sidebar/chrome → ignored (listener scoped to the article element).

## Tool schema

```typescript
review_doc({
  path: string,              // absolute or relative to cwd; must exist, must be .md (or .markdown/.mdx)
  focus: string[],           // optional questions the agent wants answered during review
  title: string,             // optional display title (defaults to first H1 or filename)
})
```

Behavior:
- Reads the file, renders it, opens `http://127.0.0.1:<port>/review/<id>?token=<token>`
  in a new browser tab (each review its own tab).
- Blocks until submit / cancel / browser-tab-close-without-submit is detected? — **No:
  no timeout, and tab close is not detectable reliably; the review simply stays open.**
  The tool result can only arrive via submit, cancel (explicit button), or the agent
  being aborted (ctrl+C in the TUI aborts the tool call).
- On approve → `{ status: "approved", path, contentHash }`
- On request-changes submit →
  `{ status: "changes_requested", path, contentHash, overallFeedback, focusAnswers, comments[] }`
- On cancel → `{ status: "cancelled", path, reason? }` — tool description instructs the
  agent: "When cancelled, stop and wait for the user's next instruction. Do not retry
  or revise the document unless asked."

### Comment shape

```typescript
{
  id: string;              // client-generated
  severity: "blocker" | "suggestion" | "question";
  lineStart: number;       // 1-based, from data-line-start
  lineEnd: number;
  quotedText: string;      // rendered text selected by the user
  comment: string;
  section?: string;        // nearest preceding heading text — free context for the agent
}
```

`section` (nearest heading chain, e.g. `"Architecture > Server"`) is included because
line numbers may drift if the file changed after render; heading text survives edits
better and reads naturally in the returned feedback.

### Server result payload (POST /submit)

```typescript
{
  sessionId: string;
  token: string;                 // must match session
  action: "submit" | "approve" | "cancel";
  overallFeedback?: string;
  focusAnswers?: Record<string, string>;  // keyed by focus question
  comments?: Comment[];
}
```

Server holds the pending promise per session; resolves and deregisters the session
(one-shot). Duplicate submits get 409. Unknown session/token → 404/403.

### Agent-facing result formatting

The tool result content is a formatted markdown block the agent reads directly:

```
## Document review: <path>
Status: changes requested
Overall feedback:
<text>

### Comments
1. [blocker] L42–45 (§ Server): "quote text…"
   <comment>
2. [question] L17 (§ Scope): "quote…"
   <comment>

Focus answers:
- <focus q>: <answer>
```

Or for approve: `Document review: <path> — approved with no changes requested.`

## Security

- HTTP server binds `127.0.0.1` only.
- Per-session random token (crypto.randomUUID); required as query param on GET and in
  body on POST. Tokenless GET → landing page redirect (harmless), like pi-interview.
- Non-loopback `Host` header → 403.
- POST bodies limited to 1 MB; JSON only.
- Server starts lazily on first review, reused across reviews, closed on session end /
  extension unload.
- No filesystem exposure: the UI receives only the rendered HTML and metadata, never a
  file-read endpoint.

## UI (single self-contained HTML file)

- Top bar: doc title, path, "Awaiting review" status dot.
- Left/main: rendered document (annotated HTML).
- Right sidebar (resizable, collapsible):
  - Overall feedback textarea (pinned top)
  - Focus questions (if any) with answer fields
  - Comment list (severity chip, lines, quote, text; edit/delete)
- Selection → floating bubble with severity dropdown + comment box + Add.
- Sticky footer bar: comment count, **Submit feedback** (primary), **Approve**,
  **Cancel review**. Submit disabled until ≥1 comment or overall feedback present.
- CSS Custom Highlight API renders active comment ranges (per-severity colors);
  hovering a sidebar comment scrolls to and flashes its range.
- Everything auto-saved to `localStorage` keyed by sessionId (survives accidental tab
  close → reopening the URL restores the draft).
- Styling: system font stack, GitHub-markdown-ish typography, light theme.

## Build phases

1. **Phase 1 — core loop** (this commit): render pipeline with line stamps + tests;
   loopback server + session registry + tests; self-contained UI (selection, bubble,
   comments, severity, overall feedback, verdicts, cancel); extension entry registering
   `review_doc`; browser open. *Done when: agent invokes → review → feedback lands in
   the session.*
2. **Phase 2 — polish**: TUI renderers for call/result, focus-answer UI, localStorage
   draft restore, sidebar comment↔highlight hover sync.
3. **Phase 3 — later**: async mode (`pi.sendMessage` on submit), review rounds with
   resolved/unresolved carryover, per-round persistence, dark theme, multiple-doc
   batch view.
