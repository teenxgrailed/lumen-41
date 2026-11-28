import { notFound } from "next/navigation";

import { NotesLab } from "@/components/notes-simple/NotesLab";

export const dynamic = "force-dynamic";

export const metadata = { title: "Notes (simple) prototype" };

/**
 * DEV-ONLY prototype for the "notes as simple as Apple Notes" proposal.
 * Off for everyone: 404 in production, no link to it anywhere, seeded local
 * data only, nothing here reads or writes the server. /style is a public path
 * in the middleware, so this needs no session locally.
 */
export default async function NotesSimplePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; theme?: string; open?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return (
    <NotesLab
      view={q.view === "import" || q.view === "journal" ? q.view : "notes"}
      theme={q.theme === "dark" ? "dark" : "light"}
      open={q.open ?? null}
    />
  );
}
