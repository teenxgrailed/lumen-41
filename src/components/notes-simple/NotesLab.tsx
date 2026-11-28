"use client";

import { useState } from "react";

import "./notes-lab.css";

/** Seeded local data. Dates are fixed so screenshots are stable. */
interface Note {
  id: string;
  text: string;
  at: string; // ISO
}

const SEED: Note[] = [
  { id: "n1", at: "2026-11-28T09:12", text: "Return label for the Carhartt jacket\nPrint at the post office, ref 4471. Buyer wrote again about sizing, answer tonight." },
  { id: "n2", at: "2026-11-27T21:40", text: "Shoot idea: basement, one flash, wet concrete\nModel in oversized wool coat, no face. Check if the car park is open after 20:00." },
  { id: "n3", at: "2026-11-27T08:05", text: "German A2 to B1\nDer Lieferant, die Rechnung, die Mahnung. Learn the dative prepositions this week." },
  { id: "n4", at: "2026-11-24T16:30", text: "Drop 02\nHeavyweight tee 280gsm, boxy. Ask factory for 3 swatches, target landed CHF 14." },
  { id: "n5", at: "2026-11-22T11:00", text: "RAV appointment\nBring proof of 10 applications. Thursday 10:30." },
  { id: "n6", at: "2026-11-15T19:20", text: "Names for the app tour\nKeep it short, no jargon. Ask three people what they would tap first." },
  { id: "n7", at: "2026-10-30T13:00", text: "Thrift route Saturday\nWinterthur Brocki, then the Zurich flea market." },
];

const FMT = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const NOW = new Date("2026-11-28T12:00");
const group = (iso: string) => {
  const days = Math.floor((+NOW - +new Date(iso)) / 86400000);
  if (days <= 7) return "Previous 7 days";
  if (days <= 30) return "Previous 30 days";
  return "Older";
};
const split = (t: string) => {
  const [first, ...rest] = t.split("\n");
  return { title: first || "New note", preview: rest.join(" ").trim() || "No additional text" };
};

export function NotesLab({
  view,
  theme,
  open,
}: {
  view: "notes" | "import" | "journal";
  theme: "light" | "dark";
  open: string | null;
}) {
  const [notes, setNotes] = useState<Note[]>(SEED);
  const [sel, setSel] = useState<string | null>(open ?? (view === "notes" ? "n1" : null));
  // Phone: list first; the editor pane only after a tap or a new note.
  const [pane, setPane] = useState<"list" | "editor">(open ? "editor" : "list");

  const create = () => {
    const id = `n${notes.length + 1}-new`;
    setNotes((n) => [{ id, at: NOW.toISOString(), text: "" }, ...n]);
    setSel(id);
    setPane("editor");
  };
  const edit = (id: string, text: string) =>
    setNotes((n) => n.map((x) => (x.id === id ? { ...x, text } : x)));
  const cur = notes.find((n) => n.id === sel) ?? null;

  const grouped: [string, Note[]][] = [];
  for (const n of notes) {
    const g = group(n.at);
    const last = grouped[grouped.length - 1];
    if (last && last[0] === g) last[1].push(n);
    else grouped.push([g, [n]]);
  }

  const days = ["28 Nov 2026", "27 Nov 2026", "26 Nov 2026", "24 Nov 2026"];
  const snippets = [
    "Slept badly, thought about the drop...",
    "Good day, shot two rolls",
    "RAV letter arrived",
    "Skipped German",
  ];

  const side = (
    <aside className="nl-side">
      <div className="nl-top">
        <h1>{view === "journal" ? "Journal" : "Notes"}</h1>
        {view === "journal" && <span className="nl-lock">Private</span>}
        <button className="nl-new" onClick={create} aria-label="New note">+</button>
      </div>
      <div className="nl-search">Search</div>
      <div className="nl-list">
        {view === "journal"
          ? days.map((d, i) => (
              <div key={d} className="nl-row" aria-selected={i === 0}>
                <b>{d}</b>
                <span><i>{i === 0 ? "Today" : "Entry"}</i><em>{snippets[i]}</em></span>
              </div>
            ))
          : grouped.map(([g, items]) => (
              <div key={g}>
                <div className="nl-grp">{g}</div>
                {items.map((n) => {
                  const s = split(n.text);
                  return (
                    <div key={n.id} className="nl-row" aria-selected={n.id === sel}
                      onClick={() => { setSel(n.id); setPane("editor"); }}>
                      <b>{s.title}</b>
                      <span><i>{FMT(n.at)}</i><em>{s.preview}</em></span>
                    </div>
                  );
                })}
              </div>
            ))}
      </div>
    </aside>
  );

  let main;
  if (view === "import") {
    main = (
      <div className="nl-card">
        <h2>Import from Apple Notes</h2>
        <p>One time, no sync. Export on your Mac, drop the files here, we copy them in.</p>
        <div className="nl-step"><i>1</i><span>On the Mac, export your notes to Markdown (Exporter app or Obsidian importer; Apple has no public API).</span></div>
        <div className="nl-step"><i>2</i><span>Zip the folder and drop it here. Accepts .md, .txt, .html, .enex.</span></div>
        <div className="nl-drop" style={{ marginTop: 14 }}>Drop a .zip or files here</div>
        <div className="nl-file"><span>Notes-export.zip</span><span>212 notes, 3 folders</span></div>
        <div className="nl-file"><span>Preview</span><span>Dates kept, folders become tags, 14 attachments skipped</span></div>
        <button className="nl-btn">Import 212 notes</button>
      </div>
    );
  } else if (view === "journal") {
    main = (
      <div className="nl-card">
        <span className="nl-lock">Private, agents and MCP cannot read this</span>
        <h2 style={{ marginTop: 14 }}>Saturday, 28 November</h2>
        <p>Three questions for today. Answer any, skip the rest.</p>
        <div className="nl-q">What took most of your energy yesterday?</div>
        <div className="nl-q">What is one thing you would do differently?</div>
        <div className="nl-q">What do you want tomorrow to look like?</div>
        <textarea className="nl-ed" style={{ padding: "12px 0", maxWidth: "none", minHeight: 120 }} placeholder="Write freely" />
      </div>
    );
  } else {
    main = (
      <section className="nl-main">
        <button className="nl-back" onClick={() => setPane("list")}>‹ Notes</button>
        {cur ? (
          <>
            <div className="nl-date">{FMT(cur.at)} at {cur.at.slice(11, 16)}</div>
            <textarea className="nl-ed" value={cur.text} autoFocus={!cur.text}
              onChange={(e) => edit(cur.id, e.target.value)} placeholder="Start typing" />
          </>
        ) : null}
      </section>
    );
  }

  return (
    <div className="nl" data-theme={theme} data-view={view} data-pane={view === "notes" ? pane : "list"}>
      {side}
      {view === "notes" ? main : <div className="nl-main" style={{ overflow: "auto" }}>{main}</div>}
      {view === "notes" && <button className="nl-fab" onClick={create} aria-label="New note">+</button>}
    </div>
  );
}
