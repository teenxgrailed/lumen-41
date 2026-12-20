import { getServerSession } from "next-auth";
import { notFound } from "next/navigation";

import { RoadmapPlace } from "@/components/needt3/roadmap/RoadmapPlace";

import { getAuthOptions } from "@/lib/auth/auth-options";
import { projectRoadmapEnabled } from "@/lib/feature-flags";
import { isRoadmapSource } from "@/lib/needt3/roadmap-stages";
import { sectionMetadata } from "@/lib/needt3/section-titles";

export const metadata = sectionMetadata("roadmap");

export const dynamic = "force-dynamic";

/**
 * The Roadmap place: a timeline of stages from one project's milestones, from
 * every project, or from the goals. It exists only for accounts the
 * `project_roadmap` flag is on for. `?source=` and `?project=` open it on a
 * given source.
 */
export default async function RoadmapRoute({
  searchParams,
}: {
  searchParams: Promise<{ source?: string; project?: string }>;
}) {
  const session = await getServerSession(await getAuthOptions());
  const userId = session?.user?.id;
  if (!userId || !(await projectRoadmapEnabled(userId))) notFound();
  const { source, project } = await searchParams;
  return (
    <RoadmapPlace
      initialSource={isRoadmapSource(source) ? source : "projects"}
      initialProjectId={project ?? null}
    />
  );
}
