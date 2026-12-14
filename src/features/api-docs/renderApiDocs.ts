import { Marked, Renderer, type Tokens } from "marked";

/**
 * Turns the API reference markdown into the HTML and contents list the API tab
 * renders.
 *
 * Server-side only — it is pure string work, so it runs once per request on
 * the server rather than shipping a markdown parser to the browser. The input
 * is `src/content/EIKON_API_DOCUMENTATION.md`, a file in this repo, so the
 * markdown is trusted and its own HTML passes through.
 *
 * Three things here are not plain markdown rendering:
 *  - Headings carry GitHub-style slug ids, because the document links between
 *    its own sections (`(#run-an-assessment)`) and those links have to land.
 *  - The `` `POST /path` · Credits: paid `` line under each endpoint heading
 *    becomes a method/path/credits strip, which is the one piece of structure
 *    a reader scans for.
 *  - Code blocks are wrapped so each one gets a copy button; the examples are
 *    curl commands meant to be run, not read.
 */

export interface TocEntry {
  id: string;
  label: string;
  children: TocEntry[];
}

export interface ApiDocs {
  /** The document's own `# Eikon API` title is dropped: the tab has one. */
  html: string;
  toc: TocEntry[];
}

/** HTML-escape, for text taken from the markdown and placed into markup. */
function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * GitHub's heading slug, which is the form the document's own internal links
 * are already written in: lowercase, punctuation dropped, spaces hyphenated.
 */
function slugify(text: string): string {
  return text
    .replace(/`/g, "")
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Where the OpenAPI spec is served from — must match ApiDocsView. */
const SPEC_PATH = "/eikon-openapi.yaml";

/** `` `POST /path` · Credits: paid, charged when the search finishes `` */
const ENDPOINT_LINE = /^`(GET|POST|PUT|PATCH|DELETE)\s+([^`]+)`\s*·\s*Credits:\s*([\s\S]+)$/;

export function renderApiDocs(markdown: string): ApiDocs {
  const toc: TocEntry[] = [];
  // Slugs have to be unique even if two headings ever read the same, since an
  // id that appears twice sends every link to the first one.
  const seen = new Map<string, number>();

  const renderer = new Renderer();

  renderer.heading = function ({ tokens, depth }: Tokens.Heading) {
    // The document opens with its own title, which the tab header already
    // shows; keeping both would put "Eikon API" twice above the same intro.
    if (depth === 1) return "";

    const plain = tokensToText(tokens);
    const base = slugify(plain);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;

    if (depth === 2) toc.push({ id, label: plain, children: [] });
    else if (depth === 3 && toc.length > 0) toc[toc.length - 1].children.push({ id, label: plain, children: [] });

    const inner = this.parser.parseInline(tokens);
    return `<h${depth} id="${id}" class="api-heading api-h${depth}">${inner}</h${depth}>\n`;
  };

  renderer.paragraph = function ({ tokens, raw }: Tokens.Paragraph) {
    const endpoint = raw.trim().match(ENDPOINT_LINE);
    if (endpoint) {
      const [, method, path, credits] = endpoint;
      // Just the word. What a call costs is worth knowing before making one;
      // when in the request it is billed, and what happens at a zero balance,
      // are not, and the Conventions section covers them once for everything.
      const paid = !/^free/i.test(credits.trim());
      return [
        `<div class="api-endpoint">`,
        `<span class="api-method api-method-${method.toLowerCase()}">${method}</span>`,
        `<code class="api-path">${esc(path)}</code>`,
        `<span class="api-credits api-credits-${paid ? "paid" : "free"}">`,
        paid ? "paid" : "free",
        `</span>`,
        `</div>\n`,
      ].join("");
    }
    return `<p>${this.parser.parseInline(tokens)}</p>\n`;
  };

  renderer.code = function ({ text, lang }: Tokens.Code) {
    const language = (lang || "").split(/\s+/)[0];
    return [
      `<div class="api-code">`,
      `<div class="api-code-bar">`,
      `<span class="api-code-lang">${esc(language || "text")}</span>`,
      `<button type="button" class="api-copy" data-copy>Copy</button>`,
      `</div>`,
      `<pre><code>${esc(text)}</code></pre>`,
      `</div>\n`,
    ].join("");
  };

  // Parameter tables are four columns of mostly prose and a few unbreakable
  // field names, so on a phone they scroll sideways in their own box rather
  // than widening the page.
  renderer.table = function (token: Tokens.Table) {
    return `<div class="api-table">${Renderer.prototype.table.call(this, token)}</div>\n`;
  };

  // Links out of the document open in their own tab; links within it are
  // in-page jumps and must not.
  renderer.link = function ({ href, title, tokens }: Tokens.Link) {
    const inner = this.parser.parseInline(tokens);
    // The spec sits next to the markdown in the repo, but is served from the
    // public folder, so the document's relative link to it has to be redirected.
    const target = href === "openapi.yaml" ? SPEC_PATH : href;
    const external = /^https?:/i.test(target);
    const attrs = [
      `href="${esc(target)}"`,
      title ? `title="${esc(title)}"` : "",
      external ? `target="_blank" rel="noreferrer noopener"` : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `<a ${attrs}>${inner}</a>`;
  };

  const marked = new Marked({ gfm: true, renderer });
  const html = marked.parse(markdown, { async: false }) as string;

  return { html, toc };
}

/** Flattens inline tokens to their text, for slugs and the contents list. */
function tokensToText(tokens: Tokens.Heading["tokens"]): string {
  return tokens
    .map((t) => {
      const token = t as { type: string; text?: string; tokens?: Tokens.Heading["tokens"] };
      if (token.tokens && token.type !== "codespan") return tokensToText(token.tokens);
      return token.text ?? "";
    })
    .join("");
}
