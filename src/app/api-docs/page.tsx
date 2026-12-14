import fs from "node:fs";
import path from "node:path";
import { AppShell } from "@/components/layout/AppShell";
import { ApiDocsView } from "@/features/api-docs/ApiDocsView";
import { renderApiDocs } from "@/features/api-docs/renderApiDocs";

/**
 * The API reference, rendered from the markdown that ships with it.
 *
 * The route is /api-docs rather than /api: /api is the app's own server routes,
 * and a page cannot share that path.
 */
export default function Page() {
  let markdown = "# API\n\nThe API reference is missing from this build.";
  try {
    markdown = fs.readFileSync(
      path.join(process.cwd(), "src/content/EIKON_API_DOCUMENTATION.md"),
      "utf-8",
    );
  } catch {
    /* fall back to the message above */
  }
  const { html, toc } = renderApiDocs(markdown);
  return (
    <AppShell>
      <ApiDocsView html={html} toc={toc} />
    </AppShell>
  );
}
