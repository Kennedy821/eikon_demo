import { NextRequest, NextResponse } from "next/server";
import { backendErrorResponse } from "@/lib/server/safeError";
import { fetchAreaCells } from "@/lib/server/areaCells";
import { isSupportedArea } from "@/lib/server/supportedAreas";

/**
 * POST /api/eikon/area-cells  { apiKey, country, area }  ->  { cells }
 *
 * The H3 cells covering a named area, for a tab that needs them in the
 * browser before it runs anything.
 *
 * The site selection route resolves its own areas server-side instead,
 * because it only ever passes the cells straight on to the scoring endpoint.
 * Risk assessment is the opposite case: it assesses every cell individually,
 * so the count is what tells someone whether they are about to start a job of
 * 30 cells or 11,319, and it has to be on screen before they commit to it.
 * Hence this route — the cells come down, the count is shown, and the run
 * sends back the same cells a drawn AOI would have produced.
 */
export async function POST(req: NextRequest) {
  try {
    const { apiKey, country, area } = (await req.json()) as {
      apiKey?: string;
      country?: string;
      area?: string;
    };
    if (!apiKey || !country || !area) {
      return NextResponse.json(
        { error: "apiKey, country and area are required" },
        { status: 400 },
      );
    }
    const lower = country.toLowerCase();
    if (!(await isSupportedArea({ apiKey, country: lower, area }))) {
      return NextResponse.json(
        { error: `"${area}" isn't an area Eikon covers in that country.` },
        { status: 400 },
      );
    }
    const cells = await fetchAreaCells({ apiKey, area, country: lower });
    if (cells.length === 0) {
      return NextResponse.json({ error: "No cells were found for that area." }, { status: 422 });
    }
    return NextResponse.json({ cells });
  } catch (err) {
    return backendErrorResponse(err, "Couldn't look up that area");
  }
}
