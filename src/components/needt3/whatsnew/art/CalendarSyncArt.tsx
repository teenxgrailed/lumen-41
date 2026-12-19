/* GENERATED from the approved design (~/whatsnew-popups/calendar-sync/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function CalendarSyncArt() {
  return (
    <div className="wnp-art is-s1" data-art="calendar-sync" aria-hidden="true">
      <div className="wn-scene">
        <div className="fc-grid">
          <div className="fc c-sky mv mv-1-5" style={v({ "--fy": "22px" })}>
            <div className="fc-obj">
              <div className="cs1">
                <div className="tiles">
                  <div
                    className="mv mv-5-4"
                    style={v({ "--fy": "10px", "--fs": ".8", rotate: "-5deg" })}
                  >
                    <span
                      className="wa-brand"
                      style={v({ width: "30px", height: "30px" })}
                    >
                      <img src="/whats-new/brand/gcal.svg" alt="" />
                    </span>
                  </div>
                  <div
                    className="mv mv-7-4"
                    style={v({ "--fy": "10px", "--fs": ".8" })}
                  >
                    <span
                      className="wa-brand"
                      style={v({ width: "30px", height: "30px" })}
                    >
                      <img src="/whats-new/brand/outlook.svg" alt="" />
                    </span>
                  </div>
                  <div
                    className="mv mv-9-4"
                    style={v({ "--fy": "10px", "--fs": ".8", rotate: "5deg" })}
                  >
                    <span
                      className="wa-brand"
                      style={v({ width: "30px", height: "30px" })}
                    >
                      <img src="/whats-new/brand/icloud.svg" alt="" />
                    </span>
                  </div>
                </div>
                <span
                  className="wa-chip mv mv-12-4"
                  style={v({ "--fy": "6px", "--fs": ".9" })}
                >
                  3 calendars
                </span>
              </div>
            </div>
            <div className="fc-folder">
              <div className="fc-tab">01</div>
              <div className="fc-panel">
                <b>Connect</b>
                <span>Pick your calendars.</span>
              </div>
            </div>
          </div>
          <div className="fc c-mint mv mv-9-5" style={v({ "--fy": "22px" })}>
            <div className="fc-obj">
              <div
                className="wa-card cs2 mv mv-13-4"
                style={v({ "--fy": "8px" })}
              >
                <div className="ln mv mv-15-4" style={v({ "--fx": "-20px" })}>
                  <span
                    className="wa-brand"
                    style={v({ width: "14px", height: "14px" })}
                  >
                    <img src="/whats-new/brand/gcal.svg" alt="" />
                  </span>
                  Standup
                </div>
                <div className="ln mv mv-17-4" style={v({ "--fx": "-20px" })}>
                  <span
                    className="wa-brand"
                    style={v({ width: "14px", height: "14px" })}
                  >
                    <img src="/whats-new/brand/outlook.svg" alt="" />
                  </span>
                  Dentist
                </div>
                <div className="ln mv mv-19-4" style={v({ "--fx": "-20px" })}>
                  <span
                    className="wa-brand"
                    style={v({ width: "14px", height: "14px" })}
                  >
                    <img src="/whats-new/brand/icloud.svg" alt="" />
                  </span>
                  Lunch
                </div>
              </div>
            </div>
            <div className="fc-folder">
              <div className="fc-tab">02</div>
              <div className="fc-panel">
                <b>They sync</b>
                <span>Events land.</span>
              </div>
            </div>
          </div>
          <div className="fc c-peach mv mv-18-5" style={v({ "--fy": "22px" })}>
            <div className="fc-obj">
              <div
                className="wa-card cs3 mv mv-22-4"
                style={v({ "--fy": "8px" })}
              >
                <div
                  className="wa-block mv mv-23-4"
                  style={v({ "--h": "var(--hue-blue)", "--fy": "-8px" })}
                >
                  Standup
                </div>
                <div
                  className="wa-block mv mv-25-4"
                  style={v({ "--h": "var(--hue-rose)", "--fy": "-8px" })}
                >
                  Dentist
                </div>
                <div
                  className="wa-block mv mv-27-4"
                  style={v({ "--h": "var(--hue-green)", "--fy": "-8px" })}
                >
                  Lunch
                </div>
                <i
                  className="cs-badge mv mv-29-4"
                  style={v({ "--fs": ".4" })}
                />
              </div>
            </div>
            <div className="fc-folder">
              <div className="fc-tab">03</div>
              <div className="fc-panel">
                <b>One day</b>
                <span>All in step.</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
