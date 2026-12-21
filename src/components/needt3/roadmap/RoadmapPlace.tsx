"use client";

import { useEffect, useState } from "react";

import { useRouter } from "next/navigation";

import { LuChevronLeft } from "react-icons/lu";

import { useProjects } from "@/lib/needt3/hooks/projects";
import type { RoadmapSource } from "@/lib/needt3/roadmap-stages";

import { PkButton, PkScreen } from "../phone/kit";
import { useDesignV3 } from "../root/V3Root";
import { usePhoneUi } from "../root/phone-ui-context";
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
 * that project's timeline), or the goals. On a phone it is one column in the
 * phone screen scaffold.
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
  const phone = usePhoneUi() === "phone";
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
  const back = fixedProjectId
    ? `/projects/${encodeURIComponent(fixedProjectId)}`
    : null;

  const switcher = (
    <>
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
    </>
  );

  const content = (
    <>
      {source === "projects" ? (
        <RoadmapLanes
          onOpen={(id) => {
            setProjectId(id);
            setSource("project");
          }}
        />
      ) : source === "project" && projectsQ.isSuccess && !projects.length ? (
        <div className="rt" data-rt="project" data-rt-count={0}>
          <div className="rt-empty" data-rt-empty="">
            <h2 className="rt-empty-title">No projects yet</h2>
            <p className="rt-empty-line">
              Make a project and its tasks become the stages here.
            </p>
          </div>
        </div>
      ) : (
        <RoadmapTimeline source={source} projectId={projectId} />
      )}
    </>
  );

  if (phone) {
    return (
      <PkScreen
        screen="roadmap"
        title={back ? undefined : "Roadmap"}
        head={
          back ? (
            <div className="ptk-ph rm-phone-head" data-rt-back-head="">
              <PkButton
                kind="ghost"
                icon={<LuChevronLeft size={18} aria-hidden />}
                className="ptk-back"
                onClick={() => router.push(back)}
                data-rt-back=""
              >
                {fixed?.name ?? "Project"}
              </PkButton>
              <h1 className="pk-title">Roadmap</h1>
            </div>
          ) : undefined
        }
        headClass={back ? "ptk-head is-page" : undefined}
      >
        <div className="rt-phone" data-rt-page="" data-rt-phone="">
          <div className="rt-top is-phone">{switcher}</div>
          <StScreen query={projectsQ} screen="projects">
            {content}
          </StScreen>
        </div>
      </PkScreen>
    );
  }

  return (
    <div className="wk-screen rt-screen" data-rt-page="">
      <header className="wk-head rt-top">
        {back ? (
          <button
            type="button"
            className="nx-btn nx-btn-text nx-btn-sm wk-back"
            onClick={() => router.push(back)}
            data-rt-back=""
          >
            <LuChevronLeft size={15} aria-hidden />
            <span className="rm-back-name">{fixed?.name ?? "Project"}</span>
          </button>
        ) : null}
        <h1 className="wk-phero-name rt-title">Roadmap</h1>
        {switcher}
      </header>
      <StScreen query={projectsQ} screen="projects">
        <div className="scroll-inner nx-swap wk-scroll">{content}</div>
      </StScreen>
    </div>
  );
}
