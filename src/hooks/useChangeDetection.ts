"use client";

import { useMutation } from "@tanstack/react-query";
import { runChangeDetection, type ChangeDetectionInput } from "@/lib/api";
import { useAuth } from "./useAuth";

/**
 * One blocking call, so a mutation rather than the submit/poll hooks the
 * search and assessment tabs use.
 *
 * The request travels as the mutation's variables, which is what lets the
 * results panel describe the comparison that produced it rather than whatever
 * the inputs have since been changed to.
 */
export function useChangeDetection() {
  const { apiKey } = useAuth();
  return useMutation({
    mutationFn: (input: Omit<ChangeDetectionInput, "apiKey">) =>
      runChangeDetection({ ...input, apiKey: apiKey as string }),
  });
}
