"use client";

import {
  useArchivedProjects,
  useRestoreProject,
} from "@/lib/needt3/hooks/other-hours";

import { SBtn, SGroup, SRow } from "./kit";

export function ArchivedProjectsGroup() {
  const list = useArchivedProjects().data ?? [];
  const restore = useRestoreProject();
  if (!list.length) return null;
  return (
    <SGroup title="Archived projects">
      {list.map((project) => (
        <SRow key={project.id} title={project.name}>
          <SBtn
            disabled={restore.isPending}
            onClick={() => restore.mutate(project)}
          >
            Restore
          </SBtn>
        </SRow>
      ))}
    </SGroup>
  );
}
