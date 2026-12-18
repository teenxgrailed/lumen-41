"use client";

/* The sound picker on the running screens, desktop and phone: one chip that
   names the current sound, and a small panel of radio rows grouped by what the
   sound is for, with the volume and a way to the Music settings at its foot.
   It plays nothing itself: it only reports the pick and the volume, and
   `useFocusSound` in the host does the playing, so a pick is heard at once
   and survives the window closing. Hidden where the browser has no Web Audio. */
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { FiSettings } from "react-icons/fi";
import {
  LuAudioLines,
  LuBrain,
  LuCheck,
  LuCloudRain,
  LuHeadphones,
  LuMusic,
  LuVolume1,
  LuVolume2,
  LuVolumeX,
  LuWaves,
} from "react-icons/lu";

import { SOUND_GROUPS, type Sound } from "@/lib/needt3/focus";
import { canPlaySound, setSoundVolume } from "@/lib/needt3/focus-audio";

import { useNeedt3Ui } from "@/store/needt3-ui";

import {
  SOUND_LABEL,
  SOUND_SETTINGS_LABEL,
  VOLUME_LABEL,
  soundGroups,
  soundNames,
} from "./strings";

/** About the panel's full height: below this the side is chosen by room. */
const PANEL_TALL = 520;

export function SoundGlyph({
  sound,
  size = 14,
}: {
  sound: Sound;
  size?: number;
}) {
  const p = { size, "aria-hidden": true } as const;
  switch (sound) {
    case "off":
      return <LuVolumeX {...p} />;
    case "adhd":
    case "pulse":
      return <LuBrain {...p} />;
    case "brown":
    case "pink":
      return <LuAudioLines {...p} />;
    case "rainfall":
      return <LuCloudRain {...p} />;
    case "stream":
    case "waves":
      return <LuWaves {...p} />;
    case "beta":
      return <LuHeadphones {...p} />;
    default:
      return <LuMusic {...p} />;
  }
}

/** The volume slider, 0..100. Shared by the panel and the Music settings. */
export function FcVolume({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}) {
  // Drawn from local state while dragging and heard at once; saved once the
  // hand lets go, so a drag is one write, not fifty.
  const [draft, setDraft] = useState<number | null>(null);
  const dragging = useRef(false);
  const shown = draft ?? value;
  const Icon = shown === 0 ? LuVolumeX : shown < 50 ? LuVolume1 : LuVolume2;
  const commit = () => {
    if (draft != null && draft !== value) onChange(draft);
    setDraft(null);
  };
  return (
    <span className="fc-vol">
      <Icon size={14} aria-hidden="true" />
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={shown}
        disabled={disabled}
        aria-label={VOLUME_LABEL}
        className="fc-vol-range"
        style={{ "--fc-vol": `${shown}%` } as CSSProperties}
        onChange={(e) => {
          const v = Number(e.currentTarget.value);
          setDraft(v);
          setSoundVolume(v);
          // Keyboard steps have no "let go": save them as they come.
          if (!dragging.current) onChange(v);
        }}
        onPointerDown={() => (dragging.current = true)}
        onPointerUp={() => {
          dragging.current = false;
          commit();
        }}
        onPointerCancel={() => {
          dragging.current = false;
          commit();
        }}
        onBlur={commit}
        data-fc-volume=""
      />
    </span>
  );
}

export function FcSoundPicker({
  sound,
  onPick,
  volume,
  onVolume,
  placement = "up",
  open: openProp,
  onOpenChange,
  inline = false,
}: {
  sound: Sound;
  onPick: (s: Sound) => void;
  /** The panel's volume row; left out (the setup card) draws none. */
  volume?: number;
  onVolume?: (v: number) => void;
  /** Which way the panel opens from the chip. */
  placement?: "up" | "down";
  /** Optional control from outside (the phone shots open it by hand). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The rows only, always shown (the setup card), with no chip. */
  inline?: boolean;
}) {
  const [inner, setInner] = useState(false);
  const open = openProp ?? inner;
  const setOpen = (v: boolean) => {
    setInner(v);
    onOpenChange?.(v);
  };
  const root = useRef<HTMLDivElement>(null);
  const setRef = useRef(setOpen);
  setRef.current = setOpen;
  const openSettings = useNeedt3Ui((s) => s.openSettings);
  const setFocusOpen = useNeedt3Ui((s) => s.setFocusOpen);
  // Where the panel fits: the focus window clips it, so it opens on the side
  // with more room and is never taller than that room (the rows scroll).
  const [fit, setFit] = useState<{
    side: "up" | "down";
    max: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (!open || inline || !root.current) {
      setFit(null);
      return;
    }
    const chip = root.current.getBoundingClientRect();
    let top = 0;
    let bottom = window.innerHeight;
    for (
      let el = root.current.parentElement;
      el && el !== document.body;
      el = el.parentElement
    ) {
      const st = getComputedStyle(el);
      if (st.overflowY !== "visible" || st.overflowX !== "visible") {
        const r = el.getBoundingClientRect();
        top = Math.max(top, r.top);
        bottom = Math.min(bottom, r.bottom);
        break;
      }
    }
    const above = chip.top - top - 16;
    const below = bottom - chip.bottom - 16;
    const want = placement === "up" ? above : below;
    const side =
      want >= PANEL_TALL ? placement : above >= below ? "up" : "down";
    setFit({ side, max: Math.max(160, side === "up" ? above : below) });
  }, [open, inline, placement]);
  // Hidden until mounted: whether Web Audio exists is a client fact.
  const [can, setCan] = useState(false);
  useEffect(() => setCan(canPlaySound()), []);

  useEffect(() => {
    if (!open) return undefined;
    const down = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setRef.current(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setRef.current(false);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  if (!can) return null;
  const rows = (
    <div
      className={inline ? "fc-snd-panel is-inline" : "fc-snd-list"}
      role="radiogroup"
      aria-label={SOUND_LABEL}
    >
      {SOUND_GROUPS.map((g) => (
        <div className="fc-snd-group" key={g.id}>
          {g.id !== "off" ? (
            <span className="fc-snd-label">{soundGroups[g.id]}</span>
          ) : null}
          {g.items.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={sound === s}
              className={"fc-snd-row" + (sound === s ? " is-on" : "")}
              onClick={() => onPick(s)}
              data-fc-sound-row={s}
            >
              <SoundGlyph sound={s} />
              <span className="fc-snd-name">{soundNames[s]}</span>
              {sound === s ? <LuCheck size={14} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
  if (inline) return rows;
  return (
    <div className="fc-snd" ref={root} data-placement={fit?.side ?? placement}>
      <button
        type="button"
        className="px-chip-btn fc-chip"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${SOUND_LABEL}: ${soundNames[sound]}`}
        onClick={() => setOpen(!open)}
        data-fc-sound={sound}
      >
        <SoundGlyph sound={sound} />
        {soundNames[sound]}
      </button>
      {open ? (
        <div
          className="fc-snd-panel"
          data-fc-sound-panel=""
          style={fit ? { maxHeight: fit.max } : { visibility: "hidden" }}
        >
          {rows}
          <div className="fc-snd-foot">
            {volume != null && onVolume ? (
              <FcVolume value={volume} onChange={onVolume} />
            ) : (
              <span className="fc-vol" />
            )}
            <button
              type="button"
              className="fc-snd-gear"
              aria-label={SOUND_SETTINGS_LABEL}
              title={SOUND_SETTINGS_LABEL}
              onClick={() => {
                setOpen(false);
                // The focus window sits above Settings: put it away first.
                // The session and its sound go on (FocusHost keeps playing).
                setFocusOpen(false);
                openSettings("music");
              }}
              data-fc-sound-settings=""
            >
              <FiSettings size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
