/**
 * Markdown → annotated HTML with source line ranges on block elements.
 *
 * Pipeline: remark-parse (mdast, carries source positions) → remark-gfm →
 * remark-rehype → line-stamping plugin → rehype-stringify.
 *
 * Block elements get data-line-start / data-line-end (1-based source lines).
 * remark-rehype copies the originating mdast node's `position` onto the hast
 * elements it creates, so one pass over the hast tree suffices.
 */

import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import type { Root as HastRoot, Element } from "hast";
import { createHash } from "node:crypto";

export interface RenderedDoc {
	/** Annotated HTML string. */
	html: string;
	/** SHA-256 of the source markdown at render time. */
	contentHash: string;
}

/** Tags that get line-range stamps. `td`/`th` are stamped too — a selection
 * inside a table cell then resolves to that cell's line, tighter than the row. */
const STAMPED_TAGS = new Set([
	"p",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"li",
	"blockquote",
	"pre",
	"tr",
	"td",
	"th",
	"dd",
	"dt",
	"hr",
]);

function hashContent(markdown: string): string {
	return createHash("sha256").update(markdown).digest("hex");
}

/** Rehype plugin: stamp data-line-start / data-line-end on block elements. */
function rehypeLineStamps() {
	return (tree: HastRoot) => {
		visit(tree, "element", (el: Element) => {
			if (!STAMPED_TAGS.has(el.tagName)) return;
			const pos = el.position;
			if (!pos) return;
			const props = (el.properties ??= {});
			props["dataLineStart"] = String(pos.start.line);
			props["dataLineEnd"] = String(pos.end.line);
		});
	};
}

const processor = unified()
	.use(remarkParse)
	.use(remarkGfm)
	.use(remarkRehype, { allowDangerousHtml: false })
	.use(rehypeLineStamps)
	.use(rehypeStringify);

/**
 * Render markdown to HTML with data-line-start/data-line-end stamped on block
 * elements.
 */
export async function renderMarkdown(markdown: string): Promise<RenderedDoc> {
	const html = String(await processor.process(markdown));
	return { html, contentHash: hashContent(markdown) };
}
