/* GENERATED from the approved design (~/whatsnew-popups/idea-cards/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function IdeaCardsArt() {
  return (
    <div className="wnp-art is-s2" data-art="idea-cards" aria-hidden="true">
      <div className="wn-scene">
        <div className="bn-grid wnp-ic">
          <div
            className="bn l c-butter mv mv-1-5"
            style={v({ "--fy": "14px", "--fs": ".97" })}
          >
            <div className="cards">
              <div
                className="wa-card idea mv mv-5-5"
                style={v({ "--fy": "12px", rotate: "-1deg" })}
              >
                <div>
                  <div className="tt">Sunday reset</div>
                  <div className="mm">Idea · 30 min</div>
                </div>
                <div className="acts">
                  <span className="take a-take">Take</span>
                  <span className="skip a-take">Skip</span>
                  <span className="taken a-taken">Taken</span>
                </div>
              </div>
              <div
                className="wa-card idea b-card mv mv-9-5"
                style={v({ "--fy": "12px", rotate: "1deg" })}
              >
                <div>
                  <div className="tt">5 km run</div>
                  <div className="mm">Idea · 40 min</div>
                </div>
                <div className="acts">
                  <span className="take b-skip">Take</span>
                  <span className="skip b-skip">Skip</span>
                  <span className="skipped b-skipped">Skipped</span>
                </div>
              </div>
            </div>
          </div>
          <div
            className="bn c-sky mv mv-5-5"
            style={v({ "--fy": "14px", "--fs": ".97" })}
          >
            <div className="plan">
              <div className="hd">
                <span>Your plan</span>
                <span>Fri</span>
              </div>
              <div className="wa-block" style={v({ "--h": "var(--hue-teal)" })}>
                Pay rent
              </div>
              <div className="slot">
                <div className="empty" />
                <div
                  className="wa-block mv mv-22-5"
                  style={v({
                    "--h": "var(--hue-green)",
                    "--fy": "-6px",
                    "--fs": ".94",
                  })}
                >
                  Sunday reset
                </div>
              </div>
              <div
                className="wa-block"
                style={v({ "--h": "var(--hue-amber)" })}
              >
                Gym
              </div>
            </div>
          </div>
          <div
            className="bn c-lilac mv mv-9-5"
            style={v({ "--fy": "14px", "--fs": ".97" })}
          >
            <span className="hint">Today’s deck</span>
            <span className="wa-chip cnt">3 ideas</span>
            <div
              className="wa-card dk d1 mv mv-13-5"
              style={v({ "--fx": "30px", "--fs": ".94" })}
            >
              <i />
              <i />
            </div>
            <div
              className="wa-card dk d2 mv mv-15-5"
              style={v({ "--fx": "-30px", "--fs": ".94" })}
            >
              <i />
              <i />
            </div>
            <div
              className="wa-card dk d3 mv mv-11-5"
              style={v({ "--fy": "16px", "--fs": ".94" })}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
                <path d="M9 18h6" />
                <path d="M10 22h4" />
              </svg>
              <i />
              <i />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
