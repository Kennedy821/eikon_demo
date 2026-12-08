"use client";

import { useQuery } from "@tanstack/react-query";
import { getAreaCells } from "@/lib/api";
import { useAuth } from "./useAuth";

/**
 * The H3 cells covering a named area.
 *
 * An area's extent does not change, so this is held for the session once
 * fetched — switching between two areas to compare their sizes costs one
 * lookup each rather than one per switch.
 */
export function useAreaCells(country: string | null | undefined, area: string | null | undefined) {
  const { apiKey } = useAuth();
  return useQuery({
    queryKey: ["area-cells", country, area],
    queryFn: () => getAreaCells(apiKey as string, country as string, area as string),
    enabled: !!apiKey && !!country && !!area,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}
