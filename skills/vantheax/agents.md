# Sub-agents in VantheaX

The main agent can start sub-agents that work in the background of the same chat. Sub-agents cannot contact the user by themselves, but the user can message a running one directly (see Who talks to whom). They can talk to each other. Only the main agent and leads deploy agents: a lead is a sub-agent with its own team (see Leads and teams), explore and worker agents deploy nothing.

## Tools of the main agent

- `deploy_agent`: starts a new agent and returns at once. Arguments: `name` (shown to the user), `description` (one line), `topic` (required, one word or short phrase for the area of work, for example `parser`), optional `scope` (list of project paths the agent owns or works in), `prompt` (the task), `profile` (`explore`, `worker` or `lead`), optional `without_tools` (list of tool names taken away from the chosen profile for this agent, for example `["run_command", "run_bash"]` for a worker that may only read and edit files; it can only remove tools the profile has, and an unknown name fails with the list of the profile's tools), optional `model` (exact id from `list_models`, default is the main agent's model), optional `effort` (default is the main agent's effort) and optional `fork_turns` (`all` or `none`, default `all`). The result names the agents that are already running, with their topics.
  - With `fork_turns` `all` the new agent starts on a copy of the conversation of the agent that deployed it, up to the deploy_agent or deploy_agents call: the user's messages, the answers, the tool calls and their results. It knows what the main agent knows, so the prompt only needs the task. Its first request reuses the main agent's system prompt and tool list unchanged, so the model provider can serve the copied part from its prompt cache instead of billing it as new input. The agent's role and its task follow after the copy. Of the copied tool list only the tools of its own profile work; a call to another one fails with "<tool> is not a tool of your <profile> profile". After its first compaction, and in every later continue_agent run, the agent uses its own system prompt and tool list.
  - `fast` (true or false, default false) runs the agent on OpenAI's Fast processing: quicker answers at about twice the price per token. It works only with the OpenAI models list_models marks with "Fast available"; any other model fails. The main agent is told to ask the user first and to set it only after a yes, never on its own to save time; that is a rule for the model, the app shows no card for it. The agent stays on Fast in later continue_agent runs, and the Background Tasks panel shows it behind the model name ("GPT 6.2 Sol Fast"). Leads cannot give it to their members, and no agent takes Fast over from the chat.
  - The copy needs the same model and effort. deploy_agent with another `model` or `effort` and `fork_turns` `all` fails and tells the caller to set `fork_turns` to `none`.
  - With `fork_turns` `none` the agent starts with only its prompt and knows nothing else about the chat, so the prompt has to be a complete standalone task.
  - A lead's deploy_agent and deploy_agents work the same way: its members start on a copy of the lead's conversation.
  - So that the tool lists match, the main agent's tool list also holds message_main_agent, message_lead and message_peer. They are for sub-agents; a call by the main agent fails.
  - An agent on the Claude plan starts as a fork of the Claude Code session of the agent that deployed it, so it has what that agent has at that moment, including what Claude Code compacted, and reuses its system prompt and tool list. When that session cannot be forked, it gets the copied conversation as one text block in its first message; old tool results are left out of that block when it does not fit.
- `deploy_agents`: starts two or more agents with one call. Arguments: optional `shared` (what every agent of the group must know, written once) and `agents` (the list; each entry has the arguments of `deploy_agent`: its own name, description, topic, scope, prompt, profile, without_tools, model, effort, fork_turns and, for the main agent, fast). Nothing starts before the whole list is written; then all of them start at the same moment, so each one sees the others in its first roster and can message them right away. The app puts `shared`, with the names of the group, in front of each agent's own prompt; the prompts can be completely different. All or nothing: when one entry is wrong, or the group does not fit under the limit of running agents, none is started and the error names every problem. After the start they are ordinary agents with their own reports. The main agent and leads are told to use it whenever they start more than one agent, and not for an agent that needs the finished result of another one. In the chat it is one row, "Deployed 6 subagents" ("6 Subagenten gestartet"), that opens to the list of the agents with their topic and current status; a click on one opens its transcript.
- `continue_agent`: starts another run of an existing agent on its kept context. After cancellation it waits for the previous run to finish saving its context before starting the new one. The agent keeps its name, topic, scope, profile and model; when its model was replaced in the catalog by a newer one, it continues on that successor. An agent that was cut off by a crash or by closing the app continues with every step it had finished. Answers other agents sent it after it finished arrive at the start of this run. Tools removed with `without_tools` stay removed, also after an app restart. The main agent is told to prefer it over a new deploy_agent when a finished agent already worked on the same files or question, especially when it finished within about the last hour, because its kept context saves reading everything again and the provider has probably still cached it; a new agent is for unrelated work, another profile or model, or when the earlier run went wrong or its context is already long.
- `list_agents`: the roster of the chat (see below).
- `message_agent`: sends an instruction to a running agent. It arrives at the start of the agent's next round, after the step it is on. With `interrupt: true` (default false) it arrives at once, on every model: the app cuts off the response the agent is working on and stops its running tool calls, and the agent goes on in the same run with the message and its earlier context. The unfinished reasoning is lost, and a stopped command can be half done. The agent is told which calls completed, which were stopped while running (with their last output) and which never started; stopped and not started calls show as cancelled rows in its transcript. A call that waits for an approval is withdrawn. Interrupting a lead does not stop its team, and a running context compaction finishes first. It fails if the agent is not running; use continue_agent then. The main agent messages its own sub-agents and leads, never the members of a lead's team.
- `get_agent_status`: detail of one agent's latest run (see below). It never waits; do not poll it.
- `cancel_agent`: stops a running run. No report comes back from that run; continue_agent can start the agent again later.
- `list_models`: lists the catalog models with their price per 1M tokens and which of them can listen to audio, for choosing an agent model. The built-in skill `model-guide` says which model and effort fit which job and what they cost.

Agent ids can be given as the full id, as the short form `Name#xxxxxxxx` or `xxxxxxxx` that the roster shows, or as a unique leading part of the full id.

Limits: by default at most 20 agents started with deploy_agent, deploy_agents or continue_agent can run at once in one chat. The number is `max_running_agents` in `%USERPROFILE%\.VantheaX\config.json`, a file the app creates with `{ "max_running_agents": 20 }` at start when it is missing; the app reads it at every agent start, so a change applies to the next deploy without a restart. It must be a whole number above 0; anything else, a broken file or a missing file counts as 20. When the user asks to raise or lower the limit, set the value with run_command in PowerShell, for example for 40: `New-Item -ItemType Directory -Force "$env:USERPROFILE\.VantheaX" | Out-Null; [IO.File]::WriteAllText("$env:USERPROFILE\.VantheaX\config.json", '{ "max_running_agents": 40 }')`. Write it this way rather than with Set-Content, which adds a byte order mark in Windows PowerShell. A deploy over the limit fails with an error that names the file; a deploy_agents group that does not fit completely starts none of its agents. The members of a lead's team count toward the same number, and a deploy over the limit fails for the main agent and for leads alike. There is no limit on the number or length of messages between agents or to the main agent.

Agents of a workflow do not count against these 20 and have no limit of their own (see Agents of a workflow); the 20 apply to agents started with deploy_agent, deploy_agents or continue_agent.

Agents work under the permission mode the main turn had when it deployed them (continue_agent: the mode of the current turn). Switching the mode picker later does not change a running agent. Their approval requests appear at the composer as "<name> requests permission" ("<name> benötigt eine Freigabe"); for a member of a lead's team the name is preceded by its lead, for example "Test matrix › Node 22 run". The More button in the titlebar and its "Background tasks" item show a yellow dot while an agent waits for approval.

## Profiles

- `explore`: read-only; its file tools stay inside the project.
- `worker`: can also edit files and run commands, under the same permission checks as the main agent. Anything outside the project folder needs a worker.
- `lead`: a worker's tools plus the agent tools for a team of its own (see Leads and teams). Only the main agent can deploy a lead.
- `without_tools` on deploy_agent, or on one entry of deploy_agents, removes single tools from either profile for one agent. The main agent uses it only when the user asks for it or the task clearly requires it. The agent cannot use those tools, even after continue_agent or a restart. A fork that inherits its parent's tool list can still see the definitions, and the instructions tell it which tools work. A call to one fails with "<tool> was removed from your tools by the main agent" (for a member of a lead's team: "by your lead"). The roster, list_agents, get_agent_status and the agent's completion report show it as "worker (without run_command, run_bash)", and the review of an agent's actions receives its profile and delegated task.
- Claude plan: a sub-agent on a Claude model while Claude models is set to Claude plan (see settings.md) runs as its own Claude Code session, with its profile's tools, the same permission checks and its own system prompt, exactly as a main turn on the Claude plan (see Turns on the Claude plan in turns.md). Each running agent is its own Claude Code process and counts against the same limit of agents per chat. continue_agent continues the agent's session when its previous run was on the Claude plan in the same project folder, otherwise the run starts a new session that receives the agent's stored conversation; an agent continued on another model keeps its conversation too. Deleting an agent deletes its Claude Code session. A Claude-plan agent never falls back to OpenRouter.

## Leads and teams

The main agent can deploy a lead: deploy_agent with profile `lead`. A lead runs its own team. It splits its part of the work into tasks, deploys explore and worker agents for them (its members), checks their reports and reports the result of the whole team to the main agent in one report. The main agent is told to give a part of the work to one lead when it consists of three or more related tasks that run in parallel and need coordination among themselves, and to deploy sub-agents directly for fewer parallel tasks, for unrelated tasks and for anything it wants to check itself. Several leads can run side by side, and the main agent can still deploy sub-agents directly next to them. A lead can never deploy another lead and members deploy nothing, so the deepest chain is main agent, lead, member. These rights are enforced in the tools, not only in the prompts: the lead's deploy_agent and deploy_agents reject the profile `lead`.

- Tools of a lead: every tool a worker has (files, commands, web search, list_models, update_todos, view_image, listen_audio and the rest) plus deploy_agent and deploy_agents (explore and worker only), continue_agent, cancel_agent and message_agent, which act only on its own members, list_agents, get_agent_status, message_main_agent and message_peer. Like a worker it has no ask_user, no run_workflow, no remember, no MCP and no browser tools.
- Tools of a member: those of a sub-agent of its profile, with message_lead in place of message_main_agent. `without_tools` for a member is checked against that set.
- Model and effort: the main agent picks a lead's model and effort like for any sub-agent. A member runs on its lead's model and effort unless the lead picks others (list_models).
- Leads and members work the same on every route an agent can run on (OpenRouter, the ChatGPT plan, the Claude plan). A lead on the Claude plan keeps its Claude Code session open while it waits for its team.

### Who talks to whom

- The user talks to the main agent, and can also message one running sub-agent, lead or team member directly: open its transcript in the Background Tasks panel and write into the field at the bottom ("@Mira Note to Mira …" / "Hinweis an Mira …"). Only that agent gets the message; neither the main agent, its lead nor other agents see it, unless the agent mentions it in its report. It arrives at the start of the agent's next round and outranks its earlier instructions. The message shows on the right of the transcript at once with "Sent" ("Gesendet"), which turns into "Seen" ("Gesehen") when the agent takes it into its next round, or "Not delivered" ("Nicht zugestellt") when the run ends first. The automatic review counts it as a message of the user, for that agent's actions. The field is there only while the agent runs.
- The main agent and a lead talk with message_agent and message_main_agent, as the main agent and a sub-agent do. A lead and its members talk with message_agent and message_lead. By itself a member never reaches the main agent or the user: when it needs a decision only the user can make, the question goes from the member to its lead (message_lead), from the lead to the main agent (message_main_agent) and from the main agent to the user (ask_user), and the answer comes back the same way.
- The main agent instructs and continues a lead, never its members: message_agent or continue_agent on a member fails and names the lead to go through. It can still read every agent (list_agents, get_agent_status) and stop any agent (cancel_agent).
- `message_lead` sends a finding to the lead while the member keeps working; it arrives at the start of the lead's next round. It fails when the lead is not running, and the member then puts the content into its final report.
- message_peer reaches the agents at the sender's own level: the members of one team reach each other, and the leads and the main agent's own sub-agents reach each other. Members of different teams do not message each other; that goes through their leads. A refused message names the route (message_lead to the own lead, message_agent to the own member, the lead of the other team).
- Digest lines about messages between agents go to the direct parent: the lead for its members, the main agent for its own sub-agents and the leads.

### Rosters per level

- The main agent sees every agent; a member's line names its lead ("team of <lead>"), and a lead's line says how many members it has and how many of them run.
- A lead sees its members, marked "your team", and the agents at its level (the other leads and the main agent's own sub-agents), not the members of other teams.
- A member sees its team and its lead, marked "your lead"; its roster names the lead and says that message_lead reaches it.
- A sub-agent of the main agent sees the leads and the main agent's other sub-agents, no members.
- list_agents and get_agent_status follow the same rule: an agent can read the agents its roster shows.
- Overlap notices stay chat-wide. When a member and an agent outside its team touch the same file, both get the notice with the route through the leads, and each side's parent (the lead for a member, the main agent for a lead or its own sub-agent) gets one digest line per pair and path.

### Reports and the lead's wait

- A member's updates and its report notification go to its lead, not to the main agent, and arrive at the start of the lead's next round. The lead reads a member's report with get_agent_status, which returns the report text in pages.
- A lead's run stays open while any member of its team runs. When its model ends a response while members still run, it writes one short sentence about what it waits for, and the app waits, with no time limit, for the next report or update of its team, a message from the main agent or a peer, or the end of the last running member, and then continues the run. The waiting sentence is never kept as the report.
- The lead finishes when it ends a response while no member runs and nothing waits for it. Its last message is its report to the main agent and arrives exactly like a sub-agent report. The lead writes the team summary; the app appends "Team of <lead>: <n> member(s)" with one line per member: id, profile, status and duration with the path of its report file, "still running" or "never started".
- get_agent_status on a lead also lists its team with each member's status, for the main agent with the report files of finished members.
- A lead's own updates (message_main_agent) reach the main agent under the normal update rules.

### Stopping, failures, limits and restarts

- cancel_agent on a lead, the stop button of a team in the Background Tasks panel and "Stop team" ("Team stoppen") stop the lead and every running member of its team; no report comes from these runs. A member the lead was still starting with deploy_agent or continue_agent at that moment does not start. Cancelling a member stops only that member. When the user or the main agent stops a member, its lead gets a notification for it with status cancelled, so a waiting lead goes on; when the lead stops a member itself, there is none.
- A lead that ends early while members still run (a model error, an interrupted stream, a content filter) does not stop them. They keep running, their reports and updates are kept for the lead's next run, the lead's report lists them as still running, and the main agent gets one short line for each member that finishes while its lead is not running. continue_agent on the lead delivers the kept reports, and cancel_agent on the lead stops the members that still run.
- Every running member counts toward the chat's limit of running agents (see Limits under Tools of the main agent).
- continue_agent on a finished lead continues it with its own context and its team: its members still belong to it, its first roster lists them with their status, and it can continue them.
- After an app restart, running leads and members are interrupted like every running agent. The main agent gets one notice per interrupted lead, not one per member, naming the members that were interrupted with it. The notice arrives with the main agent's next turn in that chat and never starts a turn by itself; until that turn takes it, it survives further restarts.
- When a lead's context is compacted, the compaction facts hold its team: one line per member with status, task, written files and open questions, the agents at its level and the questions still open to the lead.

### Permissions and review

- Every member works under the chat's permission mode like every agent; its approval card shows the lead in front of its name, for example "Test matrix › Node 22 run".
- The automatic review of a member's action gets the delegation chain as the delegated task: first the task the main agent gave the lead with the main agent's instructions to it, then the task the lead gave the member with the lead's instructions, next to the user's messages. The line about the reviewed agent names its lead. Every link can narrow the one before it and none widens it, so an action that fits the lead's task for the member but not the main agent's task for the lead is outside the delegated work.

## Agents in one chat

Every agent knows the agents around it through a roster: one line per agent. Which agents a roster shows depends on the agent's level (see Rosters per level under Leads and teams); in a chat without leads every agent sees every agent of the chat. Running agents show their short id (`Name#xxxxxxxx`), topic, scope, profile, model, start time ("running since 13:05 (12 min)"), one-line task, the files they wrote in their current run and the questions they have open. Finished agents show their status, end time and how long ago that was ("completed at 12:40 (37 min ago)"). Any agent with messages kept for its next run shows them, with "continue_agent delivers them". The first line names the main agent, which sub-agents reach with message_main_agent; for a member of a lead's team it names its lead, which it reaches with message_lead.

- A sub-agent gets the full roster at the start of each run. Later, at each of its round boundaries, it gets a short notice when an agent starts, runs again or ends. Files a peer writes do not produce a notice on their own.
- `list_agents` shows the current roster at any time, to the main agent and to sub-agents, with the same agents the roster shows.
- Agents with the same topic work as a group: they split files, share findings and ask each other directly. The roster marks them with "same topic as you". An agent with a different topic only writes to them when an overlap notice names them or when it needs something they own.
- Overlap notices: the app introduces two running agents to each other when their scopes overlap, or when one wrote a file that the other has in its scope, also wrote, or read. Both get the notice once per pair and path. Reading the same file alone does not introduce agents, and search results do not count. Files written through run_command (formatters, generators) are not seen. Overlap notices cover the whole chat, also across teams; the notice then names the route through the leads.

`get_agent_status` shows one agent in detail: topic, scope, the task of its latest run, files read and written in that run, every peer message it sent and received with the full text, its open questions and the questions others asked it, the messages kept for its next run, recent activity while it runs, and the report once it finished. A sent message that is now kept for the recipient's next run says so instead of "delivered to the recipient's inbox". The main agent gets the path of the report file. A sub-agent gets the report text itself, because sub-agents may not reach the app's storage folder; a long report comes in pages, and each page names the `report_from` value for the rest.

After a compaction the roster is written fresh into the compaction facts, together with open questions, for the main agent and for sub-agents. After an app restart the roster is complete again; runs that were running are interrupted.

## Messages between agents

Sub-agents have `message_peer`. One message goes to one running agent at the sender's own level (see Leads and teams; in a chat without leads that is every agent of the chat). Arguments:

- `to`: the recipient, `Name#xxxxxxxx`, `xxxxxxxx` or the full id.
- `type`: `info` (a finding or warning), `question` (the sender needs something) or `answer` (a reply to a question).
- `about`: required, the shared subject: a file, symbol, path, decision or the question itself.
- `summary`: the sender's own one-line summary in 5 to 10 words. It is the line the user and the main agent see.
- `text`: the full message. Agents are asked to point to paths, lines and report sections instead of pasting content.
- `in_reply_to`: required for `answer`, the message id (`msg_...`) of the question.

Delivery:

- A message arrives at the recipient's next round boundary. A running tool is never interrupted, and a finished agent is never woken. An agent that wants to end while a message waits in its inbox gets one more round for it. The report it had already written is kept: its last message after that round is added below the report, so a short reply to a late message never replaces it.
- `info` and `question` only reach a running agent; to a finished agent they fail with its status and the hint that get_agent_status gives its report.
- The app does not deliver a message that repeats an earlier one from the same sender to the same recipient in the same run: same type, subject, question it answers and text. The sender is told it already arrived. A message that came back unread is not a repeat and can be sent again, and neither is a question that closed without an answer because the asked agent ended.
- The recipient sees the message as information, not as an instruction: it cannot change its task, grant permissions or approve anything. Instructions come only from the main agent (to its sub-agents and leads), from a lead (to its members) and from the user.
- The note also says how long ago the message was sent ("sent you this 6 min 12 s ago"), because it waits in the inbox until the recipient's next round boundary, and tells the recipient to check it against what it has done and found since, use what still applies and not redo or undo work only because of an outdated message. A kept message without a stored send time shows no age.
- When a run ends before it read an info or a question, the sender is told once ("ended before it read your message"), or the main agent gets a short line when the sender has finished too. An unread answer is not sent back: it is kept for the recipient's next run like any answer to a finished agent. Unread instructions from the main agent come back to it as a short line. When the app is closed, the notices to running senders are written into their transcripts first, and unread instructions from the main agent are kept with the agent like answers, because a short line would not survive the restart: list_agents and get_agent_status show them, and continue_agent delivers them at the start of the next run, before its task.

Questions never block. No agent ever waits for another:

- The asking agent keeps working; the answer arrives at its next round boundary.
- An answer to an agent that has already finished is kept with that agent (it survives an app restart). The main agent gets a short line and decides whether the answer is worth another run; list_agents and get_agent_status show kept answers, also after a restart, and continue_agent delivers them at the start of the new run.
- When the asked agent ends without answering, the asker is told, or the main agent gets a short line when the asker has finished too.
- When an agent ends with a question still open, its report ends with a section "Open questions of Name#xxxxxxxx" and one line per question, for example "Open question to Tokenizer#3f2a91c0 about src/parser/tokens.ts since 13:07 (msg_...), still without an answer."

Noise is handled by structure, not by limits: topics, overlap notices, the required `about` field and the rule to send results and questions, not activity.

## What the main agent sees

- A short line (digest) per delivered message between its own sub-agents and leads (lines about messages between the members of a team go to their lead instead), per kept answer and per question whose asked agent ended without an answer while the asker had already finished. A digest looks like `Parser#1a2b3c4d → Tokenizer#3f2a91c0: question, about src/parser/tokens.ts: 'Who changes TokenKind?'`. Digests are information, not tasks: they arrive with the main agent's next round and never start a turn by themselves.
- The full text of any message, word for word, through get_agent_status.

## What you see

- In the Background Tasks panel (More menu), the recipient's transcript shows each message as a row "Received a message from another agent" ("Nachricht von einem anderen Agenten erhalten"); a click opens its type in gray ("Question", "Answer", "Info") and the full text below it. The sender's transcript shows the message_peer call as "Messaged another agent" ("Einen anderen Agenten benachrichtigt"), without the recipient's name; only a message that was not delivered adds its outcome ("Not running", "Already sent"); older chats can still show "Blocked by review" or "Declined". Message rows with text (message_peer, message_main_agent, message_lead, "Received a message from a subagent" in the main chat and in a lead's transcript, "Received a message from a lead agent" ("Nachricht von einem Lead-Agenten erhalten") in the main chat when a lead sent it, "Received a message from another agent" and "Received a message from the parent agent" in a transcript) open with a click to the message text, set like a thought: a thin line under the icon and the text beside it, with the type of a message between agents in gray above it; they never open by themselves. When the other agent ended before it read a message or answered a question, the sender's transcript shows "Message not read, <name> had finished" ("Nachricht nicht gelesen, <Name> war schon fertig") or "Question not answered, <name> had finished" ("Frage nicht beantwortet, <Name> war schon fertig"); these rows do not open. "Report from <name>" rows do not open, and the main agent's message_agent rows read "Messaged a subagent" ("Einen Subagenten benachrichtigt") with no status of the receiving agent; the report itself is a file the main agent reads. A successful outgoing message_agent row normally has no details. A failed call opens to its error, for example "Iris is not running and did not get the message" ("Iris läuft nicht und hat die Nachricht nicht bekommen") when message_agent targets an agent that has ended.
- An instruction from the main agent (message_agent, or one kept for the next run) shows in the sub-agent's transcript as a row "Received a message from the parent agent" ("Nachricht vom übergeordneten Agenten erhalten") that opens on click to show the instruction. Inside a stretch of work it joins that tool group as one of its rows instead of splitting it, like agent rows do in the main chat. The row shows the agent message icon (two overlapping round speech bubbles), like every message between agents.
- The roster notices a sub-agent gets (the agent list at the start of a run, later changes and overlap introductions) are for the model only and are not shown in its transcript.
- The Background Tasks panel lists one entry per lead and one "Main agent" ("Hauptagent") entry for the main agent's own sub-agents (see interface.md). Opening an entry shows its agents, each with its topic next to its profile (with "without run_command, run_bash" ("ohne run_command, run_bash") when tools were removed), model and effort, all separated by " · ", and "1 open question" ("1 offene Frage") on a running run that waits for an answer. This is information, not a waiting state.
- A lead's transcript shows the reports and messages of its members the way the main chat shows those of sub-agents: "Report from <name>" rows and "Received a message from a subagent" rows.
- Messages between agents do not appear in the main chat. Older chats can still show a row "Agent messages need attention: <name>" ("Agenten-Nachrichten brauchen Aufmerksamkeit: <name>") marked "Blocked" ("Blockiert").

## Agent texts are not reviewed

deploy_agent, deploy_agents, continue_agent and run_workflow start at once in every permission mode, without a review or a card, also when a lead deploys or continues its members, and message_agent, message_peer, message_main_agent and message_lead arrive at once. Reports going up to the main agent are not reviewed either. Each action an agent then runs (commands, file writes, MCP calls) passes the permission mode and the automatic review like the main agent's own actions.

## Messages from an agent to the main agent

A running sub-agent or lead of the main agent has `message_main_agent`; a member of a lead's team has `message_lead` instead, which goes to its lead the same way (see Leads and teams). It sends a self-contained message with findings: where something lives, what causes a behavior, what it ruled out, a wrong assumption in its task, or a blocker. A found cause goes out before the agent starts fixing it. Which files it edited, which commands it ran or that it is done stays in its report unless it changes the main agent's next step. There is no limit on the number or length of these messages. The agent gets no answer and keeps working.

The app never reminds an agent to send a message, however long it works without one.

## Reports

When a run ends, its final text is saved as a report file:

`%APPDATA%\VantheaX\v2\agents\<agent id>\<run id>.report.md`

The main agent receives a notification with the agent id, run id, status, duration and the report file path; for a member of a lead's team the lead receives it instead. The report body is not put into the context automatically; the main agent reads it with run_command (for example Get-Content or rg). A failed or interrupted run's report starts with the reason the run ended early and the last output.

## How updates and reports reach the main agent

- While the main turn is running: updates and reports are added at the start of its next model round. The report of a completed run replaces pending updates of the same run. When a run fails, or a lead's member is stopped by the user or the main agent, no report holds what the agent had sent, so its pending updates are delivered next to the notice.
- After the main turn has ended: an update or a finished report starts a new turn in the chat by itself, using the chat's own model, effort and Pro setting and the permission mode from the settings; when it continues a scheduled run, it uses the task's permission mode. After a turn in plan mode it runs in plan mode too, until the plan is accepted or the user sends a message without Plan mode. The same goes for a finished background task and a workflow result. These turns are marked in the chat as coming from an agent, not from the user. While you have a message waiting in the queue, reports, updates and finished background tasks wait: your message is sent first, and they follow when its turn ends.

## Agents of a workflow

A workflow (run_workflow, see the workflows document) starts its agents through the same agent system. Each one is an ordinary agent record with a transcript and a report file, under the permission mode of the run_workflow call, with its own approval cards and the automatic review of its tool calls. The differences:

- Its name is the label the script gave it, or "<workflow name> #<n>", and its topic is the workflow's name.
- Its task is the prompt the script wrote. It is told that its final message is the return value of agent() in the script, not a message to a person.
- It has no message_main_agent and no message_peer, gets no roster or overlap notes, and its report does not reach the main agent: the script receives it, and the main agent gets the workflow's result instead.
- Any number of workflow agents can run at once; they do not count against the limit of deploy_agent and deploy_agents.

In the Background Tasks panel they are not listed as separate agents: they sit inside their workflow's entry, grouped by phase. A click on one opens its transcript in the panel, and its skip button ends that one agent, whose agent() call then returns null. Hovering an agent row shows a card with the agent's label on top, a line under it, and below its model id (for example openai/gpt-6.2-sol), its effort ("Effort" / "Aufwand") and, for an agent in its own worktree, the worktree branch.

## Stop

Pressing Stop ends the main turn. It does not stop running sub-agents or leads; stop those in the Background Tasks panel (the stop button of a team entry, "Stop team" ("Team stoppen") or "Stop all agents" ("Alle Agents stoppen") in an opened entry, the stop button on an agent row there, or open a run, then "Stop" ("Stoppen")) or with cancel_agent.

Workflows are the exception: pressing Stop also stops the chat's running workflows with all their agents. Sub-agents started with deploy_agent, deploy_agents or continue_agent keep running.

After the user pressed Stop, updates from still running agents no longer start a new turn; they are held and delivered with the next turn. Finished reports still start a new turn. The hold ends as soon as any new turn starts.

## Major and waiting

With Major off the main turn ends when the model ends its response; reports that arrive later start a new turn as described above.

With Major on the turn stays open: when the model ends a response while a sub-agent, lead, team member or workflow of the chat is still running, the app waits for an agent update, a report or a user message and continues the same turn when one arrives. There is no time limit on this wait. If a lead fails, its running members still count and their reports stay with the lead. The turn ends when no agent or workflow of the chat is running any more and nothing is left to answer, or when the user stops it. Outside plan mode Major also tells the main agent to delegate proactively: whenever agents or a workflow could save time or improve quality, it starts them without waiting for the user to ask, and the usual limits on when to delegate do not apply.

The main agent should never use sleep commands or poll get_agent_status to wait for agents. When it only waits, it ends its response with one short sentence saying what it waits for, for example "Waiting for Iris's review.".
