"use client";

import { useEffect, useRef, useState } from "react";

import {
  FOCUS_VOLUME_PREF,
  type Sound,
  soundOf,
  volumeOf,
} from "@/lib/needt3/focus";
import { canPlaySound, playSound, stopSound } from "@/lib/needt3/focus-audio";
import { useFocusSession } from "@/lib/needt3/hooks/focus";
import { useSetPref, useSettings } from "@/lib/needt3/hooks/settings";

import { useMark } from "./SettingsContext";

/**
 * The Music settings, desktop and phone: the same two prefs the Focus sound
 * picker writes (`focusAmbient`, `focusVolume`), so a choice made in either
 * place is the other's too, and a Listen button to hear a sound before a
 * session. While a session runs the sound is already playing and follows every
 * change, so there is nothing to preview and the button is not offered.
 */
export function useMusicControl() {
  const settings = useSettings();
  const setPref = useSetPref();
  const mark = useMark();
  const session = useFocusSession();
  const prefs = settings.data?.prefs;
  const sound: Sound = soundOf(prefs?.focusAmbient);
  const volume = volumeOf(prefs?.[FOCUS_VOLUME_PREF]);
  const running = !!session.data;
  const [listening, setListening] = useState(false);
  const [can, setCan] = useState(false);
  useEffect(() => setCan(canPlaySound()), []);

  // A preview follows the pick while it lasts.
  useEffect(() => {
    if (!listening || running) return;
    if (sound === "off") {
      setListening(false);
      stopSound();
      return;
    }
    void playSound(sound);
  }, [listening, running, sound]);
  // A session that starts takes the sound over: the preview just ends.
  useEffect(() => {
    if (running) setListening(false);
  }, [running]);
  // Leaving the page ends a preview, never a session's sound.
  const live = useRef({ listening, running });
  live.current = { listening, running };
  useEffect(
    () => () => {
      if (live.current.listening && !live.current.running) stopSound();
    },
    []
  );

  const save = (key: string, value: unknown) =>
    void setPref(key, value).then((saved) => saved && mark());

  return {
    sound,
    volume,
    setSound: (s: Sound) => save("focusAmbient", s),
    setVolume: (v: number) => save(FOCUS_VOLUME_PREF, volumeOf(v)),
    /** False where the browser has no Web Audio: the page says so. */
    can,
    running,
    listening,
    toggleListen: () => {
      if (listening) {
        setListening(false);
        stopSound();
      } else if (sound !== "off") setListening(true);
    },
    off: !settings.data,
  };
}
