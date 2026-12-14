"use client";

import { useEffect, useRef, useState } from "react";
import type { TocEntry } from "./renderApiDocs";

/**
 * The API reference tab.
 *
 * The markdown is parsed on the server (see renderApiDocs) and arrives here as
 * HTML, so this component is only the frame around it: the contents list, the
 * copy buttons on the examples, and the link to the OpenAPI spec. The document
 * itself is the source of truth for what the API does — nothing is restated
 * here, so there is one place to change when an endpoint changes.
 */

/** Where the spec is served from, alongside the page. Matches renderApiDocs,
 *  which rewrites the document's own relative link to it. */
const SPEC_PATH = "/eikon-openapi.yaml";

/** How far below the viewport top a heading still counts as the one being read. */
const PAST_THE_TOP = 120;

export function ApiDocsView({ html, toc }: { html: string; toc: TocEntry[] }) {
  const article = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  const [active, setActive] = useState<string | null>(null);

  // Copy buttons, bound once by delegation rather than per block: the HTML is
  // set as a string, so there are no React elements to attach handlers to.
  useEffect(() => {
    const root = article.current;
    if (!root) return;

    function onClick(event: MouseEvent) {
      const button = (event.target as HTMLElement).closest("[data-copy]");
      if (!(button instanceof HTMLButtonElement)) return;
      const code = button.closest(".api-code")?.querySelector("pre");
      if (!code) return;
      navigator.clipboard
        .writeText(code.textContent ?? "")
        .then(() => {
          button.textContent = "Copied";
          window.setTimeout(() => {
            button.textContent = "Copy";
          }, 1500);
        })
        .catch(() => {
          button.textContent = "Press ⌘C";
        });
    }

    root.addEventListener("click", onClick);
    return () => root.removeEventListener("click", onClick);
  }, []);

  // Highlight the section being read: the last heading that has passed the top
  // of the viewport owns the text under it.
  //
  // The headings are looked up on each run rather than collected once. The
  // document is set as an HTML string, so a list captured at mount can end up
  // holding nodes React has since replaced, and a detached node measures as
  // all-zeroes — which reads as "every heading is above the fold" and pins the
  // highlight to the last one.
  useEffect(() => {
    let queued = false;

    function measure() {
      queued = false;
      const headings = article.current?.querySelectorAll<HTMLElement>("h2[id], h3[id]");
      if (!headings || headings.length === 0) return;
      let current = headings[0].id;
      for (const heading of Array.from(headings)) {
        if (heading.getBoundingClientRect().top > PAST_THE_TOP) break;
        current = heading.id;
      }
      setActive(current);
    }

    function onScroll() {
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(measure);
    }

    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // The contents list is taller than its own rail, so the highlight would
  // otherwise disappear off the end of it partway down the document. Only the
  // rail is scrolled, never the window — the reader is driving that.
  useEffect(() => {
    const nav = rail.current;
    if (!nav || !active) return;
    const link = nav.querySelector<HTMLElement>(`a[href="#${CSS.escape(active)}"]`);
    if (!link) return;
    const above = link.offsetTop - nav.scrollTop;
    const below = above + link.offsetHeight - nav.clientHeight;
    if (above < 0) nav.scrollTop += above;
    else if (below > 0) nav.scrollTop += below;
  }, [active]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-eikon-midnight">API</h1>
          <p className="mt-1 text-sm text-eikon-muted">
            Base URL <code className="rounded bg-eikon-panel px-1.5 py-0.5 text-xs">https://slugai.eikon.ngrok.app</code>
          </p>
        </div>
        <a
          href={SPEC_PATH}
          download="eikon-openapi.yaml"
          className="rounded border border-eikon-accent px-3 py-1.5 text-sm font-medium text-eikon-accent hover:bg-eikon-panel"
        >
          OpenAPI 3.1 spec (.yaml)
        </a>
      </div>

      <div className="gap-8 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
        {/* Contents — a sticky rail on wide screens, and above the document on
            narrow ones, where a 25-endpoint reference is otherwise a long
            scroll with no way to skip. */}
        <nav
          ref={rail}
          className="mb-6 max-h-[calc(100vh-7rem)] overflow-y-auto rounded-lg border bg-eikon-panel p-3 lg:sticky lg:top-4 lg:mb-0"
        >
          <ul className="space-y-1 text-sm">
            {toc.map((section) => (
              <li key={section.id}>
                <TocLink entry={section} active={active} className="font-bold text-eikon-midnight" />
                {section.children.length > 0 && (
                  <ul className="mb-2 mt-1 space-y-0.5 border-l pl-3">
                    {section.children.map((child) => (
                      <li key={child.id}>
                        <TocLink entry={child} active={active} className="text-eikon-muted" />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </nav>

        <div
          ref={article}
          className="api-docs min-w-0"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  );
}

function TocLink({
  entry,
  active,
  className,
}: {
  entry: TocEntry;
  active: string | null;
  className: string;
}) {
  const on = active === entry.id;
  return (
    <a
      href={`#${entry.id}`}
      className={`block rounded px-2 py-1 transition-colors hover:bg-white ${
        on ? "bg-white font-bold text-eikon-navy" : className
      }`}
    >
      {entry.label}
    </a>
  );
}
