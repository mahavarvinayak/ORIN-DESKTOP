import { TOOL_BRIDGE_ENV } from "./agents-bridge.ts";
import { TOOL_LIMIT_ENV } from "../tool-count-limit.ts";
import { TOOL_SCHEMA_PROFILE_ENV } from "../tool-schema-profile.ts";
import { DEFER_TOOLS_ENV } from "./agents-claude-defer.ts";

/** The settings the harness gives the agents MCP server, and the only ones a request may carry over HTTP. */
export const AGENTS_MCP_ENV = ["ORIN_BOT_ID", "ORIN_THREAD_ID", "ORIN_EXTERNAL_RUNTIME", "ORIN_CHIEF_OF_STAFF",
  "ORIN_SKILL_AUTHORING_ENABLED", "ORIN_SKILL_BURGER", "ORIN_MEMORY_ENABLED", "ORIN_SHARED_COMPUTERS_ENABLED", "ORIN_CLOUD_HOME", "ORIN_VOICE_NOTES", "ORIN_SPEECH",
  "ORIN_X_RESEARCH", "ORIN_RESEARCH", "ORIN_TEAM_PEOPLE", "ORIN_TEAM_BOARD", "ORIN_BOT", "ORIN_COMPUTER_SELECTION", "ORIN_ROOM", "ORIN_IMAGE_GENERATION", "ORIN_VIDEO_GENERATION", "ORIN_MEETINGS", "ORIN_APP_HOSTING", "ORIN_TOOLS_OFF", "ORIN_LOCAL_VM", "ORIN_TEAMMATE_SKILLS", "ORIN_ALLOWED_AGENT_TOOLS", TOOL_BRIDGE_ENV, TOOL_LIMIT_ENV,
  // The engine's schema profile: the URL form carries it as the stdio proxy's environment does.
  TOOL_SCHEMA_PROFILE_ENV,
  // Claude's deferred catalog: the URL form carries it as the stdio proxy's environment does.
  DEFER_TOOLS_ENV] as const;
