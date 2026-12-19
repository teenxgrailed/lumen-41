/* GENERATED from the approved design (~/whatsnew-popups/mcp/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function McpArt() {
  return (
    <div className="wnp-art gl-art" data-art="mcp" aria-hidden="true">
      <div className="gl-grid" />
      <div className="wn-stage gl mc">
        <div className="wn-scene stage-pos">
          <div className="gl-line lnL mv mv-12-4" style={v({ "--fs": ".1" })} />
          <div className="gl-line lnR mv mv-15-4" style={v({ "--fs": ".1" })} />
          <div
            className="hero mv mv-1-6"
            style={v({ "--fy": "16px", "--fs": ".9" })}
          >
            <div className="gl-hero " style={v({})}>
              <div className="plate back" />
              <div className="plate mid" />
              <div className="plate front" />
              <div className="glyph">
                <svg
                  width="40"
                  height="40"
                  viewBox="0 0 40 40"
                  fill="none"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="pg" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="var(--gg)" />
                      <stop
                        offset="1"
                        stopColor="var(--gg)"
                        stopOpacity=".62"
                      />
                    </linearGradient>
                  </defs>
                  <path
                    d="M14 5v9M26 5v9"
                    stroke="url(#pg)"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                  />
                  <path d="M9 14h22v6a11 11 0 0 1-22 0z" fill="url(#pg)" />
                  <path
                    d="M20 31v5"
                    stroke="url(#pg)"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                  />
                </svg>
              </div>
            </div>
          </div>
          <div
            className="chipL mv mv-7-6"
            style={v({ "--fx": "-36px", "--fy": "-8px" })}
          >
            <span className="gl-chip">
              <span
                className="wa-brand"
                style={v({ width: "22px", height: "22px" })}
              >
                <img src="/whats-new/brand/claude.svg" alt="" />
              </span>
              Claude
            </span>
          </div>
          <div
            className="chipR mv mv-10-6"
            style={v({ "--fx": "36px", "--fy": "-8px" })}
          >
            <span className="gl-chip">
              <span
                className="wa-brand"
                style={v({ width: "22px", height: "22px" })}
              >
                <img src="/whats-new/brand/openai.svg" alt="" />
              </span>
              Codex
            </span>
          </div>
          <div className="r1 mv mv-20-6" style={v({ "--fy": "14px" })}>
            <div className="wnp-gl-row">
              <i className="wa-check" />
              Plan Friday<span className="meta">Claude</span>
              <span
                className="wa-brand"
                style={v({ width: "18px", height: "18px" })}
              >
                <img src="/whats-new/brand/claude.svg" alt="" />
              </span>
            </div>
          </div>
          <div className="r2 mv mv-24-6" style={v({ "--fy": "14px" })}>
            <div className="wnp-gl-row">
              <i className="wa-check" />
              Move gym to 18:00<span className="meta">Codex</span>
              <span
                className="wa-brand"
                style={v({ width: "18px", height: "18px" })}
              >
                <img src="/whats-new/brand/openai.svg" alt="" />
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
