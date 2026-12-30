---
name: model-guide
description: How to choose a model and effort in VantheaX, above all for deploy_agent, deploy_agents and continue_agent. Covers cost rules for sub-agents, public benchmarks of the catalog models (Artificial Analysis Intelligence Index with score and cost per effort, FrontierCode, Terminal-Bench, Vibe Code Bench, SWE-bench Multimodal, AutomationBench, HLE-Diamond), the default effort of each provider, what "Flex" in a model name means, when a sub-agent may run on Fast, and which model fits which kind of task. Load it before you pick a model or effort for a sub-agent, and when the user asks which model is strongest, cheapest or best for something. Current prices per 1M tokens come from list_models; with the ChatGPT plan it marks the OpenAI models the plan serves as included in the plan, without a price.
---

# Model guide

Prices and ids: call `list_models`. It returns the exact model ids that `deploy_agent` and `deploy_agents` take and the current OpenRouter price per 1M input and output tokens of the route each model uses. Prices change, so this skill names none; its benchmark numbers are a snapshot from 2026-12-26 (Kimi K3.2 Flash from 2026-12-27) and only show how models compare.

A sub-agent on another model or effort than yours has to be deployed with `fork_turns` `none`: by default a new agent starts on a copy of your conversation, and that copy only runs on your model and effort. Without the copy it knows nothing of the chat, so write its prompt as a complete standalone task.

When GPT models is set to ChatGPT plan (Settings > General), list_models still lists every model: the OpenAI models the signed-in ChatGPT plan offers are marked as included in the plan without a price, because they count against the plan's usage, and every other model runs through OpenRouter at its listed price. When Claude models is set to Claude plan, list_models marks the Claude models (Claude Haiku 5.5, Claude Sonnet 5.6, Claude Sonnet 5.5, Claude Opus 5.6, Claude Opus 5.5, Claude Fable 5.2, Claude Opus 5, Claude Opus 4.7 and Claude Opus 4.6) as included in the Claude plan, with no per-token price, because they run in Claude Code on the user's Claude subscription; both plans can be on at the same time, and the header of list_models names the plans that are on. A sub-agent on a Claude-plan model counts against the subscription's usage limits instead of costing dollars. A model that runs on a plan has no Flex route, so list_models lists no `:floor` id for it, and a `:floor` id of it named in deploy_agent runs on the plan like the model itself. Sub-agents can be deployed on any of them. The recommendations below still say how the models compare.

## Cost comes first

- Not every agent needs the strongest model or the highest effort. Match the model to the job: a read-only search, a summary, a mechanical edit or a simple check does not need a frontier model at max effort.
- Price always counts. A sub-agent without `model` and `effort` runs on your own model and effort. If you run on an expensive model, every agent you deploy without those arguments costs as much as you do. Set `model` and `effort` on purpose for each agent.
- Several expensive agents get expensive fast. In the table by effort below, one task costs 32.67 USD on Claude Fable 5.2 at max and 0.47 USD on GPT 6.2 Sol at medium. Five agents on an expensive model at max effort multiply that. Run expensive models in parallel only when the user asked for it explicitly or the task really needs that strength; otherwise use one strong agent where it matters and cheaper models for the rest.
- Effort costs output tokens. Higher effort means more reasoning tokens on every round. The last step is the most expensive one: Claude Opus 5.6 goes from 62.1 to 65.2 points between xhigh and max, and its cost per task more than triples. Use max only for hard reasoning; medium or high is enough for ordinary work.
- A cheaper model that has to retry or gets corrected twice is not cheaper. For work where a mistake is costly, pay for the stronger model once.

## Benchmarks

Public numbers, read on 2026-12-26, for Kimi K3.2 Flash on 2026-12-27. All in percent except the AA Index (0 to 100). A dash means the source has no result for that model. Each column comes from one source with one harness, so compare within a column, not across columns.

| Model | AA Index | FrontierCode 2.0 | Terminal-Bench 4.1 | Vibe Code Bench | SWE-bench Multimodal | AutomationBench 1.5 | HLE-Diamond |
|---|---|---|---|---|---|---|---|
| Claude Opus 5.6 | 65.2 | 50.9 | 67.2 | 80.5 | 61.7 | 63 | 75.9 |
| Claude Fable 5.2 | 61.9 | 48.8 | 66.2 | 83.5 | 62.3 | 45 | 80.2 |
| GPT 6.3 Astra | 61.5 | 48.4 | 71.7 | 85.2 | 43.1 | 45 | 73.9 |
| Gemini 4 Neon | 59.4 | 44.4 | 63.6 | 80.2 | - | 71 | 71.3 |
| Claude Sonnet 5.6 | 59.3 | 48.9 | 62.6 | 83.3 | 50.0 | 50 | 65.7 |
| Gemini 4 Carbon | 55.3 | 40.6 | 64.1 | 75.8 | - | 45 | 69.1 |
| Gemini Helium | 55.3 | 40.2 | 47.0 | 74.9 | - | 52 | 64.7 |
| Claude Opus 5.5 | 55.1 | - | 62.1 | 78.5 | 70.2 | 27 | - |
| GPT 6.2 Sol | 53.8 | 44.4 | 58.1 | 79.5 | - | - | 64.0 |
| Claude Sonnet 5.5 | 52.2 | - | 63.6 | 80.9 | 58.3 | 35 | - |
| GPT 6.1 Terra | 47.1 | 42.1 | 51.0 | 75.5 | - | 24 | 47.3 |
| Kimi K3.2 Flash | 43.7 | 30.3 | - | - | - | - | 39.3 |
| MiniMax M4 | 43.4 | 32.9 | 45.0 | 76.4 | 58.5 | - | 43.7 |
| Kimi K3.1 Pro | 43.2 | 25.5 | 64.1 | 71.5 | - | 45 | 37.3 |
| DeepSeek V4.1 Flash | 39.6 | 28.4 | 45.0 | 72.9 | - | 14 | 33.1 |
| Qwen 4 Max | 39.4 | 26.5 | 49.5 | 74.0 | - | - | 44.9 |
| GLM 5.4 | 37.2 | 28.2 | 39.9 | 64.1 | - | - | 36.9 |
| Claude Haiku 5.5 | 34.2 | 34.9 | 35.9 | 76.6 | 44.0 | 6 | 29.6 |
| MiMo V2.6 Pro | 27.5 | 24.0 | - | 64.8 | 41.2 | - | 15.2 |
| GPT 6 Luna | 24.4 | 25.2 | - | 65.3 | 37.5 | 5 | 22.2 |
| GPT 6.1 Sol | - | - | 55.6 | 75.1 | 43.5 | 16 | - |
| GPT 6 Astra | - | - | - | 77.5 | 43.3 | 19 | - |
| Claude Opus 5 | - | - | - | 70.4 | - | 14 | - |
| Claude Opus 4.7 | - | - | - | - | - | 6 | - |
| Claude Opus 4.6 | - | - | - | - | - | - | - |

What the columns measure:

- AA Index: the Artificial Analysis Intelligence Index, one score over many evaluations (reasoning, knowledge, coding, agentic work), at each model's highest effort. artificialanalysis.ai
- FrontierCode 2.0: hard software engineering tasks, run by Artificial Analysis.
- Terminal-Bench 4.1: long real tasks in a terminal, run by Vals AI with a minimal agent that has only a shell. Closest to what a worker does with run_command. vals.ai
- Vibe Code Bench 1.1.1: building web applications from scratch, run by Vals AI.
- SWE-bench Multimodal: fixing real GitHub issues in visual JavaScript projects, run by Vals AI.
- AutomationBench 1.5: business tasks across many apps. A task counts only when all five attempts succeed, so it shows how reliably a model chains tool calls. Run by Zapier. zapier.com/benchmarks
- HLE-Diamond: very hard expert questions, run by Artificial Analysis. Knowledge and reasoning, not coding.

The official Terminal-Bench 4.0 board (tbench.ai) uses each vendor's own agent, so its numbers do not compare with the column above. It has models that column lacks: GPT 6 Astra 58.2, Claude Opus 5 53.9, MiMo V2.6 Pro 27.0, GPT 6 Luna 16.4. Claude Opus 4.6 has no current result on any of these boards. Kimi K3.2 Flash came out in the last days before this snapshot, so Vals AI and Zapier have no result for it yet; in the Terminal-Bench 4.1 run of Artificial Analysis it scores 58.6, the same as MiniMax M4, ahead of DeepSeek V4.1 Flash (55.6) and behind Kimi K3.1 Pro (69.2).

## Score and cost by effort

AA Index and the average cost in USD of one task of that index, at list prices, for each effort Artificial Analysis measured. This is the best basis for picking an effort: it shows what a higher one buys.

| Model | low | medium | high | xhigh | max |
|---|---|---|---|---|---|
| Claude Opus 5.6 | 58.7 / 1.44 | 58.9 / 1.62 | 61.2 / 2.20 | 62.1 / 3.48 | 65.2 / 11.54 |
| Claude Fable 5.2 | 50.6 / 3.74 | 53.6 / 4.57 | 58.1 / 11.00 | 59.0 / 18.22 | 61.9 / 32.67 |
| GPT 6.3 Astra | 38.6 / 0.41 | 53.7 / 1.20 | 57.6 / 2.39 | 58.9 / 3.38 | 61.5 / 8.71 |
| Gemini 4 Neon | 38.8 / 1.02 | 50.5 / 2.18 | 56.8 / 4.36 | 59.4 / 7.54 | - |
| Claude Sonnet 5.6 | 45.9 / 0.56 | 49.1 / 0.74 | 54.2 / 1.42 | 57.4 / 2.84 | 59.3 / 7.96 |
| Gemini 4 Carbon | 50.3 / 8.05 | 53.5 / 7.45 | 55.3 / 8.75 | - | - |
| Gemini Helium | 25.1 / 0.21 | 39.9 / 0.91 | 50.1 / 2.25 | 55.3 / 3.80 | - |
| GPT 6.2 Sol | 35.9 / 0.22 | 47.9 / 0.47 | 51.1 / 0.65 | 51.8 / 0.73 | 53.8 / 1.14 |
| GPT 6.1 Terra | 25.0 / 0.08 | 33.7 / 0.20 | 37.9 / 0.31 | 41.1 / 0.46 | 47.1 / 1.08 |
| Kimi K3.2 Flash | - | - | - | - | 43.7 / 1.64 |
| MiniMax M4 | 37.8 / 1.19 | - | - | - | 43.4 / 1.80 |
| Kimi K3.1 Pro | - | - | - | - | 43.2 / 4.55 |
| DeepSeek V4.1 Flash | - | - | 37.4 / 1.14 | - | 39.6 / 1.17 |
| Qwen 4 Max (one setting) | - | - | 39.4 / 3.65 | - | - |
| GLM 5.4 | 26.5 / 3.43 | - | - | - | 37.2 / 6.57 |
| Claude Haiku 5.5 | 17.2 / 0.18 | 22.1 / 0.46 | 26.3 / 0.84 | 31.2 / 1.33 | 34.2 / 2.28 |
| MiMo V2.6 Pro (one setting) | - | - | 27.5 / 0.32 | - | - |
| GPT 6 Luna | 8.9 / 0.00 | 16.3 / 0.05 | 18.8 / 0.11 | 20.6 / 0.16 | 24.4 / 0.27 |

## Provider default effort

The effort each provider uses when a request names none, from the providers' own documentation, read on 2026-12-30. It is not what a sub-agent gets when you leave `effort` out: that is your own effort. The model picker has its own preselected effort, which differs for some models.

| Default | Models |
|---|---|
| medium | Claude Opus 5.6, Claude Opus 5.5, Claude Sonnet 5.6, Claude Haiku 5.5, GPT 6.3 Astra, GPT 6.1 Sol, GPT 6.1 Terra, GPT 6 Luna, Gemini 4 Carbon |
| high | Claude Fable 5.2, Claude Sonnet 5.5, Claude Opus 5, Claude Opus 4.7, Claude Opus 4.6, Gemini 4 Neon, Gemini Helium, DeepSeek V4.1 Flash, Qwen 4 Max |
| max | MiniMax M4, Kimi K3.1 Pro, Kimi K3.2 Flash, GLM 5.4 |
| not stated | GPT 6.2 Sol and GPT 6 Astra (OpenRouter lists medium for both), MiMo V2.6 Pro (Xiaomi says low, medium and high behave the same for now) |

Start with the provider default and set it explicitly. Go higher only when the task needs it or a run at the default was not good enough, and lower for simple work. Where the default is max, the table above shows what a lower effort saves.

## What "Flex" means

A model whose label ends in "Flex" is the same model as the one without "Flex", sent first to the provider's Flex tier. In the chat the user turns it on with the "/" command Flex; for deploy_agent its id is the model id with `:floor` appended, as list_models lists it (for example `openai/gpt-6.1-sol:floor`), and an agent deployed that way stays on Flex in every continue_agent run:

- GPT 6.1 Sol Flex, GPT 6.1 Terra Flex and GPT 6 Astra Flex use OpenAI's Flex processing. Gemini 4 Carbon Flex, Gemini 4 Neon Flex and Gemini Helium Flex use the Flex tier of Google AI Studio (the Gemini API).
- Price: half the standard price per token.
- Speed: slower. Requests run on spare capacity and can wait in a queue; Google states a latency target of 1 to 15 minutes per request on its Flex tier, OpenAI gives no number.
- Availability: when the Flex tier has no capacity, the provider refuses the request (OpenAI: 429 Resource Unavailable, Google: 503). VantheaX lists the standard route of the same provider second, so OpenRouter then sends the request there and it costs the standard price.
- Rate limit: OpenAI limits tokens per minute per organization and per model, and the limit depends on that organization's usage tier: for GPT Astra, Sol and Terra 1,000,000 on the Build tier, 4,000,000 on Launch and 40,000,000 on Grow; for GPT Luna 2,000,000, 10,000,000 and 180,000,000 (OpenAI rate limit guide). It is not a property of Flex. Requests through OpenRouter run in the OpenAI organization OpenRouter uses for that endpoint, so the limit is whatever that organization has. On 2026-11-12 the organization behind OpenRouter's Flex endpoint answered GPT 6.1 Sol with "Rate limit reached for gpt-6.1-sol ... on tokens per min (TPM): Limit 1000000", the Build value. The standard route was not measured. Cached input tokens count in full, and every round of an agent sends its whole context again, so a round with 40,000 tokens of context uses 4% of that minute. Four agents of the same model with large contexts reach the limit within seconds; from then on almost every round fails with a rate limit and waits for the retry, so each tool result costs a pause. The standard route listed second did not prevent this: the owner saw the pauses after every result with four Flex agents. The limit counts per model, so agents on different models do not share it.

Use Flex for sub-agents and background work where minutes of waiting do not matter: reviews, explorations, long implementations. Run at most one or two agents of the same GPT model with large contexts at the same time, on Flex above all; for more agents in parallel, spread them over different models. Use the entry without "Flex" when the user waits for a quick answer in the chat.

## Fast for sub-agents

`fast: true` on deploy_agent, or on one entry of deploy_agents, runs an OpenAI model on OpenAI's Fast processing: quicker answers at about twice the price per token. list_models marks the models that offer it with "Fast available". Ask the user before you use it: name the agent and say that it costs more. Set it only after a clear yes in the chat, or when the user asked for Fast agents on their own. Never decide it yourself, not to save time and not because the chat runs on Fast. It makes sense for one agent that everything else waits for, not for a group of parallel agents.

## Which model for which job

Based on the tables above. On a plan the cost column does not apply, but a model that costs more there also uses up more of the plan.

- Hardest work (architecture, a tricky bug, long multi-step changes, a final review): Claude Opus 5.6. It leads the AA Index, and at medium or high it costs far less than at max for a few points less. GPT 6.3 Astra is close behind and leads Terminal-Bench and Vibe Code Bench. Claude Fable 5.2 is as strong and leads HLE-Diamond, but costs about three times as much as Claude Opus 5.6 at max.
- Strong work at low cost: GPT 6.2 Sol. At high it scores 51.1 for 0.65 USD per task, the best value among the strong models. Good default for demanding workers and reviews.
- Ordinary coding workers: GPT 6.2 Sol at medium, Claude Sonnet 5.6 at medium or high, or GPT 6.1 Terra at max. DeepSeek V4.1 Flash is an open model for the same kind of job, and Kimi K3.2 Flash does it too, at a similar low cost.
- Web interfaces and whole small apps: GPT 6.3 Astra, Claude Fable 5.2, Claude Sonnet 5.6, then Claude Opus 5.6 and Gemini 4 Neon.
- Long chains of tool calls (many services, MCP servers, forms): Gemini 4 Neon at xhigh, then Claude Opus 5.6, then Gemini Helium at xhigh for half the cost of Neon. They finish the same task five times in a row more often than the rest.
- Long terminal work: GPT 6.3 Astra, Claude Opus 5.6 and Claude Fable 5.2. Kimi K3.1 Pro is far better here than its AA Index suggests.
- Cheap helpers for simple jobs (read-only exploration, collecting facts, summaries, small edits): GPT 6 Luna, or GPT 6.1 Terra at medium for a clearly stronger result that is still cheap. Keep GPT 6 Luna away from long terminal work.
- Claude Haiku 5.5: fast and good at small web apps, but weak in long terminal work and tool chains. At max it costs more than GPT 6.2 Sol, which is much stronger.
- Kimi K3.2 Flash: many parallel helpers with a clear task, such as exploring code, implementing a described change, running tests or extracting data. On the AA Index it is level with Kimi K3.1 Pro at about a third of the cost per task. It writes a lot, about 300,000 output tokens per AA Index task at max, so its low price per token says less than it seems. Moonshot names three weak spots: it overthinks at max, so use low, medium or high for ordinary work; it explains too much, so state the length and form of the report; and it sometimes looks at files outside its task, so name the exact files and folders. Moonshot itself keeps Kimi K3.1 Pro for complex planning and code review.
- MiniMax M4, Kimi K3.1 Pro, Qwen 4 Max and GLM 5.4: open or cheaper models in the middle of the table. MiniMax M4 is the best of these four on the AA Index and in SWE-bench Multimodal. Take one of them when the user asks for it or when many agents should not run on the same provider.
- Gemini Helium: quick and strong for its price from high effort on, weak at low. Gemini 4 Carbon scores the same on the AA Index, but costs about 8 USD per task at every effort.
- MiMo V2.6 Pro: cheap, near the end of the table. Fine for simple work with a clear result.
- Older versions: Claude Opus 5.5, Claude Sonnet 5.5, GPT 6.1 Sol, GPT 6 Astra, Claude Opus 5, 4.7 and 4.6. Each has a newer or cheaper model above. Use them when the user asks for one; GPT 6.1 Sol on Flex stays a cheap choice for long background work.

Every model in the catalog reads images and has a window of about 1M tokens, so neither rules a model out. Only the models list_models marks with "listens to audio" can hear a recording.
