"use client";

import { AI_NOTE_CLASS, AiMark } from "../AiMark";
import { SBtn, SGroup, SRow, V3Switch } from "./kit";
import { memoryCaption, useMemoriesControl } from "./use-memories-control";

/**
 * Settings, Memories. The switch is off until the person turns it on; off
 * means nothing is learned and nothing learned is used. Turning it off with
 * memories on the list asks whether to keep or delete them. "Show AI notes and
 * memory" is off until turned on: off, the list and the pages an assistant
 * created stay out of sight (stored, and still read by agents and the API); on,
 * the lines are listed muted with an AI mark, and every line can be edited or
 * deleted.
 */
export function MemoriesGroup({
  title = "Memories",
  hint = "What Needt knows about you, so Ask and the planner fit you better.",
}: {
  /** The Agents screen shows the same list as its "About you" layer. */
  title?: string;
  hint?: string;
} = {}) {
  const m = useMemoriesControl();
  const { editing } = m;

  return (
    <SGroup title={title} hint={hint}>
      <SRow
        title="Let Needt learn about me"
        desc="Learns your work habits from your tasks, the preferences you tell Ask, and short facts from your documents and mail subjects. Never mail bodies. Off, nothing is learned and nothing learned is used."
      >
        <V3Switch
          label="Let Needt learn about me"
          checked={m.enabled}
          disabled={!m.loaded || m.switching}
          onChange={m.turn}
        />
      </SRow>
      <SRow
        title="Show AI notes and memory"
        desc="Pages an assistant created for you and what Needt learned. Off, they stay out of your lists and search, and assistants can still use them. On, they appear muted with an AI mark."
      >
        <V3Switch
          label="Show AI notes and memory"
          checked={m.showAi}
          disabled={!m.loaded || m.switchingShowAi}
          onChange={m.turnShowAi}
        />
      </SRow>
      {m.asking ? (
        <SRow
          title="Keep what Needt learned?"
          desc={`${m.total} ${m.total === 1 ? "memory" : "memories"}. Kept, they stay on this list but nothing uses them.`}
        >
          <SBtn onClick={() => m.turnOff(true)}>Keep them</SBtn>
          <SBtn tone="danger" onClick={() => m.turnOff(false)}>
            Delete them
          </SBtn>
          <SBtn onClick={m.cancelAsking}>Cancel</SBtn>
        </SRow>
      ) : null}
      {m.loaded && m.total > 0 && !m.showAi ? (
        <SRow
          title={`${m.total} ${m.total === 1 ? "memory" : "memories"} hidden`}
          desc="Turn on Show AI notes and memory to read, edit or delete them."
        />
      ) : null}
      {m.loaded && m.total === 0 ? (
        <SRow
          title="Nothing learned yet"
          desc={
            m.enabled
              ? "Habits appear after you finish some tasks. Tell Ask a preference and it shows up here."
              : "Turn the switch on and what Needt learns will be listed here."
          }
        />
      ) : null}
      {m.memories.map((memory) =>
        editing?.id === memory.id ? (
          <SRow key={memory.id} title="Edit memory">
            <input
              className="pl-field"
              aria-label="Memory"
              maxLength={500}
              value={editing.text}
              autoFocus
              onChange={(e) =>
                m.setEditing({ id: memory.id, text: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") m.save();
                if (e.key === "Escape") m.setEditing(null);
              }}
            />
            <SBtn disabled={m.saving} onClick={m.save}>
              Save
            </SBtn>
            <SBtn onClick={() => m.setEditing(null)}>Cancel</SBtn>
          </SRow>
        ) : (
          <SRow
            key={memory.id}
            title={
              <span className={AI_NOTE_CLASS}>
                <AiMark />
                {memory.content}
              </span>
            }
            desc={memoryCaption(memory.source, memory.updatedAt)}
          >
            <SBtn
              onClick={() =>
                m.setEditing({ id: memory.id, text: memory.content })
              }
            >
              Edit
            </SBtn>
            <SBtn
              tone="danger"
              disabled={m.forgetting}
              onClick={() => m.remove(memory.id)}
            >
              Delete
            </SBtn>
          </SRow>
        )
      )}
      {m.total > 0 ? (
        <SRow
          title="Forget all"
          desc="Deletes every memory on this list. It cannot be undone."
        >
          <SBtn tone="danger" disabled={m.forgetting} onClick={m.forgetAll}>
            Forget all
          </SBtn>
        </SRow>
      ) : null}
    </SGroup>
  );
}
