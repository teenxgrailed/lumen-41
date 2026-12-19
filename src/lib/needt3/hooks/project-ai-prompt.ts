"use client";

import { useQuery } from "@tanstack/react-query";

import { qk } from "@/lib/needt3/query-keys";

import { fetchJson } from "./core";

/** `GET /api/projects/[id]/ai-prompt`, the fields the app reads. */
export interface ApiProjectAiPrompt {
  projectId: string;
  name: string;
  prompt: string;
  connectors: { id: string; name: string; tools: string[]; why: string }[];
  links: { claude: string; chatgpt: string; promptInUrl: boolean };
  generatedAt: string;
}

/**
 * The project's brief, fetched once the menu that offers it opens (or is
 * about to), so the click that opens Claude or copies the text runs inside
 * the click itself: a pop-up or clipboard write after an await is refused.
 */
export function useProjectAiPrompt(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.projectAiPrompt(projectId),
    queryFn: () =>
      fetchJson<ApiProjectAiPrompt>(
        `/api/projects/${encodeURIComponent(projectId)}/ai-prompt`
      ),
    enabled,
    staleTime: 30_000,
  });
}
