import type { PermissionMode } from "../../shared/chat.ts";
import type { ModelEntry } from "../../shared/models.ts";
import type { Personality, Settings } from "../../shared/settings.ts";
import { instruction_fallback } from "../chats/workspace.ts";
import { major_effort } from "../model/catalog.ts";
import { open_scratchpad } from "../scratchpad/index.ts";
import type { Tool } from "../tools/types.ts";
import { claude_plan_sections } from "./claude-plan.ts";
import { list_top_level, load_project_docs } from "./project.ts";
import { major_mode } from "./agents.ts";
import { compose_sections, render_sections, type PromptSection } from "./sections.ts";

export type { PromptSection } from "./sections.ts";

export type PromptSectionInput = { chat_id: string; tool_names: Set<string> };

export type PromptSectionProvider = (input: PromptSectionInput) => Promise<PromptSection[]>;

let section_provider: PromptSectionProvider | null = null;

export const set_prompt_sections = (fn: PromptSectionProvider) => {
  section_provider = fn;
};

export type BuildPromptInput = {
  model: ModelEntry;
  settings: Settings;
  mode: PermissionMode;
  plan: boolean;
  personality: Personality;
  project_root: string;
  chat_id: string;
  tools: Tool[];
  user_attachments: boolean;
  effort: string;
  deferred_mcp: string[];
  role: PromptSection | null;
  claude_plan?: boolean;
  lead?: boolean;
};

const user_titles = new Set(["personality", "user_instructions", "project_instructions"]);

export const arrange_sections = (sections: PromptSection[], major: PromptSection[], extra: PromptSection[], role: PromptSection | null): PromptSection[] => {
  const built_in = sections.filter((section) => section.title !== "project_listing" && !user_titles.has(section.title));
  const listing = sections.filter((section) => section.title === "project_listing");
  const user_rules = sections.filter((section) => user_titles.has(section.title));
  const memories = extra.filter((section) => section.title === "memories");
  const other_extra = extra.filter((section) => section.title !== "memories");
  return [...built_in, ...major, ...other_extra, ...listing, ...(role ? [role] : []), ...user_rules, ...memories];
};

const extra_sections = async (input: BuildPromptInput, tool_names: Set<string>): Promise<PromptSection[]> => {
  if (!section_provider) {
    return [];
  }
  try {
    return await section_provider({ chat_id: input.chat_id, tool_names });
  } catch (error) {
    console.error(`[prompts] extra section provider failed for chat ${input.chat_id}:`, error);
    return [];
  }
};

const chat_scratchpad = async (chat_id: string): Promise<string | null> => {
  try {
    return await open_scratchpad(chat_id);
  } catch (error) {
    console.error(`[prompts] creating the scratchpad folder of chat ${chat_id} failed, the prompt leaves it out:`, error);
    return null;
  }
};

export const build_system_prompt = async (input: BuildPromptInput): Promise<string> => {
  const tool_names = new Set(input.tools.map((tool) => tool.spec.name));
  const [project_docs, listing, extra, scratchpad] = await Promise.all([
    instruction_fallback(input.chat_id).then((fallback) => load_project_docs(input.project_root, fallback)),
    list_top_level(input.project_root),
    extra_sections(input, tool_names),
    chat_scratchpad(input.chat_id),
  ]);
  const composed = compose_sections({
    model: input.model,
    mode: input.mode,
    plan: input.plan,
    personality: input.personality,
    project_root: input.project_root,
    scratchpad,
    project_docs,
    listing,
    custom_instructions: input.settings.custom_instructions,
    tool_names,
    user_attachments: input.user_attachments,
    major: input.effort === major_effort,
    deferred_mcp: input.deferred_mcp,
    lead: input.lead,
  });
  const major = input.effort === major_effort && tool_names.has("deploy_agent") && !input.lead ? [major_mode()] : [];
  const sections = input.claude_plan ? claude_plan_sections(composed) : composed;
  return render_sections(arrange_sections(sections, major, extra, input.role));
};
