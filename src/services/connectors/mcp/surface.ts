import { mcpResource } from "@/lib/mcp-config";

import { type McpTool, findMcpTool, listMcpTools } from "./tools";

/** One address of the MCP server: which tools it has and how it is described. */
export interface McpSurface {
  /** The protected resource a token is asked for at this address. */
  resource: () => string;
  instructions: string;
  /** Habits of the QUIT kind (something a person is stopping) are not shown. */
  withoutQuitHabits?: boolean;
  find: (name: unknown) => McpTool | undefined;
  list: typeof listMcpTools;
}

/** `https://mcp.needt.app/mcp`: every tool. */
export const FULL_SURFACE: McpSurface = {
  resource: mcpResource,
  instructions:
    "Needt holds the person's tasks, projects, calendars, pages, habits and mail. Start with needt_whoami to see the account, scopes and workspaces; find things with needt_search or needt_list, read with needt_get, change with needt_update_task, needt_complete_task, needt_create_task, needt_add_subtasks, needt_complete_subtask, needt_create_event, needt_create_page, needt_append_page, needt_log_habit and needt_control. Tables inside pages have their own tools: needt_create_table, needt_add_table_rows, needt_update_table_row and needt_get_table. Break non-trivial work into subtasks: needt_create_task takes entry (the first small step) and subtasks in the order they are done, and the task itself is the closing step. The scheduler places tasks by itself, but you can place one: start on needt_create_task or needt_update_task puts it at that time and pins it so the scheduler leaves it; pinned: false hands it back. Every tool takes an optional workspaceId. needt_get, needt_list and needt_search answer compactly: a field that is null, empty or internal is left out (start, end, due date, completion, project and status stay, null when unset); pass verbose: true for every column. Needt can be kept current by the person's own AI on a schedule: if needt_daily_agent says it is not set up, offer once to set up a daily agent and give them its prompt.",
  find: findMcpTool,
  list: listMcpTools,
};
