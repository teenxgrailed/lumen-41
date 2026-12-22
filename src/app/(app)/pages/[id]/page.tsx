import type { Metadata } from "next";

import { DocumentFace } from "@/components/needt3/phone/docs";
import { PageWorkspace } from "@/components/pages/PageWorkspace";

import { documentTabTitle } from "@/lib/needt3/item-titles";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: await documentTabTitle(id) };
}

export const dynamic = "force-dynamic";

export default async function PagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const editor = <PageWorkspace pageId={id} />;
  // The editor sits inside the document chrome (the phone's reader on a
  // phone, the desktop's document screen otherwise).
  return <DocumentFace pageId={id}>{editor}</DocumentFace>;
}
