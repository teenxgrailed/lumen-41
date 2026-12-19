import { AgentsBoardArt } from "./AgentsBoardArt";
import { AskNeedtArt } from "./AskNeedtArt";
import { CalendarSyncArt } from "./CalendarSyncArt";
import { DailyAgentArt } from "./DailyAgentArt";
import { FocusSoundsArt } from "./FocusSoundsArt";
import { HabitsArt } from "./HabitsArt";
import { IdeaCardsArt } from "./IdeaCardsArt";
import { MailToTasksArt } from "./MailToTasksArt";
import { McpArt } from "./McpArt";
import { NeedsYouArt } from "./NeedsYouArt";
import { OpenApiArt } from "./OpenApiArt";
import { TelegramBotArt } from "./TelegramBotArt";

export const FEATURE_ART: Record<string, () => React.JSX.Element> = {
  habits: HabitsArt,
  "calendar-sync": CalendarSyncArt,
  "daily-agent": DailyAgentArt,
  "idea-cards": IdeaCardsArt,
  mcp: McpArt,
  "open-api": OpenApiArt,
  "agents-board": AgentsBoardArt,
  "needs-you": NeedsYouArt,
  "mail-to-tasks": MailToTasksArt,
  "ask-needt": AskNeedtArt,
  "focus-sounds": FocusSoundsArt,
  "telegram-bot": TelegramBotArt,
};
