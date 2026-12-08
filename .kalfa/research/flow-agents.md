---
summary: What today's agent orchestration frameworks (LangGraph, OpenAI Agents SDK, Claude Agent SDK, CrewAI Flows, AutoGen and AG2, DSPy, Mastra, Inngest AgentKit, Microsoft Agent Framework) teach the flow language about typed messages, approval by a person, budgets, retries, replay, resume and how a graph is written, what they reinvented badly, and what to copy and refuse.
---

# What today's agent frameworks teach the flow language

Read on 2026-12-08, from docs and source at each repository's `main` branch. Every link below is a file I read. Every
spelling of ours in this file is a placeholder. Earlier files are named by file name.

## Answer first

**The field tells us to refuse more than it tells us to copy.** All nine systems solve one problem: a step is a
language model, so its answer is free text, it costs money, it may never end, and it cannot be replayed. They solve
it inside one host language (Python or TypeScript), with the graph written as decorators or builder calls. None of
them has a typed line between independent authors, and none publishes a step's interface as data another vendor can
check. That gap is ours.

What to copy (6 small things):

1. Keep the graph as data, and pin a run to a hash of it, so a resume under a changed graph is refused.
2. Make every cap a named answer a route can take, at three levels: a route, a step's own turns, a run's dollars.
3. Model a person as a step with a typed question and a closed set of answers. A bad answer is refused and not saved.
4. Replay a run by folding the flow's own function over the recorded answers. Never call a step again.
5. Validate the graph before it runs, with one code per mistake, including unreachable steps.
6. Cut context at the route: only mapped fields cross.

What to refuse (6 things): a model that picks the route, shared state with merge reducers, a cap that is an exception
or silent, one global step counter as the only cap, a join with no round key, and resume matched by position.

**Cost.** About 800 to 1,000 lines in 5 to 7 files, about 25 to 35 agent hours, on top of what earlier files already
propose (a rough guess, nobody has built it). **How sure:** 75% that the copy list is right and the refuse list is
right; 55% on the dollar budget spelling, since no system has made money a typed part of a route.

## Ranked lessons

Ranked by how much each changes our design. Tags: steal, avoid, open.

### 1. steal: the graph is data, written once for the whole flow, and pinned by hash

Three systems moved from graph-as-code to graph-as-data on their own. AG2 replaced per-agent `handoffs` with a
channel-level `TransitionGraph` that "is JSON-serialisable and survives `Hub.hydrate()`", and says the move made
handoffs "easier to reason about" ([migration page](https://github.com/ag2ai/ag2/blob/main/website/docs/user-guide/network/migration_from_group_chat.mdx)).
CrewAI has a `FlowDefinition`, "the serializable, declarative Flow contract", independent of "the Python authoring
layer" and of the engine, with a JSON Schema fallback for state
([flow_definition.py](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/flow/flow_definition.py)).
Mastra writes a `serializedStepGraph` into every snapshot
([snapshots](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/snapshots.mdx)).
Microsoft Agent Framework (MAF) stores a `graph_signature_hash` in each checkpoint "to validate checkpoint
compatibility during restore"
([_checkpoint.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_checkpoint.py)).
This agrees with the settled "flow data, a statechart as plain data". The new part is the hash: resume is checked
against the graph the run started on.

### 2. avoid: a model chooses the route

OpenAI's handoffs are tools the model calls: "Handoffs are represented as tools to the LLM", named
`transfer_to_<agent_name>` ([handoffs](https://github.com/openai/openai-agents-python/blob/main/docs/handoffs.md)).
Inngest's default router is an agent that picks the next agent
([routers](https://github.com/inngest/agent-kit/blob/main/docs/src/content/docs/concepts/routers.mdx)). AutoGen
classic and AG2 classic `GroupChat` had a model pick the next speaker (AG2's own README says the new Network
"replaces the classic `GroupChat` / swarm / nested-chat patterns",
[README](https://github.com/ag2ai/ag2/blob/main/README.md)). A route picked at run time cannot be checked before
the run. Keep the model's job to producing an answer from a closed set (Anthropic's "routing" is exactly "classifies
an input and directs it", [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)),
and let the graph pick the route.

### 3. steal: a cap is a named answer, at three levels, and money is a level

Every system has a cap. Almost none lets a route take it:

| System | Default cap | What happens at the cap |
| --- | --- | --- |
| LangGraph | 10,007 super-steps per run | `GraphRecursionError` ([graph-api](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/graph-api.mdx)) |
| OpenAI Agents SDK | `DEFAULT_MAX_TURNS = 10` | `MaxTurnsExceeded`, or a controlled output through `error_handlers` ([running](https://github.com/openai/openai-agents-python/blob/main/docs/running_agents.md)) |
| Claude Agent SDK | none by default | a result with subtype `error_max_turns` or `error_max_budget_usd` ([agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop)) |
| CrewAI Flows | `max_method_calls = 100` | the flow definition field; stop ([flow_definition.py](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/flow/flow_definition.py)) |
| MAF | `max_iterations = 100` | `WorkflowConvergenceException` ([_runner.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_runner.py)) |
| Mastra | none; loops use a hand-made `iterationCount` | "throw an error to fail the step" ([control-flow](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/control-flow.mdx)) |
| Inngest AgentKit | `maxIter` 0 means no limit | the loop ends and `run()` returns the network, no signal ([network.ts](https://github.com/inngest/agent-kit/blob/main/packages/agent-kit/src/network.ts)) |
| DSPy `Refine` | `N` is required, plus `threshold` and `fail_count` | returns the best of N, or raises after `fail_count` failures ([refine.py](https://github.com/stanfordnlp/dspy/blob/main/dspy/predict/refine.py)) |

Two are close to right. The Claude SDK ends in a closed set of result subtypes you can branch on
(`success`, `error_max_turns`, `error_max_budget_usd`, `error_during_execution`,
`error_max_structured_output_retries`). OpenAI lets a handler turn the cap into a normal final output. DSPy `Refine`
is the fix round we want in one signature: a required count, a bar, and a verdict function.

What none of them has: a cap per route. All count steps globally, so a runaway fix loop and a healthy long run look
the same until the number runs out. And only the Claude SDK counts money: "Each subagent makes its own API requests,
which count toward the query's `total_cost_usd`", at the cap "Refuses to spawn more subagents" and stops background
ones ([subagents](https://platform.claude.com/docs/en/agent-sdk/subagents)). It also says the cap is checked after a
response arrives, so spend "can therefore pass the cap by up to the cost of that one response, plus anything that
subagents still running at that moment spend". A money cap is "at least", not "at most". Say so in the word.

### 4. steal: a person is a step with a typed question and closed answers; avoid resume by position

LangGraph is the most careful. `interrupt(value, response_schema=...)` surfaces a question with an `id` and a schema
for the reply; a Pydantic or dataclass schema validates the resume value, and on a bad value "Nothing is saved, so
the interrupt can be answered again" ([types.py](https://github.com/langchain-ai/langgraph/blob/main/libs/langgraph/langgraph/types.py)).
That is the right behavior. One limit, added in cross-check: a plain JSON Schema `dict` is "used as-is, resume values
are not validated"; only a Python type validates. So LangGraph checks a person's reply only inside one host language,
which is the case we cannot rely on. The wrong part: the node "restarts from the beginning" on resume, and "Matching is
**strictly index-based**", so you must not reorder or skip interrupts, and everything before the interrupt must be
idempotent ([interrupts](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/interrupts.mdx)). That is
Temporal-style replay with the determinism check missing, so a code change shows up as a wrong answer given to the
wrong question.

Others: Mastra gives a step a `resumeSchema` and a `suspend()` ([suspend and resume](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)).
MAF types the pair, request type and response type, and finds the handler by both
([_request_info_mixin.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_request_info_mixin.py)).
CrewAI's `@human_feedback(emit=[...], default_outcome=...)` asks a model to collapse free text into one of the
declared outcomes
([human_feedback.py](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/flow/human_feedback.py)).
The shared shape is ours already: a question with a closed answer set. The open part is who turns free text into a
case (see lesson 9).

### 5. steal: approval fails closed, and a saved run is not a trusted run

OpenAI: "Callable approval rules fail closed" when arguments are missing, malformed or not an object; approvals are
scoped to the call id; sticky approvals are scoped to the agent for function tools, but for shell and file-edit tools
they "match the tool type and name, not the owning agent", so a decision can leak across a handoff
([human in the loop](https://github.com/openai/openai-agents-python/blob/main/docs/human_in_the_loop.md)). It also
warns that `RunState.from_json()` "do[es] not authenticate the snapshot or the person" who sent it, so a server must
check the submitted decision against the pending items it stored itself. The Claude SDK orders hook decisions:
`deny` over `defer` over `ask` over `allow`, and a `defer` ends the turn so the call can resume later
([hooks](https://platform.claude.com/docs/en/agent-sdk/hooks)); a hook's `allow` does not skip the deny and ask
rules ([permissions](https://platform.claude.com/docs/en/agent-sdk/permissions)). Copy: unknown means no, a decision
is scoped to one call, and a resume token is checked against what the runtime stored, not what the client sent.

### 6. avoid: a join with no round key (confirmed again, four ways)

This is the multi-merge bug from flow-gates, found again in the wild.

- MAF's fan-in keeps a list per source and fires when every list is non-empty
  (`all(self._buffer[edge.source_id] ...)`), then hands the target every buffered message
  ([_edge_runner.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_edge_runner.py)).
  There is no round or subject on a message. Its own comments say that, without a reset on restore, buffered messages
  "would be delivered twice", so the buffer already caused one delivery bug.
- LangGraph: two plain edges into one node fire it once per branch, in separate super-steps. The fixes are
  `defer=True` ("waits until all other pending tasks are completed", so it joins on quiet, not on named sources) or a
  list edge ([control flow](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/graph-api-control-flow.mdx)).
- CrewAI `and_(a, b)` "fire[s] after all triggers fire", with no round and no word on a second firing
  ([flows](https://github.com/crewAIInc/crewAI/blob/main/docs/edge/en/concepts/flows.mdx)).
- Mastra `.parallel()` and `.foreach()` are one-shot sync points that wait for all and return an object or array
  ([control-flow](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/control-flow.mdx));
  they cannot be a join over a loop.

Trace that breaks the buffered fan-in (my reading of the code, not a run). Two reviewers, `r1` and `r2`, join
into `merge`. Push 1 goes out. `r1` approves push 1: buffer is `{r1: [a1]}`. The author pushes again, push 2.
`r2` answers late with push 2's approval: buffer is `{r1: [a1], r2: [b2]}`. Every list is non-empty, so `merge` fires
on an approval of push 1 and an approval of push 2. A round keyed by push never pairs them. LangGraph does one thing
right here: a last-value channel written twice in one super-step raises `INVALID_CONCURRENT_GRAPH_UPDATE`
([binop.py](https://github.com/langchain-ai/langgraph/blob/main/libs/langgraph/langgraph/channels/binop.py), [errors.py](https://github.com/langchain-ai/langgraph/blob/main/libs/langgraph/langgraph/errors.py)).
Two writers to one slot in one round is an error, not a silent winner.

### 7. steal: replay folds the flow's own function over recorded answers

LangGraph's docs say replay "re-executes nodes, it doesn't just read from cache. LLM calls, API requests, and
interrupts fire again and may return different results"
([time travel](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/use-time-travel.mdx)). Retries are
"at-least-once", and a lost acknowledgement must be treated "as unknown, not as proof the effect did not happen"
([fault tolerance](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/fault-tolerance.mdx)). That
matches "effectively once" in flow-delivery and effect-workflow. The older fields (event sourcing, workflow engines)
split the pure decision from the effect. These frameworks put routing and effects in one node, so replay cannot be
cheap or deterministic. Our runner can: the flow function is pure over (flow, memory, heard answer), and the answers
are already recorded. Replay and resume are then one fold, with no step called. See proposal P4.

### 8. steal: check edges before the run, and say what cannot be checked

MAF's validator has six named failure kinds (`EDGE_DUPLICATION`, `EXECUTOR_DUPLICATION`, `TYPE_COMPATIBILITY`,
`GRAPH_CONNECTIVITY`, `HANDLER_OUTPUT_ANNOTATION`, `OUTPUT_VALIDATION`) and each error names both ends
([_validation.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_validation.py)).
Mastra requires that "Each step's `outputSchema` must match the next step's `inputSchema`", else use "Input data
mapping" ([control-flow](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/control-flow.mdx)),
which is our field map on the route. LangGraph checks only that edges join real nodes, and says outright it does not
flag a node nothing reaches, "because a node can also be invoked at runtime with `Send`" (graph-api, link in lesson
3). Its `Command[Literal[...]]` return annotation only "tells LangGraph which edges to render". Lesson: a language
with no run-time `Send` can afford the checks they gave up. The limit: MAF compares Python types, Mastra compares
schemas from one vendor's library. Neither is a contract across authors. That is the compose test's S5 result.

### 9. steal with care: a model's output is typed by schema, with bounded retry, and the failure is named

Claude structured outputs validate against JSON Schema draft-07 and end in `error_max_structured_output_retries`
when the model cannot comply ([structured outputs](https://platform.claude.com/docs/en/agent-sdk/structured-outputs)).
DSPy makes the typed signature the program: `"question, choices: list[str] -> reasoning: str, selection: int"`, and
the adapter parses and, if `ChatAdapter` fails, "automatically retries with `JSONAdapter`"
([signatures](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/learn/programming/signatures.md),
[adapters](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/learn/programming/adapters.md)). CrewAI declares
a router's labels with `Literal[...]` or `emit=[...]` and reads them from the return type
([_router.py](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/flow/dsl/_router.py)). What to take:
a model step's answer is one of the declared cases, bounded retry inside the step, and exhaustion is a named answer.
The care: CrewAI lets a model decide which case a person's words mean. That moves a decision from a person to a model
and needs a default case and the raw text kept.

### 10. steal: a wait has a key and a timeout answer

Inngest's `step.waitForEvent` takes a `match` key (`data.ticketId`) and a `timeout` ("4h"), and returns null on
timeout ([human in the loop](https://github.com/inngest/agent-kit/blob/main/docs/src/content/docs/advanced-patterns/human-in-the-loop.mdx)).
That is message correlation with a deadline, which BPMN has had for years. AG2's Network puts deadlines in the
channel manifest as data (`turn_within(120s, warn)`, `turn_within(600s, auto_close)`) with a hub write-ahead log and
an audit log
([workflow adapter](https://github.com/ag2ai/ag2/blob/main/ag2/network/adapters/workflow.py),
[overview](https://github.com/ag2ai/ag2/blob/main/website/docs/user-guide/network/overview.mdx)). The two-stage
shape, warn first and close later, is worth keeping as an open question. The A2A task states are a closed set that
includes `INPUT_REQUIRED` and `AUTH_REQUIRED` as "interrupted" states
([A2A specification](https://a2a-protocol.org/latest/specification/)).

### 11. avoid shared state with reducers; steal context isolation

LangGraph keeps one state with a reducer per key (`operator.add` appends, the default "replaces the left value with
the right") ([graph-api](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/graph-api.mdx)).
Inngest and CrewAI also share a mutable state across steps. A reducer is a merge policy written by the flow author for
every field, and the default loses updates. The Claude SDK does the opposite and does it well: a subagent starts with
fresh context, "the only content you pass from parent to subagent is the Agent tool's prompt string", and only its
final message comes back ([subagents](https://platform.claude.com/docs/en/agent-sdk/subagents)). OpenAI's default
hands the next agent "the entire previous conversation history", needs an `input_filter` to cut it, and warns that
nested history "does not redact sensitive data" ([handoffs](https://github.com/openai/openai-agents-python/blob/main/docs/handoffs.md)).
Our route already cuts by default: only declared, mapped fields cross.

### 12. open: who owns durability

OpenAI's docs list Temporal, Restate, DBOS and Dapr as the way to get "durable orchestration when runs may span long
waits, retries, or process restarts" ([running](https://github.com/openai/openai-agents-python/blob/main/docs/running_agents.md)).
LangGraph built its own checkpointer with three durability modes (`exit`, `async`, `sync`; "async ... small risk
that LangGraph does not write checkpoints if the process crashes") in
[checkpointers](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/checkpointers.mdx). MAF checkpoints
at every super-step and had to add the fan-in buffer to the snapshot. Mastra snapshots only on suspend. AutoGen Core
named agents `(type, key)` and left "paging in or out" as "not implemented yet"
([identity](https://github.com/microsoft/autogen/blob/main/python/docs/src/user-guide/core-user-guide/core-concepts/agent-identity-and-lifecycle.md)),
then was archived
([README](https://github.com/microsoft/autogen/blob/main/README.md)). Our answer is already settled: the runner sits
on `@kalfa/program` and the Ledger (effect-workflow). Open is the unit of memory: one number per child (the cursor)
or a checkpoint of the whole flow state at every answer.

## What they reinvented, badly

| System | Older field | What went wrong |
| --- | --- | --- |
| LangGraph | Bulk synchronous parallel (it cites Pregel) with merge functions | Reducers default to last write wins; resume matched by index; no replay determinism check; global recursion cap |
| OpenAI Agents SDK | Control transfer plus contracts (guardrails as assertions) | The model picks the destination; guardrails run in parallel with the agent by default, so "the agent may have already consumed tokens and executed tools" ([guardrails](https://github.com/openai/openai-agents-python/blob/main/docs/guardrails.md)); input guardrails only on the first agent, output only on the last |
| Claude Agent SDK | Interceptors and an ordered policy | Good order rule; budget overshoots; a subagent returns a string, so there is no typed answer between agents |
| CrewAI Flows | BPMN gateways renamed `and_`, `or_`, `@router` | No round key; its doc example for a router with two labels prints both branches ran, which I read as a doc slip, not a rule |
| AutoGen Core | Actors with `(type, key)` identity and topics (publish and subscribe) | Archived; paging and lifecycle left unbuilt |
| AG2 v1 | A message broker with a write-ahead log, plus timers | Right direction (data graph, hub, audit); pre-1.0 classic API abandoned, so a migration page exists |
| DSPy | Typed function signatures; retry with a threshold | Not a flow system; no routes; a model compiler tunes prompts, not graphs |
| Mastra | BPMN inclusive gateway (`.branch` runs every true branch) and sub-workflows | Loops stop by throwing; `.parallel` has "no limit option"; sync points cannot stream |
| Inngest AgentKit | Step memoization and message correlation (Temporal and BPMN) | A cap of 0 means unlimited; a hit cap is silent; one agent at a time ("we'll take our time to introduce parallelisation") |
| MAF Workflows | Super-steps, plus nominal type checks | Fan-in buffer without a round; edge conditions are plain functions, so they cannot be read as data |

## What they do that older fields never had to

- **Money is a resource.** Workflow engines count time and retries. Here a single step can spend dollars, and the cap
  is checked after the spend (lesson 3).
- **A step can be a loop.** An agent step runs its own turns, so there are two kinds of "round": turns inside a step
  and rounds across steps. A flow needs a cap for each (OpenAI `max_turns`; Claude `maxTurns`; our route `max`).
- **The answer is free text that must become a case.** Classifiers, structured output retries and CrewAI's
  collapse of a person's words are all attempts at this. Older fields had typed forms.
- **A guard may run beside the work.** OpenAI's parallel guardrail starts the agent and a check at once, and cancels
  the agent if the check trips. That is a race, which flow-gates already covers with `&` and withdraw. No new word.
- **Context is scarce.** Subagent isolation, handoff filters, compaction hooks: all exist because the message is a
  conversation. Our messages are small typed fields, so this problem mostly does not arrive.
- **Replay cannot re-call a step.** A step may answer differently the second time, so a recorded answer is the only
  safe input to a rerun (lesson 7).

## Per source area

**LangGraph.** State is a typed dict or schema with a channel per key; nodes read the whole state; super-steps follow
Pregel; `Send` fans out a node over a list with a per-item state; `Command` updates state and names the next node;
`interrupt` pauses; checkpoints land at super-step boundaries with "pending writes" so a failed step keeps its
finished siblings' results
([persistence](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/persistence.mdx),
[checkpointers](https://github.com/langchain-ai/docs/blob/main/src/oss/langgraph/checkpointers.mdx)). Retries are a
policy with `max_attempts`, backoff and jitter
([RetryPolicy](https://github.com/langchain-ai/langgraph/blob/main/libs/langgraph/langgraph/types.py)); a
node timeout exists and works only for async nodes. Error handlers can return a `Command`, which is the saga shape.
Typing: the state is typed, the edges are not. Best idea: `response_schema` on an interrupt. Worst: index matching.

**OpenAI Agents SDK.** Handoff is a tool whose optional `input_type` is a schema for model-supplied arguments such
as a reason. An agent's `output_type` types its final answer. Guardrails have a tripwire that raises. `max_turns`
default 10 with `error_handlers` for `max_turns`, `model_refusal` and `invalid_final_output`. A paused run is a
`RunState` you can `to_json()` and resume. Tracing records spans for each generation, tool call and handoff
([tracing](https://github.com/openai/openai-agents-python/blob/main/docs/tracing.md); I did not read it closely).
It ships a prompt prefix to teach the model handoffs (`RECOMMENDED_PROMPT_PREFIX`), the same trick as our short rule
sheet.

**Claude Agent SDK.** Subagents are definitions (description, prompt, tools, `maxTurns`) the main agent starts through
an `Agent` tool; nesting depth defaults to 3 and concurrency to at least 20, both through environment variables;
a subagent stopped at `maxTurns` is marked partial and can be resumed by id. Sessions persist "the conversation, not
the filesystem" and can be continued, resumed or forked
([sessions](https://platform.claude.com/docs/en/agent-sdk/sessions)). Approvals come through `canUseTool`
([user input](https://platform.claude.com/docs/en/agent-sdk/user-input)). Messages between agents are one prompt string
in and one final message out, with no schema between agents.

**CrewAI Flows.** `@start`, `@listen`, `@router`, `or_`, `and_`, a typed or untyped state, `@persist` on a method
or class with a SQLite default, and a serializable definition with CEL expressions, an `each` action for fan-out and
`max_method_calls`. Its checker already refuses a handler that listens to its own completion, with a message that
names the path and the fix
([flow_definition.py](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/flow/flow_definition.py)).
Async human feedback saves a `PendingFeedbackContext` (flow id, method, shown output, `emit`, `default_outcome`,
trace ids) so a later reply resumes the same trace
([types](https://github.com/crewAIInc/crewAI/blob/main/lib/crewai/src/crewai/flow/async_feedback/types.py)).

**AutoGen and AG2.** AutoGen Core is an actor model: identity `(type, key)` made on first message, publish and
subscribe by topic `(type, source)`, handlers routed by message type annotation and a `match` function
([_routed_agent.py](https://github.com/microsoft/autogen/blob/main/python/packages/autogen-core/src/autogen_core/_routed_agent.py),
[topics](https://github.com/microsoft/autogen/blob/main/python/docs/src/user-guide/core-user-guide/core-concepts/topic-and-subscription.md)).
It is archived. AG2 v1 replaced `GroupChat` with a hub, channels with adapters, a `max_turns` on the graph, a
write-ahead log you can read, and per-agent track records (`Resume.observed`). A tool may return `Handoff(target=
name)` and the hub resolves the name through a directory, so tool code never holds a raw id
([handoff.py](https://github.com/ag2ai/ag2/blob/main/ag2/network/handoff.py)). That matches `@name` in our line.

**DSPy.** A signature is the typed contract, modules are composed, optimizers tune prompts against a metric
([optimization](https://github.com/stanfordnlp/dspy/blob/main/docs/docs/learn/optimization/overview.md)). Not an
orchestrator. Useful as the single-step pattern: typed fields in, typed fields out, a bounded `Refine`.

**Mastra workflows.** `createStep` with `inputSchema`, `outputSchema`, optional `resumeSchema`, `suspendSchema` and
`stateSchema`; `.then`, `.parallel`, `.branch`, `.dountil`, `.dowhile`, `.foreach({ concurrency })`; a result status in
a long list (`success`, `failed`, `suspended`, `tripwire`, `bailed`, `canceled`, ...); retries by `retryConfig` or
per step ([error handling](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/error-handling.mdx));
snapshots on suspend, time travel and restart.

**Inngest AgentKit.** Agents, tools and a `Network` with a router, typed state data, and durability by wrapping the
network in an Inngest function whose steps are memoized, with "4 retries with exponential backoff" by default
([retries](https://github.com/inngest/agent-kit/blob/main/docs/src/content/docs/advanced-patterns/retries.mdx)).
A person is a tool that calls `waitForEvent`.

**Microsoft Agent Framework workflows.** Executors with typed handlers, a builder with `add_edge` (optional
condition), `add_fan_out_edges`, `add_switch_case_edge_group` (first true case, then a `Default`),
`add_multi_selection_edge_group`, `add_fan_in_edges`; super-steps, a checkpoint per step, request and response pairs
for a person, `output_from` to say which steps produce the run's output, and a declarative YAML package I did not
read ([builder](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_workflow_builder.py)).
The switch with a required `Default` is the closest any of them gets to "an answer with no route is an error".

## Proposals for our language

All spellings are placeholders. Each says where it agrees or conflicts with an earlier file.

**P1. Pin a run to a graph hash.** Flow data carries `graph: sha256:...`, computed over the checked flow data plus the
published declarations it was checked against. A resume with a different hash is refused with a code (placeholder
`fabsh/graph-changed`), unless the owner passes an explicit migrate step. Agrees with flow-types (declarations are
hashed and the hash prints in the long error form; flow-usability says cut it from the short form, contradiction C4
in the index). Cost: about 60 lines, 1 to 2 agent hours. Sure: 80%.

**P2. Three caps, all named answers.** (a) A route: `max N`, settled. (b) A step's own turns: an arg of the program, not
of the flow, so the author of an agent step owns it. (c) A run's money: an arg whose declared `format` is a money
word (placeholder `usd`), summed over the steps a flow starts, with the spent field in the step's output declaration.
Hitting any of them gives the reserved answer `limit`, with a `which` field (route, turns, money) and the number.
The money cap says "at least": spend may pass by one answer. Agrees with flow-patterns (every cycle capped) and the
index (caps as routed answers, settled). Needs the full field spelling, not the `{ spent }` shorthand (index D11).
Conflicts with no file. Cost: about 150 lines, 4 to 6 hours. Sure: 55% on money, 85% on three levels.

```
land --ticket 7 --budget 5usd as l            // placeholder: --budget carries format usd
build --ticket 7 as b | ci.check as c { red max 2 -> b.fix, limit -> stop }
```

**P3. A person is a program.** Inputs: `ask` with a typed body. Outputs: a closed set of cases chosen by the flow
author's route list. A reply that is not one of the cases is refused and nothing is recorded (LangGraph). Asks are
keyed (flow-delivery P3), so a restart does not ask twice. The person's client may help a person pick a case, and may
use a model to suggest one, but the case is picked by the person; the raw text is kept; a default case is
required for a timeout (CrewAI's rule, but the model suggests only). A reply is checked against the pending ask the
runtime stored (OpenAI's server-side rule). Extends flow-patterns P9 (operator may answer for a step; low
confidence there too). Cost: about 120 lines, 4 to 6 hours. Sure: 70%.

```
review.ask --by @scout as r { yes -> merge, changes max 2 -> b.fix, timeout -> escalate }
```

**P4. Replay is a fold, fork is a fold with one answer changed.** `replay <run>` folds the flow function over the
recorded answers and prints each move; no step runs. `fork <run> --at 12 --answer ...` does the same with answer 12
replaced, in a new run. This is LangGraph's replay and fork without the "LLM calls fire again" cost, and it is the
same function tier 2 of the checker searches (flow-patterns P1, P5). It depends on index decision 6 (the flow's logic
is a pure function with memory in States). If that is refused, drop P4. Cost: about 200 lines, 6 to 8 hours, mostly
tests. Sure: 70%.

**P5. Checker rules these systems did not have.** Each gets its own code, listed in one place the way MAF lists its six
kinds:
`fabsh/unreachable-step`, `fabsh/duplicate-route`, `fabsh/merge-after-split` (agrees with flow-gates),
`fabsh/uncapped-cycle` (agrees with flow-patterns P2; CrewAI's self-listen check is the small cousin),
`fabsh/unrouted-answer` (every case of a step's answer set has a route, or an explicit `stop`),
`fabsh/two-writers` (two routes into one input in one round, from LangGraph's concurrent-update error).
Cost: about 6 rules at 40 lines, 5 to 6 hours. Sure: 85%.

**P6. A model step ends in a case, or in `error` with `kind: invalid`.** Bounded retry for parse failures lives inside
the agent program (its arg `--tries`), not in the flow. After the tries, the step answers the reserved `error`, with
a `kind` field so there is no new reserved case. Agrees with flow-types ("blame at run time") and flow-delivery P4.7.
Conflicts with nothing. Cost: in the program, not the flow; about 40 lines of helper. Sure: 65%.

**P7. A guard is `&` plus withdraw, not a new word.** Work and its check start together; a tripped check withdraws the
work (flow-gates covers races and withdraw). "Blocking" is the same two steps joined by a route instead of `&`.
Refuses OpenAI's `run_in_parallel` flag and the word `guardrail`. Sure: 75%, since flow-gates did not trace this exact
case; trace it before building.

```
build --ticket 7 as b & policy.check --ticket 7 as g { blocked -> withdraw b }
```

**P8. Declarations carry a description and examples.** A program's published declaration has one `description` line
and an optional example line (A2A's `AgentSkill` has `description`, `tags` and `examples`
([spec](https://a2a-protocol.org/latest/specification/)); OpenAI's handoff has `handoff_description`). An agent can then
write a line from the declarations alone. Agrees with the compose test (Haiku and Sonnet wrote correct lines from a
29-line sheet). A2A's skill declares only media types, not data shapes, which shows the JSON declaration as a
contract is still unclaimed. Cost: about 20 lines. Sure: 80%.

**P9. Open: two-stage deadlines.** AG2's warn-then-close deadline on a person's turn. We could spell it as two routes
on one step: `late` (a warning answer, the step still live) and `timeout` (the end). Flow-delivery's answer versus
progress marking can carry `late` as progress. Not designed. Sure: 40%.

## Where this file touches earlier files

- Agrees with flow-line-prior-art lesson 1 (answers closed and routed): CrewAI's `Literal` labels, MAF's required
  `Default`, A2A's closed task states.
- Confirms flow-gates (rounds keyed by the push; the multi-merge bug) with MAF's fan-in buffer, LangGraph's per-branch
  firing and CrewAI's `and_`. It adds one thing: LangGraph's refusal of two writes to one slot in one round.
- Supports flow-delivery and index decision 1 (hear every answer): LangGraph's append reducer and MAF's list per source
  both keep every answer, at the price of one list per source. That narrows contradiction C6 toward "cheap", but it
  also shows the list without a key gives wrong joins.
- Supports effect-workflow (keep the runner on `@kalfa/program`; durable engines are someone else's job): OpenAI points
  to four durable engines; LangGraph's own docs call node reruns "at-least-once".
- Conflicts with flow-types in one place only through MAF: nominal Python type checks are what flow-types rejects
  for independent authors. Mastra's schema match is closer, and still one vendor's library.
- Touches flow-patterns: MAF raises `WorkflowConvergenceException` where flow-patterns proposes a `stalled` answer;
  our answer is better for a route to take, theirs is the same detection.
- Touches flow-usability: every system here writes the graph in the host language. A line language for a person
  in 15 minutes has no rival in this set, so there is nothing to benchmark against except the compose test.

## What this cannot tell us

- Nobody here has a typed line between independent authors, so no system tells us how well S5 works in the wild.
  The compose test is still the only evidence.
- I read no running system. The fan-in trace in lesson 6 and the Inngest silent cap are from reading source, not from
  running it. Treat both as 85% likely right.
- Cost numbers in the answer and the proposals are my own estimates.
- The old-field names (Pregel, BPMN gateways, message correlation, actors, write-ahead log) are named as the systems
  name them or as flow-line-prior-art and flow-patterns already sourced them. I did not re-read primary sources for the
  older fields here, including the deny-overrides rule in the Claude hooks, whose older-field name I did not source.
- Dollar budgets: only the Claude SDK has one, and its docs say the cap overshoots. I found no system that lets a
  route take a money cap, so P2's money part is new ground with no proof.

### Sources read in full, in part, or not

Read through a plain download (no summarizing fetch): every link in this file, as raw Markdown, MDX, Python or
TypeScript, except the two pages below that I turned from HTML to text myself
([Building effective agents](https://www.anthropic.com/engineering/building-effective-agents) and the
[A2A specification](https://a2a-protocol.org/latest/specification/)). I used no summarizing fetch.

Read only in part (I searched and read the relevant sections, not the whole page):
the LangGraph `types.py` (Send, Command, interrupt, RetryPolicy), `interrupts.mdx`, `graph-api.mdx`,
`fault-tolerance.mdx`, `checkpointers.mdx`; the Claude Agent SDK pages (hooks, permissions, sessions, subagents, loop);
CrewAI `flows.mdx`, `flow_definition.py` (the first 120 lines and the rules that matter), `human_feedback.py`;
MAF `_runner.py`, `_edge_runner.py`, `_checkpoint.py`, `_workflow_builder.py`; Mastra `control-flow.mdx`;
OpenAI `running_agents.md`, `human_in_the_loop.md`; AG2 `workflow.py` and the network overview; the A2A page (the task
state table and the skill table only).

Not read, or read very little:
- LangGraph's run loop (`pregel/`) and the checkpoint stores' code.
- OpenAI's `tracing.md` (skimmed), the run loop source, and the Temporal, Restate, DBOS and Dapr integrations.
- Claude Agent SDK source (closed; docs only).
- CrewAI `persistence/`, `@persist` source, the `each` action runtime and the CEL expression rules.
- AutoGen's runtime source, AG2's expectations and audit pages, the AG2 pattern cookbook.
- DSPy optimizers (only the overview) and the `Refine` loop body past the argument list.
- Mastra step engine source, time travel, and the `restart` method.
- Inngest's own engine (a separate repository), the AgentKit router source, and `waitForEvent`'s semantics (read only
  as the AgentKit doc describes it).
- Microsoft's declarative YAML workflows and PowerFx rules; MAF's .NET side; its hosting and durable workflow samples.
- The MCP specification and anything outside the nine systems and A2A.
