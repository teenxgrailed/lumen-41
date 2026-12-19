/* GENERATED from the approved design (~/whatsnew-popups/agents-board/index.html, 19.12.26). */

/* eslint-disable @next/next/no-img-element */
import type { CSSProperties } from "react";

const v = (o: Record<string, string>) => o as CSSProperties;

export function AgentsBoardArt() {
  return (
    <div className="wnp-art art-s4" data-art="agents-board" aria-hidden="true">
      <div className="wn-stage">
        <div className="wn-scene">
          <div className="bw ab-win">
            <div className="bw-bar">
              <i />
              <i />
              <i />
              <span className="bw-url">app.needt.app/agents</span>
            </div>
            <div className="ab-head" style={v({ left: "10px" })}>
              Open
            </div>
            <div className="ab-head" style={v({ left: "180px" })}>
              Working
            </div>
            <div className="trow ab-r1">
              <i className="mk" style={v({ background: "#3b82f6" })} />
              <span className="t">Launch notes</span>
              <img
                className="av slot ab-av1"
                src="/whats-new/brand/claude.svg"
                alt=""
              />
              <span className="slot ab-back">
                <svg
                  stroke="currentColor"
                  fill="none"
                  strokeWidth="2"
                  viewBox="0 0 24 24"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  height="1em"
                  width="1em"
                >
                  <path d="M9 14 4 9l5-5" />
                  <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
                </svg>
              </span>
            </div>
            <div className="trow ab-r2">
              <i className="mk" style={v({ background: "#22a05a" })} />
              <span className="t">Fix RSS import</span>
              <img
                className="av slot ab-av2"
                src="/whats-new/brand/openai.svg"
                alt=""
              />
            </div>
            <div className="trow ab-r3">
              <i className="mk" style={v({ background: "#ed990e" })} />
              <span className="t">Plan next week</span>
            </div>
            <div className="trow ab-r4">
              <i className="mk" style={v({ background: "#8b5cf6" })} />
              <span className="t">Summarise inbox</span>
              <img
                className="av slot"
                src="/whats-new/brand/claude.svg"
                alt=""
              />
            </div>
            <div className="ab-foot">
              <img className="av" src="/whats-new/brand/claude.svg" alt="" />
              <img className="av" src="/whats-new/brand/openai.svg" alt="" />
              <img className="av" src="/whats-new/brand/chatgpt.svg" alt="" />
              <span>3 agents online</span>
            </div>
          </div>
          <div className="cur ab-cl" style={v({ "--c": "#d97757" })}>
            <svg viewBox="0 0 15 19" aria-hidden="true">
              <path d="M1.2 1.2v14.6l3.7-3.4 2.9 6 2.5-1.2-2.8-5.8 5-.2z" />
            </svg>
            <span className="cur-pill">Claude</span>
          </div>
          <div className="cur ab-cx" style={v({ "--c": "#0f9f7e" })}>
            <svg viewBox="0 0 15 19" aria-hidden="true">
              <path d="M1.2 1.2v14.6l3.7-3.4 2.9 6 2.5-1.2-2.8-5.8 5-.2z" />
            </svg>
            <span className="cur-pill">Codex</span>
          </div>
          <div className="cur ab-yu" style={v({ "--c": "#2e6de9" })}>
            <svg viewBox="0 0 15 19" aria-hidden="true">
              <path d="M1.2 1.2v14.6l3.7-3.4 2.9 6 2.5-1.2-2.8-5.8 5-.2z" />
            </svg>
            <span className="cur-pill">You</span>
          </div>
        </div>
      </div>
    </div>
  );
}
