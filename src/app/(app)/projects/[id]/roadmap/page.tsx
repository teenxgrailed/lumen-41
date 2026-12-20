import { getServerSession } from "next-auth";
import { Suspense } from "react";

import type { Metadata } from "next";

import { RoadmapPlace } from "@/components/needt3/roadmap/RoadmapPlace";
import { RoadmapScreen } from "@/components/needt3/roadmap/RoadmapScreen";

import { getAuthOptions } from "@/lib/auth/auth-options";
import { projectRoadmapEnabled } from "@/lib/feature-flags";
import { projectTabTitle } from "@/lib/needt3/item-titles";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: `Roadmap · ${await projectTabTitle(id)}` };
}

/**
 * One project's Roadmap tab. With `project_roadmap` on it is the stage
 * timeline, opened on the Project source; otherwise one project's tasks as a
 * metro map: done, now, next and blocked.
 */
export default async function ProjectRoadmapPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getServerSession(await getAuthOptions());
  if (await projectRoadmapEnabled(session?.user?.id)) {
    return (
      <Suspense fallback={null}>
        <RoadmapPlace fixedProjectId={id} />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={null}>
      <RoadmapScreen projectId={id} />
    </Suspense>
  );
}
