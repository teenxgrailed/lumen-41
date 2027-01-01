"use client";

import { useEffect, useRef, useState } from "react";

import { FOUND_US_CHOICES, FOUND_US_TEXT_MAX } from "@/lib/found-us";
import {
  useFirstReplanDemo,
  useFirstReplanHints,
} from "@/lib/needt3/hooks/first-replan";
import { useFoundUs } from "@/lib/needt3/hooks/found-us";

import { useStarterGameCard } from "../starter-game/StarterGameSlot";
import { useOnboardingResumeHref } from "./OnboardingResumeBanner";

/**
 * "Where did you find Needt?", one quiet row under the day's list. It waits
 * only for what is asking something right now: the setup banner, the first
 * replan, the starter game, and what the screen reports as `blocked` (the
 * weekly review, ending the day). It stays for three days from the first time
 * it was on screen, unless answered or skipped.
 */
export function FoundUsRow({ blocked }: { blocked: boolean }) {
  const resume = useOnboardingResumeHref();
  const demo = useFirstReplanDemo();
  const hint = useFirstReplanHints().current;
  const starter = useStarterGameCard();
  const { ask, seen, finish } = useFoundUs();
  const busy =
    blocked ||
    resume !== null ||
    demo.isPending ||
    hint === "card" ||
    hint === "replanned" ||
    starter.show ||
    starter.hold;
  if (!ask || busy) return null;
  return <Row seen={seen} finish={finish} />;
}

function Row({
  seen,
  finish,
}: Pick<ReturnType<typeof useFoundUs>, "seen" | "finish">) {
  const ref = useRef<HTMLDivElement>(null);
  const [other, setOther] = useState(false);
  const [text, setText] = useState("");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      seen();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        seen();
      },
      { threshold: 0.6 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);

  return (
    <div
      ref={ref}
      className="hd-sample hd-found"
      role="group"
      aria-label="Where did you find Needt?"
      data-hd-found-us=""
    >
      <span className="hd-sample-title hd-found-title">
        Where did you find Needt?
      </span>
      <span className="hd-found-choices">
        {FOUND_US_CHOICES.map((c) => (
          <button
            key={c.id}
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-sm"
            data-found-choice={c.id}
            aria-pressed={c.id === "other" ? other : undefined}
            onClick={() =>
              c.id === "other"
                ? setOther(true)
                : finish({ action: "answer", choice: c.id })
            }
          >
            {c.label}
          </button>
        ))}
      </span>
      <button
        type="button"
        className="nx-btn nx-btn-text nx-btn-sm hd-found-skip"
        data-found-skip=""
        onClick={() => finish({ action: "skip" })}
      >
        Skip
      </button>
      {other ? (
        <form
          className="hd-found-other"
          onSubmit={(e) => {
            e.preventDefault();
            finish({
              action: "answer",
              choice: "other",
              text: text.trim() || undefined,
            });
          }}
        >
          <input
            autoFocus
            className="hd-found-input"
            aria-label="Where was it?"
            placeholder="Where was it? (optional)"
            maxLength={FOUND_US_TEXT_MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="nx-btn nx-btn-secondary nx-btn-sm">
            Send
          </button>
        </form>
      ) : null}
    </div>
  );
}
