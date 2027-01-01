"use client";

import { useEffect, useRef, useState } from "react";

import { FOUND_US_CHOICES, FOUND_US_TEXT_MAX } from "@/lib/found-us";
import {
  useFirstReplanDemo,
  useFirstReplanHints,
} from "@/lib/needt3/hooks/first-replan";
import { useFoundUs } from "@/lib/needt3/hooks/found-us";
import { useSampleStatus } from "@/lib/needt3/hooks/sample";

import { useStarterGameCard } from "../starter-game/StarterGameSlot";
import { useOnboardingResumeHref } from "./OnboardingResumeBanner";

/**
 * "Where did you find Needt?", the last and quietest thing on Home. It waits
 * while any first-day card is still there (setup banner, sample day, first
 * replan, starter game) or the screen says another ask is up (`blocked`). It
 * is shown once: the first time it is actually on screen is recorded.
 */
export function FoundUsRow({ blocked }: { blocked: boolean }) {
  const resume = useOnboardingResumeHref();
  const sample = useSampleStatus();
  const demo = useFirstReplanDemo();
  const hint = useFirstReplanHints().current;
  const starter = useStarterGameCard();
  const { ask, seen, finish } = useFoundUs();
  const busy =
    blocked ||
    resume !== null ||
    sample.data?.present !== false ||
    demo.isPending ||
    hint !== null ||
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
      <button
        type="button"
        className="nx-btn nx-btn-text nx-btn-sm"
        data-found-skip=""
        onClick={() => finish({ action: "skip" })}
      >
        Skip
      </button>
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
