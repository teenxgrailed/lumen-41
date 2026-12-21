"use client";

import { useEffect, useState } from "react";

import { useRouter } from "next/navigation";

import { LuChevronLeft } from "react-icons/lu";

import { useProjects } from "@/lib/needt3/hooks/projects";
import type { RoadmapSource } from "@/lib/needt3/roadmap-stages";

import { useDesignV3 } from "../root/V3Root";
import { Segmented } from "../shell/Segmented";
import { StScreen } from "../states/StScreen";
import { PickList } from "./PickList";
import { RoadmapLanes } from "./RoadmapLanes";
import { RoadmapTimeline } from "./RoadmapTimeline";

const SOURCES = [
  { id: "project", label: "Project" },
  { id: "projects", label: "All projects" },
  { id: "goals", label: "Goals" },
] as const;

/**
 * The Roadmap place (`/roadmap`, behind `project_roadmap`) and a project's
 * Roadmap tab (`/projects/[id]/roadmap`, which passes `fixedProjectId` and
 * opens on the Project source). The switcher picks where the stages come
 * from: one project's milestones, every project (one lane each; a lane opens
 * that project's timeline), or the goals.
 * //todo phone: the timeline collapses to one column; a native phone layout
 * waits for the design lane.
 */
export function RoadmapPlace({
  initialSource = "projects",
  initialProjectId = null,
  fixedProjectId = null,
}: {
  initialSource?: RoadmapSource;
  initialProjectId?: string | null;
  /** Set on a project's own tab: shows the way back to the project. */
  fixedProjectId?: string | null;
}) {
  const v3 = useDesignV3();
  const router = useRouter();
  const projectsQ = useProjects();
  const projects = (projectsQ.data ?? []).filter((p) => !p.archived);
  const [source, setSource] = useState<RoadmapSource>(
    fixedProjectId ? "project" : initialSource
  );
  const [projectId, setProjectId] = useState<string | null>(
    fixedProjectId ?? initialProjectId
  );

  // Source project with nothing picked: take the first project.
  useEffect(() => {
    if (source === "project" && !projectId && projects.length) {
      setProjectId(projects[0].id);
    }
  }, [source, projectId, projects]);

  if (!v3) return null;
  const fixed = fixedProjectId
    ? (projectsQ.data ?? []).find((p) => p.id === fixedProjectId)
    : null;

  return (
    <div className="wk-screen rt-screen" data-rt-page="">
      <header className="wk-head rt-top">
        {fixedProjectId ? (
          <button
            type="button"
            className="nx-btn nx-btn-text nx-btn-sm wk-back"
            onClick={() =>
              router.push(`/projects/${encodeURIComponent(fixedProjectId)}`)
            }
            data-rt-back=""
          >
            <LuChevronLeft size={15} aria-hidden />
            <span className="rm-back-name">{fixed?.name ?? "Project"}</span>
          </button>
        ) : null}
        <h1 className="wk-phero-name rt-title">Roadmap</h1>
        <Segmented
          label="Roadmap source"
          value={source}
          options={SOURCES}
          onChange={setSource}
          className="rt-source"
        />
        {source === "project" ? (
          <PickList
            label="Project"
            className="rt-project"
            value={projectId ?? ""}
            options={projects.map((p) => ({ id: p.id, label: p.name }))}
            onPick={(id) => setProjectId(id || null)}
            attr={{ "data-rt-project": "" }}
          />
        ) : null}
      </header>
      <StScreen query={projectsQ} screen="projects">
        <div className="scroll-inner nx-swap wk-scroll">
          {source === "projects" ? (
            <RoadmapLanes
              onOpen={(id) => {
                setProjectId(id);
                setSource("project");
              }}
            />
          ) : (
            <RoadmapTimeline source={source} projectId={projectId} />
          )}
        </div>
      </StScreen>
    </div>
  );
}
