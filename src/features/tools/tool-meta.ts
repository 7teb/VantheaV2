import type { ToolStep } from "../../../shared/chat.ts";
import { call_shell, type ShellKind } from "../../../shared/shell.ts";
import type { ToolView, ToolViewKind } from "../../../shared/tool-view.ts";
import { visual_tool_name } from "../../../shared/visual.ts";
import type { MessageKey, Translate } from "../../i18n/translate.ts";
import type { RunRef } from "../../state/agents-reduce.ts";
import { hook_blocked } from "./hook-runs.ts";
import { entry, fixed, with_x } from "./tool-meta-entry.ts";
import { computer_kind_meta, computer_metas, computer_target_key } from "./tool-meta-computer.ts";
import { hook_metas, hook_target_key } from "./tool-meta-hooks.ts";
import { scheduled_metas, scheduled_target_key } from "./tool-meta-scheduled.ts";
import type { Label, ToolCategory, ToolMeta } from "./tool-meta-types.ts";

export const text_arg = (step: ToolStep, key: string): string => {
  const value = step.args[key];
  return typeof value === "string" ? value : "";
};

export const base_name = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export const page_address = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

export const view_of = <K extends ToolViewKind>(step: ToolStep, kind: K): Extract<ToolView, { kind: K }> | null =>
  step.view?.kind === kind ? (step.view as Extract<ToolView, { kind: K }>) : null;

const run_starters = new Set(["deploy_agent", "continue_agent"]);

export const started_runs = (step: ToolStep): RunRef[] => {
  const group = view_of(step, "agents");
  if (group) {
    return group.agents.map(({ agent_id, run_id }) => ({ agent_id, run_id }));
  }
  const view = view_of(step, "agent");
  return view && run_starters.has(step.name) ? [{ agent_id: view.agent_id, run_id: view.run_id }] : [];
};

export const group_size = (step: ToolStep): number => view_of(step, "agents")?.agents.length ?? (Array.isArray(step.args.agents) ? step.args.agents.length : 0);

const step_path = (step: ToolStep): string => {
  const view = step.view;
  if (view && (view.kind === "read" || view.kind === "edit" || view.kind === "outline")) {
    return view.path;
  }
  return text_arg(step, "path") || text_arg(step, "file") || (step.progress?.draft_path ?? "");
};

const command_of = (step: ToolStep) => view_of(step, "command")?.command ?? (text_arg(step, "command") || view_of(step, "background")?.command || "");

export const compact_command = (command: string) => !command.includes("\n") && command.length <= 64;

const file_name = (step: ToolStep) => base_name(step_path(step));

const agent_name = (step: ToolStep) => view_of(step, "agent")?.name || text_arg(step, "name") || text_arg(step, "agent_id");

const skill_name = (step: ToolStep) => view_of(step, "skill")?.name || text_arg(step, "name");

const skill_file = (step: ToolStep) => [skill_name(step), text_arg(step, "file")].filter(Boolean).join("/");

const query_of = (step: ToolStep) => view_of(step, "grep")?.query ?? text_arg(step, "query");

const server_name = (step: ToolStep) => text_arg(step, "name");

const listed_root = (step: ToolStep) => view_of(step, "files")?.root || text_arg(step, "path");

const listed_label: Label = (t, step) => {
  const root = listed_root(step);
  return root && root !== "." ? t("tool_label.listed_in", { x: root }) : t("tool_label.listed");
};

const viewed_file = (step: ToolStep) => base_name(view_of(step, "text")?.text || step_path(step));

const shown_name = (step: ToolStep) => {
  const paths: unknown[] = view_of(step, "shown_images")?.images.map((image) => image.path) ?? (Array.isArray(step.args.paths) ? step.args.paths : []);
  const first = typeof paths[0] === "string" ? base_name(paths[0]) : "";
  return paths.length > 1 ? `${first} +${paths.length - 1}` : first;
};

const visual_title = (step: ToolStep) => view_of(step, "visual")?.title || text_arg(step, "title");

const titled = (plain: MessageKey, named_key: MessageKey): Label => (t, step) => {
  const title = visual_title(step);
  return title ? t(named_key, { x: title }) : t(plain);
};

const question_label = (one: MessageKey, many: MessageKey): Label => (t, step) => {
  const count = view_of(step, "questions")?.questions.length ?? (Array.isArray(step.args.questions) ? step.args.questions.length : 0);
  return count > 1 ? t(many, { n: count }) : t(one);
};

type ShellLabelKeys = { ask: MessageKey; running: MessageKey; moved: MessageKey; ran: MessageKey };

const shell_label_keys: Record<ShellKind, ShellLabelKeys> = {
  powershell: { ask: "tool_label.run_shell_ask", running: "tool_label.run_shell", moved: "tool_label.moved_shell_background", ran: "tool_label.ran_shell" },
  bash: { ask: "tool_label.run_bash_ask", running: "tool_label.run_bash", moved: "tool_label.moved_bash_background", ran: "tool_label.ran_bash" },
};

const command_label = (active: boolean): Label => (t, step) => {
  const command = command_of(step);
  const keys = shell_label_keys[call_shell(step.name, step.args)];
  if (step.status === "awaiting_approval") {
    return t(keys.ask);
  }
  if (active) {
    return compact_command(command) ? t("tool_label.running", { x: command }) : t(keys.running);
  }
  if (step.view?.kind === "background") {
    return compact_command(command) ? t("tool_label.moved_background", { x: command }) : t(keys.moved);
  }
  return compact_command(command) ? t("tool_label.ran", { x: command }) : t(keys.ran);
};

const command_attempt: Label = (t, step) => {
  const view = view_of(step, "command");
  if (view && (view.exit_code !== null || view.timed_out)) {
    return command_label(false)(t, step);
  }
  const command = command_of(step);
  return compact_command(command) ? t("tool_label.run_cmd", { x: command }) : t(shell_label_keys[call_shell(step.name, step.args)].ask);
};

const edit_done: Label = (t, step) => t(view_of(step, "edit")?.created ? "tool_label.created" : "tool_label.edited", { x: file_name(step) });

const edit_active: Label = (t, step) => {
  const name = file_name(step);
  if (!name) {
    return t("tools.live_editing_generic");
  }
  return t(step.name === "write_file" ? "tool_label.writing" : "tool_label.editing", { x: name });
};

export const read_urls = (step: ToolStep): string[] => {
  const urls: unknown = view_of(step, "web_search")?.urls ?? step.args.urls;
  return Array.isArray(urls) ? urls.filter((url): url is string => typeof url === "string") : [];
};

export const web_query = (step: ToolStep) => view_of(step, "web_search")?.query || text_arg(step, "query");

const web_label = (search: Label, one_page: MessageKey, pages: MessageKey): Label => (t, step) => {
  const failed = view_of(step, "web_search")?.failed?.map((entry) => entry.url) ?? [];
  const urls = read_urls(step).filter((url, _, all) => !failed.includes(url) || failed.length >= all.length);
  if (urls.length > 1) {
    return t(pages, { n: urls.length });
  }
  return urls[0] ? t(one_page, { x: page_address(urls[0]) }) : search(t, step);
};

const script_name = /\bname\s*:\s*(['"`])([^'"`\n]+)\1/;

const workflow_name = (step: ToolStep): string => {
  const view = view_of(step, "workflow");
  if (view) {
    return view.name;
  }
  if (step.approval?.kind === "agent_message" && step.approval.tool === "run_workflow") {
    return step.approval.to_name;
  }
  return text_arg(step, "name") || (script_name.exec(text_arg(step, "script"))?.[2] ?? "") || base_name(text_arg(step, "script_path")) || text_arg(step, "run_id") || text_arg(step, "resume_from");
};

const deploy_label = (agent_key: MessageKey, lead_key: MessageKey): Label => (t, step) => t(text_arg(step, "profile") === "lead" ? lead_key : agent_key, { x: agent_name(step) });

const group_label = (counted: MessageKey, plain: MessageKey): Label => (t, step) => {
  const count = group_size(step);
  return count > 1 ? t(counted, { n: count }) : t(plain);
};

const parent_message = entry("agent_message", "messages", fixed("tool_label.message_main"), fixed("tool_label.messaged_main"));

const workflow_label = (named_key: MessageKey, plain: MessageKey): Label => (t, step) => {
  const name = workflow_name(step);
  return name ? t(named_key, { x: name }) : t(plain);
};

const named: Record<string, ToolMeta> = {
  run_command: entry("terminal", "commands", command_label(true), command_label(false), command_attempt),
  run_bash: entry("bash", "commands", command_label(true), command_label(false), command_attempt),
  start_background_task: entry("background", "commands", fixed("tool_label.starting_background"), fixed("tool_label.started_background")),
  get_background_task: entry("background", "task_checks", fixed("tool_label.checking_background"), fixed("tool_label.checked_background")),
  cancel_background_task: entry("background", "task_stops", fixed("tool_label.stopping_background"), fixed("tool_label.stopped_background")),
  read_file: entry("file", "reads", with_x("tool_label.reading", file_name), with_x("tool_label.read", file_name), with_x("tool_label.read_attempt", file_name)),
  read_attachment: entry("file", "reads", with_x("tool_label.reading_attachment", file_name), with_x("tool_label.read_attachment", file_name)),
  get_file_outline: entry("outline", "reads", with_x("tool_label.outlining", file_name), with_x("tool_label.outlined", file_name)),
  list_files: entry("files", "listings", fixed("tool_label.listing"), listed_label),
  grep_files: entry("search", "searches", with_x("tool_label.grepping", query_of), with_x("tool_label.searched", query_of), with_x("tool_label.search_attempt", query_of)),
  write_file: entry("edit", "edits", edit_active, edit_done, with_x("tool_label.write_attempt", file_name)),
  replace_in_file: entry("edit", "edits", edit_active, edit_done, with_x("tool_label.edit_attempt", file_name)),
  update_todos: entry("todos", "todos", fixed("tool_label.update_todos"), fixed("tool_label.todos")),
  present_plan: entry("plan", "other", fixed("tool_label.planning"), fixed("tool_label.planned")),
  ask_user: entry("question", "questions", question_label("tool_label.asking", "tool_label.asking_many"), question_label("tool_label.asked", "tool_label.asked_many")),
  web_search: entry(
    "web",
    "web",
    web_label(fixed("tool_label.web_search"), "tool_label.reading", "tool_label.reading_pages"),
    web_label(with_x("tool_label.searched_web", web_query), "tool_label.read", "tool_label.read_pages"),
    web_label(with_x("tool_label.search_web_attempt", web_query), "tool_label.read_attempt", "tool_label.read_pages"),
  ),
  generate_image: entry("image", "images", fixed("tool_label.generating_image"), fixed("tool_label.generated_image"), fixed("tool_label.generate_image_attempt")),
  present_images: entry("image", "other", fixed("tool_label.presenting_images"), fixed("tool_label.presented_images")),
  show_images: entry("image", "images", with_x("tool_label.showing_images", shown_name), with_x("tool_label.showed_images", shown_name)),
  analyze_image: entry("image", "other", fixed("tool_label.analyze_image"), fixed("tool_label.analyzed_image")),
  view_image: entry("image", "reads", with_x("tool_label.viewing_image", file_name), with_x("tool_label.viewed_image", viewed_file)),
  listen_audio: entry("audio", "reads", with_x("tool_label.listening_audio", file_name), with_x("tool_label.listened_audio", viewed_file)),
  [visual_tool_name]: entry("visual", "visuals", titled("tool_label.visualizing", "tool_label.visualizing_named"), titled("tool_label.visualized", "tool_label.visualized_named")),
  deploy_agent: entry("agent", "agents", deploy_label("tool_label.deploying_agent", "tool_label.deploying_lead"), deploy_label("tool_label.deployed_agent", "tool_label.deployed_lead")),
  deploy_agents: entry(
    "agent",
    "agents",
    group_label("tool_label.deploying_agents", "tool_label.deploying_agents_plain"),
    group_label("tool_label.deployed_agents", "tool_label.deployed_agents_plain"),
    group_label("tool_label.deploy_agents_attempt", "tool_label.deploy_agents_attempt_plain"),
  ),
  continue_agent: entry("agent", "agent_runs", with_x("tool_label.continuing_agent", agent_name), with_x("tool_label.continued_agent", agent_name)),
  get_agent_status: entry("agent", "agent_checks", with_x("tool_label.agent_status", agent_name), with_x("tool_label.checked_agent", agent_name)),
  cancel_agent: entry("agent", "agent_stops", with_x("tool_label.cancel_agent", agent_name), with_x("tool_label.stopped_agent", agent_name)),
  run_workflow: entry("workflow", "workflows", workflow_label("workflow.label_starting", "workflow.label_starting_plain"), workflow_label("workflow.label_completed", "workflow.label_completed_plain")),
  stop_workflow: entry("workflow", "workflow_stops", workflow_label("workflow.label_stopping", "workflow.label_stopping_plain"), workflow_label("workflow.label_stopped", "workflow.label_stopped_plain")),
  message_agent: entry("agent_message", "messages", fixed("tool_label.message_agent"), fixed("tool_label.messaged_agent"), fixed("tool_label.message_agent_attempt")),
  message_main_agent: parent_message,
  message_lead: parent_message,
  message_peer: entry("agent_message", "messages", fixed("tool_label.message_peer"), fixed("tool_label.messaged_peer")),
  list_agents: entry("agent", "other", fixed("tool_label.list_agents"), fixed("tool_label.listed_agents")),
  remember: entry("memory", "memory", fixed("tool_label.remember"), fixed("tool_label.remembered"), fixed("tool_label.remember_attempt")),
  forget: entry("memory", "memory", fixed("tool_label.forget"), fixed("tool_label.forgot"), fixed("tool_label.forget_attempt")),
  list_memories: entry("memory", "memory", fixed("tool_label.list_memories"), fixed("tool_label.listed_memories")),
  read_skill: entry("skill", "skills", with_x("tool_label.read_skill", skill_file), with_x("tool_label.read_skill_done", skill_file)),
  install_skill: entry("skill", "skill_installs", with_x("tool_label.install_skill", skill_name), with_x("tool_label.installed_skill", skill_name), with_x("tool_label.install_skill_attempt", skill_name)),
  datetime: entry("clock", "other", fixed("tool_label.datetime"), fixed("tool_label.checked_datetime")),
  context_status: entry("gauge", "other", fixed("tool_label.context_status"), fixed("tool_label.checked_context")),
  list_models: entry("models", "other", fixed("tool_label.list_models"), fixed("tool_label.listed_models")),
  claude_usage: entry("gauge", "other", fixed("tool_label.claude_usage"), fixed("tool_label.checked_claude_usage")),
  add_mcp_server: entry("mcp", "mcp_servers", with_x("tool_label.adding_mcp", server_name), with_x("tool_label.added_mcp", server_name), with_x("tool_label.add_mcp", server_name)),
  load_mcp_tools: entry("mcp", "tool_loads", fixed("tool_label.loading_tools"), fixed("tool_label.loaded_tools")),
  check_page: entry("page_check", "other", with_x("tool_label.check_page", (step) => base_name(text_arg(step, "path"))), with_x("tool_label.check_page_done", (step) => base_name(text_arg(step, "path")))),
  ...hook_metas,
  ...scheduled_metas,
  ...computer_metas,
};

const browser_target = (step: ToolStep) => text_arg(step, "ref") || text_arg(step, "target");

const point_target = (step: ToolStep) => {
  const { x, y } = step.args;
  return typeof x === "number" && typeof y === "number" ? `${x}, ${y}` : "";
};

export const page_detail = (step: ToolStep) => (step.status === "failed" ? "" : (view_of(step, "browser")?.detail ?? ""));

const page_name = (step: ToolStep) => {
  const view = step.status === "failed" ? null : view_of(step, "browser");
  return view?.title || view?.url || text_arg(step, "url");
};

const acted_on = (pick: (step: ToolStep) => string) => (step: ToolStep) => page_detail(step) || pick(step);

const by_action = (keys: Record<string, MessageKey>, fallback: MessageKey): Label => (t, step) => {
  const action = text_arg(step, "action");
  const key = Object.hasOwn(keys, action) ? keys[action] : undefined;
  const x = page_name(step);
  return key && x ? t(key, { x }) : t(fallback);
};

const tab_done = by_action(
  { new: "tool_label.browser_tab_opened", select: "tool_label.browser_tab_selected", close: "tool_label.browser_tab_closed" },
  "tool_label.browser_tabs_done",
);

const navigate_done = by_action(
  { goto: "tool_label.browser_navigated", back: "tool_label.browser_went_back", forward: "tool_label.browser_went_forward", reload: "tool_label.browser_reloaded" },
  "tool_label.browser_navigate_done",
);

const navigate_attempt = by_action({ goto: "tool_label.browser_open_attempt" }, "tool_label.browser_navigate_done");

const clicked: Label = (t, step) => t(step.args.double === true ? "tool_label.browser_double_clicked" : "tool_label.browser_clicked", { x: acted_on(browser_target)(step) });

const browser: Record<string, ToolMeta> = {
  browser_tabs: entry("browser_tabs", "browser", fixed("tool_label.browser_tabs"), fixed("tool_label.browser_tabs_done")),
  browser_tab: entry("browser_tabs", "browser", fixed("tool_label.browser_tabs"), tab_done),
  browser_navigate: entry("browser_navigate", "browser", fixed("tool_label.browser_navigate"), navigate_done, navigate_attempt),
  browser_snapshot: entry("browser_snapshot", "browser", fixed("tool_label.browser_snapshot"), fixed("tool_label.browser_snapshot_done")),
  browser_console: entry("browser_console", "browser", fixed("tool_label.browser_console"), fixed("tool_label.browser_console_done")),
  browser_eval: entry("browser_eval", "browser", fixed("tool_label.browser_eval"), fixed("tool_label.browser_eval_done")),
  browser_click: entry("browser_click", "browser", with_x("tool_label.browser_click", browser_target), clicked, fixed("tool_label.browser_click_attempt")),
  browser_type: entry("browser_type", "browser", with_x("tool_label.browser_type", browser_target), with_x("tool_label.browser_typed", acted_on(browser_target))),
  browser_key: entry("browser_key", "browser", with_x("tool_label.browser_key", (step) => text_arg(step, "key")), with_x("tool_label.browser_pressed", acted_on((step) => text_arg(step, "key")))),
  browser_scroll: entry("browser_scroll", "browser", fixed("tool_label.browser_scroll"), fixed("tool_label.browser_scrolled")),
  browser_wait: entry("browser_wait", "browser", fixed("tool_label.browser_wait"), fixed("tool_label.browser_waited")),
  browser_screenshot: entry("browser_screenshot", "browser", fixed("tool_label.browser_screenshot"), fixed("tool_label.browser_screenshot_done")),
  browser_click_point: entry("browser_click", "browser", with_x("tool_label.browser_click", point_target), with_x("tool_label.browser_clicked", acted_on(point_target))),
  browser_visual_analyze: entry("browser_look", "browser", fixed("tool_label.browser_vision"), fixed("tool_label.browser_vision_done")),
  browser_visual_click: entry("browser_click", "browser", with_x("tool_label.browser_visual_click", browser_target), with_x("tool_label.browser_visual_clicked", acted_on(browser_target))),
};

const mcp_parts = (step: ToolStep) => {
  const view = view_of(step, "mcp");
  if (view) {
    return { server: view.server, tool: view.tool };
  }
  const name = step.name === "call_mcp_tool" ? text_arg(step, "name") : step.name;
  const [server = "", ...tool] = name.slice("mcp__".length).split("__");
  return { server, tool: tool.join("__") };
};

const mcp_meta = entry("mcp", "mcp", (t, step) => t("tool_label.mcp", mcp_parts(step)));

const by_kind: Record<ToolViewKind, ToolMeta> = {
  files: named.list_files,
  read: named.read_file,
  grep: named.grep_files,
  outline: named.get_file_outline,
  edit: named.write_file,
  command: named.run_command,
  background: named.get_background_task,
  agent: named.get_agent_status,
  agents: named.deploy_agents,
  workflow: named.run_workflow,
  peer_message: named.message_peer,
  todos: named.update_todos,
  plan: named.present_plan,
  web_search: named.web_search,
  image: named.present_images,
  generated_images: named.generate_image,
  shown_images: named.show_images,
  browser: entry("browser", "browser", with_x("tool_label.browser_action", (step) => view_of(step, "browser")?.action ?? "")),
  computer: computer_kind_meta,
  mcp: mcp_meta,
  tool_load: named.load_mcp_tools,
  memory: named.list_memories,
  hooks: hook_metas.list_hooks,
  scheduled_tasks: scheduled_metas.list_scheduled_tasks,
  skill: named.read_skill,
  models: named.list_models,
  claude_usage: named.claude_usage,
  questions: named.ask_user,
  visual: named[visual_tool_name],
  text: entry("text", "other", with_x("tool_label.running", (step) => step.name), with_x("tool_label.ran", (step) => step.name)),
};

const fallback = entry("clock", "other", (t, step) => (step.name ? t("tool_label.running", { x: step.name }) : t("tool_label.working")), (t, step) => t("tool_label.ran", { x: step.name }), (t, step) => t("tool_label.run_cmd", { x: step.name }));

export const tool_meta = (step: ToolStep): ToolMeta => {
  if (step.name.startsWith("mcp__") || step.name === "call_mcp_tool") {
    return mcp_meta;
  }
  const named_meta = Object.hasOwn(named, step.name) ? named[step.name] : null;
  const browser_meta = Object.hasOwn(browser, step.name) ? browser[step.name] : null;
  return named_meta ?? browser_meta ?? (step.view ? kind_meta(step.view.kind) : fallback);
};

export const kind_meta = (kind: ToolViewKind): ToolMeta => Object.hasOwn(by_kind, kind) ? by_kind[kind] : fallback;

const hidden_tools = new Set(["read_attachment"]);

export const is_hidden_step = (step: ToolStep) => hidden_tools.has(step.name);

export const is_active_status = (status: ToolStep["status"]) =>
  status === "drafting" || status === "queued" || status === "running" || status === "awaiting_approval";

const labels_while_drafting = new Set<ToolCategory>(["edits", "visuals"]);

const denied_target = (t: Translate, step: ToolStep): string => {
  if (tool_meta(step) === mcp_meta) {
    return t("tool_label.mcp", mcp_parts(step));
  }
  const target_key = hook_target_key(step.name) ?? scheduled_target_key(step.name) ?? computer_target_key(step.name);
  if (target_key) {
    return t(target_key);
  }
  return command_of(step) || step_path(step) || query_of(step) || agent_name(step) || skill_name(step) || workflow_name(step) || step.name;
};

export const tool_label = (t: Translate, step: ToolStep): string => {
  const meta = tool_meta(step);
  if (step.status === "denied") {
    return t(hook_blocked(step) ? "hooks.blocked_label" : "tool_label.denied", { x: denied_target(t, step) });
  }
  if (step.status === "drafting" && !labels_while_drafting.has(meta.category)) {
    return t("tool_label.drafting");
  }
  if (step.status === "failed") {
    return meta.attempt(t, step);
  }
  return is_active_status(step.status) ? meta.active(t, step) : meta.done(t, step);
};
