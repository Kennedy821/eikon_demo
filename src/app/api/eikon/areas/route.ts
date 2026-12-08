import { NextRequest, NextResponse } from "next/server";
import { backendErrorResponse } from "@/lib/server/safeError";
import { fetchSupportedAreas } from "@/lib/server/supportedAreas";

/**
 * POST /api/eikon/areas  { apiKey, country }  ->  { areas, supported }
 *
 * The area names a country's by-area runs may name, for the Area pickers on
 * the search, risk assessment and site selection tabs. One source for all
 * three, so a country cannot be offered an area list on one tab and refused
 * it on another.
 *
 * `supported: false` with an empty list is a normal answer, not an error: it
 * is what the backend says about a country it covers no areas for, and the
 * tabs use it to drop the by-area option rather than offer one that cannot
 * run.
 */
export async function POST(req: NextRequest) {
  try {
    const { apiKey, country } = (await req.json()) as {
      apiKey?: string;
      country?: string;
    };
    if (!apiKey) {
      return NextResponse.json({ error: "apiKey is required" }, { status: 400 });
    }
    if (!country) {
      return NextResponse.json({ error: "country is required" }, { status: 400 });
    }
    const { areas, supported } = await fetchSupportedAreas({ apiKey, country });
    return NextResponse.json({ areas, supported });
  } catch (err) {
    return backendErrorResponse(err, "Couldn't load the area list");
  }
}
