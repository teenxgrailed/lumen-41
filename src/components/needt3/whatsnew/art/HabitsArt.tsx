/* GENERATED from the approved design (~/whatsnew-popups/habits/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function HabitsArt() {
  return (
    <div className="wnp-art is-s1" data-art="habits" aria-hidden="true">
      <div className="wn-scene">
        <div className="fc-grid">
          <div className="fc c-peach mv mv-1-5" style={v({ "--fy": "22px" })}>
            <div className="fc-obj">
              <div
                className="wa-card hb1 mv mv-5-5"
                style={v({ "--fy": "10px", "--fs": ".96" })}
              >
                <div className="r1">
                  <i className="wa-check" />
                  Read
                </div>
                <div className="r2">
                  <span className="wa-chip">20 min</span>
                </div>
                <div className="r3">Evenings</div>
              </div>
            </div>
            <div className="fc-folder">
              <div className="fc-tab">01</div>
              <div className="fc-panel">
                <b>Set it once</b>
                <span>Pick a time of day.</span>
              </div>
            </div>
          </div>
          <div className="fc c-sky mv mv-9-5" style={v({ "--fy": "22px" })}>
            <div className="fc-obj">
              <div
                className="wa-card hb-day mv mv-13-4"
                style={v({ "--fy": "8px" })}
              >
                <div
                  className="wa-block mv mv-14-4"
                  style={v({ "--h": "var(--hue-blue)", "--fy": "6px" })}
                >
                  Team sync
                </div>
                <div className="gap mv mv-16-4" style={v({ "--fy": "6px" })}>
                  Free
                </div>
                <div
                  className="wa-block mv mv-18-4"
                  style={v({ "--h": "var(--hue-amber)", "--fy": "6px" })}
                >
                  Dentist
                </div>
              </div>
            </div>
            <div className="fc-folder">
              <div className="fc-tab">02</div>
              <div className="fc-panel">
                <b>Needt reads</b>
                <span>your whole day.</span>
              </div>
            </div>
          </div>
          <div className="fc c-lilac mv mv-18-5" style={v({ "--fy": "22px" })}>
            <div className="fc-obj">
              <div
                className="wa-card hb-day mv mv-22-4"
                style={v({ "--fy": "8px" })}
              >
                <div
                  className="wa-block"
                  style={v({ "--h": "var(--hue-blue)" })}
                >
                  Team sync
                </div>
                <div className="gap filled">
                  <div
                    className="wa-block habit mv mv-28-6"
                    style={v({
                      "--fx": "46px",
                      "--fo": "0",
                      borderRadius: "8px",
                    })}
                  >
                    Read
                  </div>
                </div>
                <div
                  className="wa-block"
                  style={v({ "--h": "var(--hue-amber)" })}
                >
                  Dentist
                </div>
              </div>
            </div>
            <div className="fc-folder">
              <div className="fc-tab">03</div>
              <div className="fc-panel">
                <b>It fits in</b>
                <span>around your plans.</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
