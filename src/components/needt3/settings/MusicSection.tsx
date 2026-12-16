"use client";

import { LuCheck, LuPause, LuPlay } from "react-icons/lu";

import { SOUND_GROUPS } from "@/lib/needt3/focus";

import { FcVolume, SoundGlyph } from "../focus/FcSoundPicker";
import { soundGroups, soundNames, soundNotes } from "../focus/strings";
import { SBtn, SGroup, SRow } from "./kit";
import { MUSIC_COPY } from "./music-copy";
import { useMusicControl } from "./useMusicControl";

/**
 * Settings → Music: what plays under a focus session and how loud. The same
 * choice as the sound menu beside a running session (its gear opens here).
 */
export function MusicSection() {
  const m = useMusicControl();
  return (
    <>
      <SGroup title={MUSIC_COPY.playback} hint={MUSIC_COPY.playbackHint}>
        <SRow title={MUSIC_COPY.volume}>
          <span className="settings-music-vol">
            <FcVolume
              value={m.volume}
              onChange={m.setVolume}
              disabled={m.off}
            />
          </span>
        </SRow>
        {m.can ? (
          <SRow
            title={MUSIC_COPY.listen}
            desc={m.running ? MUSIC_COPY.listenRunning : MUSIC_COPY.listenDesc}
          >
            {m.running ? null : (
              <SBtn
                onClick={m.toggleListen}
                disabled={m.off || m.sound === "off"}
                icon={
                  m.listening ? (
                    <LuPause size={14} aria-hidden="true" />
                  ) : (
                    <LuPlay size={14} aria-hidden="true" />
                  )
                }
              >
                {m.listening ? MUSIC_COPY.stop : MUSIC_COPY.play}
              </SBtn>
            )}
          </SRow>
        ) : (
          <SRow title={MUSIC_COPY.listen} desc={MUSIC_COPY.noAudio} />
        )}
      </SGroup>
      {SOUND_GROUPS.map((g) => (
        <SGroup
          key={g.id}
          title={g.id === "off" ? MUSIC_COPY.sound : soundGroups[g.id]}
          hint={g.id === "off" ? MUSIC_COPY.soundHint : undefined}
        >
          {g.items.map((s) => (
            <SRow
              key={s}
              title={soundNames[s]}
              desc={s === "off" ? undefined : soundNotes[s]}
              lead={
                <span className="settings-music-glyph">
                  <SoundGlyph sound={s} />
                </span>
              }
              onClick={() => m.setSound(s)}
              disabled={m.off}
            >
              {m.sound === s ? (
                <LuCheck size={14} aria-label={MUSIC_COPY.selected} />
              ) : null}
            </SRow>
          ))}
        </SGroup>
      ))}
    </>
  );
}
