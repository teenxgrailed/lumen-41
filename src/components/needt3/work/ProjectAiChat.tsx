"use client";

/* "Chat with AI" on a project: the project's brief (built on the server from
   its tasks, pages, memory and fitting connectors) started in the AI the
   person already uses. Desktop shows it as a menu beside the page's ⋯; the
   phone lists the same actions in a sheet (ProjectsPhone). */
import { type ReactNode, useState } from "react";

import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { LuCopy, LuSparkles, LuTerminal } from "react-icons/lu";

import {
  type ApiProjectAiPrompt,
  useProjectAiPrompt,
} from "@/lib/needt3/hooks/project-ai-prompt";

import { BrandIcon } from "../brand";
import { useV3PortalContainer } from "../ctx/PortalScope";
import { useExit } from "../ctx/useExit";
import { copyText, openUrl } from "../places/board/clipboard";

/** Above the floating rail and the shell's sheets, like the ⋯ menu. */
const MENU_Z = 1200;

export const AI_CHAT_LABEL = "Chat with AI";

export interface AiChatAction {
  id: "claude" | "chatgpt" | "code";
  title: string;
  line: string;
  icon: (size: number) => ReactNode;
  run: () => void;
}

/** Opens an AI with the brief, or copies it first when it is too long for a link. */
function launch(data: ApiProjectAiPrompt, url: string, app: string) {
  if (!data.links.promptInUrl) {
    void copyText(data.prompt, `Brief copied: paste it into ${app}`);
  }
  openUrl(url);
}

/** The actions, in the order both surfaces list them. */
export function aiChatActions(data: ApiProjectAiPrompt): AiChatAction[] {
  return [
    {
      id: "claude",
      title: "Open in Claude",
      line: "A new chat that starts with this project",
      icon: (size) => <BrandIcon id="claude" size={size} />,
      run: () => launch(data, data.links.claude, "Claude"),
    },
    {
      id: "chatgpt",
      title: "Open in ChatGPT",
      line: "The same brief in a new ChatGPT chat",
      icon: (size) => <BrandIcon id="chatgpt" size={size} />,
      run: () => launch(data, data.links.chatgpt, "ChatGPT"),
    },
    {
      id: "code",
      title: "Copy for coding agents",
      line: "Paste it into Claude Code or Codex to start a session",
      icon: (size) => <LuTerminal size={size} aria-hidden />,
      run: () =>
        void copyText(
          data.prompt,
          "Brief copied: paste it into Claude Code or Codex"
        ),
    },
  ];
}

/** Desktop: a ghost icon button beside the project's ⋯, opening the actions. */
export function ProjectAiMenu({ projectId }: { projectId: string }) {
  const container = useV3PortalContainer();
  const [open, setOpen] = useState(false);
  // Fetched as the pointer arrives, so the brief is usually there on open.
  const [warm, setWarm] = useState(false);
  const [shown, leaving] = useExit(open, 130);
  const brief = useProjectAiPrompt(projectId, warm || open);
  const actions = brief.data ? aiChatActions(brief.data) : [];

  return (
    <Dropdown.Root open={open} onOpenChange={setOpen} modal={false}>
      <Dropdown.Trigger asChild>
        <button
          type="button"
          aria-label={AI_CHAT_LABEL}
          title={AI_CHAT_LABEL}
          className="btn-icon btn-ghost"
          onPointerEnter={() => setWarm(true)}
          onFocus={() => setWarm(true)}
          data-wk-ai-chat
        >
          <LuSparkles size={18} aria-hidden />
        </button>
      </Dropdown.Trigger>
      {shown && container ? (
        <Dropdown.Portal container={container} forceMount>
          <Dropdown.Content
            forceMount
            align="end"
            sideOffset={6}
            style={{ position: "relative", zIndex: MENU_Z }}
            className={`nx-pop is-right${leaving ? " is-leaving" : ""}`}
          >
            <div className="nt-menu" style={{ width: 240 }}>
              <Dropdown.Label className="nt-menu-label">
                {brief.isError
                  ? "Could not prepare the brief"
                  : brief.data
                    ? AI_CHAT_LABEL
                    : "Preparing the brief…"}
              </Dropdown.Label>
              {actions.map((action) => (
                <Dropdown.Item
                  key={action.id}
                  className="nt-menu-item"
                  onSelect={action.run}
                  data-wk-ai-action={action.id}
                >
                  {action.icon(14)}
                  {action.title}
                </Dropdown.Item>
              ))}
              {brief.data ? (
                <>
                  <Dropdown.Separator className="nt-menu-sep" />
                  <Dropdown.Item
                    className="nt-menu-item"
                    onSelect={() =>
                      void copyText(brief.data.prompt, "Brief copied")
                    }
                    data-wk-ai-action="copy"
                  >
                    <LuCopy size={14} aria-hidden />
                    Copy the brief
                  </Dropdown.Item>
                </>
              ) : null}
            </div>
          </Dropdown.Content>
        </Dropdown.Portal>
      ) : null}
    </Dropdown.Root>
  );
}
