/* GENERATED from the approved design (~/whatsnew-popups/open-api/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function OpenApiArt() {
  return (
    <div className="wnp-art gl-art" data-art="open-api" aria-hidden="true">
      <div className="gl-grid" />
      <div className="wn-stage gl oa">
        <div className="wn-scene stage-pos">
          <div className="beam mv mv-6-8" style={v({ "--fs": ".05" })} />
          <div
            className="hero mv mv-1-6"
            style={v({ "--fy": "14px", "--fs": ".9" })}
          >
            <div className="gl-hero " style={v({})}>
              <div className="plate back" />
              <div className="plate mid" />
              <div className="plate front" />
              <div className="glyph">
                <svg
                  width="42"
                  height="40"
                  viewBox="0 0 42 40"
                  fill="none"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient id="bg2" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" stopColor="var(--gg)" />
                      <stop
                        offset="1"
                        stopColor="var(--gg)"
                        stopOpacity=".62"
                      />
                    </linearGradient>
                  </defs>
                  <path
                    d="M15 6c-4 0-5 2-5 5v4c0 3-1.600 4.600-5 5 3.400.4 5 2 5 5v4c0 3 1 5 5 5M27 6c4 0 5 2 5 5v4c0 3 1.600 4.600 5 5-3.400.4-5 2-5 5v4c0 3-1 5-5 5"
                    stroke="url(#bg2)"
                    strokeWidth="4.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            </div>
          </div>
          <div className="L y1 mv mv-10-5" style={v({ "--fx": "-24px" })}>
            <span className="gl-chip">
              <span
                className="wa-brand"
                style={v({ width: "22px", height: "22px" })}
              >
                <img src="/whats-new/brand/curl.svg" alt="" />
              </span>
              GET /tasks
            </span>
          </div>
          <div
            className="gl-line lnl y1 mv mv-14-3"
            style={v({ "--fs": ".1", marginTop: "14px" })}
          />
          <div
            className="gl-line lnr y1 mv mv-15-3"
            style={v({ "--fs": ".1", marginTop: "14px" })}
          />
          <div className="R y1 mv mv-16-5" style={v({ "--fx": "16px" })}>
            <span className="gl-chip res">
              200 · 3 tasks
              <i className="ok" />
            </span>
          </div>
          <div className="L y2 mv mv-17-5" style={v({ "--fx": "-24px" })}>
            <span className="gl-chip">
              <span
                className="wa-brand"
                style={v({ width: "22px", height: "22px" })}
              >
                <img src="/whats-new/brand/zapier.svg" alt="" />
              </span>
              POST /tasks
            </span>
          </div>
          <div
            className="gl-line lnl y2 mv mv-21-3"
            style={v({ "--fs": ".1", marginTop: "14px" })}
          />
          <div
            className="gl-line lnr y2 mv mv-22-3"
            style={v({ "--fs": ".1", marginTop: "14px" })}
          />
          <div className="R y2 mv mv-23-5" style={v({ "--fx": "16px" })}>
            <span className="gl-chip res">
              201 · created
              <i className="ok" />
            </span>
          </div>
          <div className="L y3 mv mv-24-5" style={v({ "--fx": "-24px" })}>
            <span className="gl-chip">
              <span
                className="wa-brand"
                style={v({ width: "22px", height: "22px" })}
              >
                <img src="/whats-new/brand/make.svg" alt="" />
              </span>
              PATCH /tasks/42
            </span>
          </div>
          <div
            className="gl-line lnl y3 mv mv-28-3"
            style={v({ "--fs": ".1", marginTop: "14px" })}
          />
          <div
            className="gl-line lnr y3 mv mv-29-3"
            style={v({ "--fs": ".1", marginTop: "14px" })}
          />
          <div className="R y3 mv mv-30-5" style={v({ "--fx": "16px" })}>
            <span className="gl-chip res">
              200 · moved
              <i className="ok" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
