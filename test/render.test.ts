import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/render.ts";

describe("renderMarkdown", () => {
	it("stamps headings and paragraphs with source lines", async () => {
		const md = `# Title\n\nFirst paragraph.\n\n## Section\n\nSecond paragraph\nspanning two lines.\n`;
		const { html } = await renderMarkdown(md);
		expect(html).toContain(`<h1 data-line-start="1" data-line-end="1">`);
		expect(html).toContain(`<h2 data-line-start="5" data-line-end="5">`);
		expect(html).toContain(`data-line-start="7" data-line-end="8"`);
	});

	it("stamps list items with their own line ranges", async () => {
		const md = `# T\n\n- item one\n- item two\n  - nested item\n`;
		const { html } = await renderMarkdown(md);
		expect(html).toContain(`<li data-line-start="3" data-line-end="3">`);
		expect(html).toContain(`<li data-line-start="4" data-line-end="5">`);
		expect(html).toContain(`data-line-start="5" data-line-end="5"`);
	});

	it("stamps table rows and cells (GFM)", async () => {
		const md = `| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n`;
		const { html } = await renderMarkdown(md);
		expect(html).toContain(`<tr data-line-start="3"`);
		expect(html).toContain(`<td data-line-start="4"`);
	});

	it("stamps fenced code blocks with fence lines", async () => {
		const md = `Before.\n\n\`\`\`js\nconsole.log(1);\n\`\`\`\n`;
		const { html } = await renderMarkdown(md);
		expect(html).toMatch(/<pre[^>]*><code/);
		expect(html).toMatch(/<pre[^>]*data-line-start="3" data-line-end="5"/);
	});

	it("stamps blockquotes", async () => {
		const md = `> quoted text\n`;
		const { html } = await renderMarkdown(md);
		expect(html).toMatch(/<blockquote[^>]*data-line-start="1" data-line-end="1"/);
	});

	it("renders GFM task lists and strikethrough", async () => {
		const md = `- [x] done\n- [ ] todo\n\n~~struck~~\n`;
		const { html } = await renderMarkdown(md);
		expect(html).toContain(`type="checkbox"`);
		expect(html).toContain(`<del>`);
	});

	it("escapes raw HTML in the source (safe serving)", async () => {
		const md = `Hello <script>alert(1)</script> world\n`;
		const { html } = await renderMarkdown(md);
		// allowDangerousHtml: false → raw HTML tags are stripped; inner text
		// survives as harmless plain text.
		expect(html).not.toContain(`<script`);
		expect(html).toContain(`alert(1)`);
	});

	it("returns a stable sha256 content hash", async () => {
		const a = await renderMarkdown("# hi\n");
		const b = await renderMarkdown("# hi\n");
		const c = await renderMarkdown("# hi\n# bye\n");
		expect(a.contentHash).toBe(b.contentHash);
		expect(a.contentHash).not.toBe(c.contentHash);
		expect(a.contentHash).toMatch(/^[0-9a-f]{64}$/);
	});
});
