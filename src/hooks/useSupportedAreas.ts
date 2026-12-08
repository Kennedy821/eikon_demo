"use client";

import { useQuery } from "@tanstack/react-query";
import { getSupportedAreas } from "@/lib/api";
import { useAuth } from "./useAuth";

/**
 * The area names the backend accepts for a country.
 *
 * Read live rather than held: the lists are re-cut on the backend, and a
 * dropdown offering names that have since been replaced is worse than a
 * short wait — the area looks valid, and the run rejects it. The call is
 * well under a second and costs nothing, so there is nothing to buy by
 * holding on to an answer that may already be wrong.
 *
 * Both cache settings are overridden rather than inherited: the app-wide
 * defaults (providers.tsx) hold a query for 30s and never revalidate on
 * refocus, which is right for the rest of the app and wrong here — it is
 * exactly the window in which a list can be re-cut underneath an open tab.
 *
 * A country the backend covers no areas for resolves to `supported: false`
 * with an empty list. That is the answer, not a failure, so `isError` stays
 * false and the caller reads `supported`.
 */
export function useSupportedAreas(country: string | null | undefined) {
  const { apiKey } = useAuth();
  return useQuery({
    queryKey: ["supported-areas", country],
    queryFn: () => getSupportedAreas(apiKey as string, country as string),
    enabled: !!apiKey && !!country,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}
