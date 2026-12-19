/* GENERATED from the approved design (~/whatsnew-popups/daily-agent/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function DailyAgentArt() {
  return (
    <div className="wnp-art is-s2" data-art="daily-agent" aria-hidden="true">
      <div className="wn-scene">
        <div className="bn-grid da">
          <div
            className="bn l c-peach mv mv-1-5"
            style={v({ "--fy": "14px", "--fs": ".97" })}
          >
            <span className="bn-tag">Good morning</span>
            <svg
              className="sun mv mv-26-4"
              style={v({ "--fs": ".5", "--fr": "-40deg" })}
              width="26"
              height="26"
              viewBox="0 0 26 26"
              aria-hidden="true"
            >
              <circle
                cx="13"
                cy="13"
                r="5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
              />
              <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M13 2v3M13 21v3M2 13h3M21 13h3M5.2 5.2l2.1 2.1M18.7 18.7l2.1 2.1M5.2 20.8l2.1-2.1M18.7 7.3l2.1-2.1" />
              </g>
            </svg>
            <div className="gnd mv mv-6-5" style={v({ "--fs": ".5" })} />
            <div
              className="ico mv mv-4-6"
              style={v({ "--fy": "-34px", "--fs": ".9" })}
            >
              <span
                className="wa-brand"
                style={v({ width: "76px", height: "76px" })}
              >
                <img src="/whats-new/brand/needt.svg" alt="" />
              </span>
              <span className="bdg mv mv-14-4" style={v({ "--fs": ".3" })}>
                1
              </span>
            </div>
          </div>
          <div
            className="bn c-lilac mv mv-4-5"
            style={v({ "--fy": "14px", "--fs": ".97" })}
          >
            <div className="wa-card note">
              <div className="hd">
                <span
                  className="wa-brand"
                  style={v({ width: "18px", height: "18px" })}
                >
                  <img src="/whats-new/brand/needt.svg" alt="" />
                </span>
                Agent note<span className="t">07:30</span>
              </div>
              <p className="mv mv-11-4" style={v({ "--fy": "6px" })}>
                <i />
                Moved 2 slipped tasks.
              </p>
              <p className="mv mv-15-4" style={v({ "--fy": "6px" })}>
                <i />
                Nothing before 10:00.
              </p>
            </div>
          </div>
          <div
            className="bn c-sky mv mv-8-5"
            style={v({ "--fy": "14px", "--fs": ".97" })}
          >
            <div className="mv-row">
              <div className="cols">
                <span>Yesterday</span>
                <span>Today</span>
              </div>
              <div className="slot">
                <div className="ghost">Invoices</div>
                <div className="tk-wrap">
                  <div
                    className="tk mv mv-19-6"
                    style={v({ "--fx": "calc(-100% - 8px)", "--fo": "1" })}
                  >
                    <i
                      className="wa-dot"
                      style={v({ "--h": "var(--hue-violet)" })}
                    />
                    Invoices
                  </div>
                </div>
              </div>
              <div className="slot">
                <div className="ghost">Call Anna</div>
                <div className="tk-wrap">
                  <div
                    className="tk mv mv-22-6"
                    style={v({ "--fx": "calc(-100% - 8px)", "--fo": "1" })}
                  >
                    <i
                      className="wa-dot"
                      style={v({ "--h": "var(--hue-teal)" })}
                    />
                    Call Anna
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
