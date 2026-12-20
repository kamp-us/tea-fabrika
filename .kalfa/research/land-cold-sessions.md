---
summary: How fresh planning, building and review sessions fit the named agents that Kalfa Identity registers, including reuse of names after revocation.
---

# A named agent can start a fresh session

The first-run planning decision chooses three distinct agents, with a fresh session for each role. See [the planning ruling](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895594938). The caller can choose the agents once in a personal script.

## What Kalfa knows today

- [Identity's Project](../../kalfa/identity/src/Project.ts) registers a summoned agent with an id and name, its human and the human key that signed its join. `Project.agent(human, name)` returns the active agent's sender. Joining again with that id fails `AgentKnown`. Joining with another id but the same active name fails `NameTaken`. The summoned agent does not get a key. [The laws AG1 and AG2](../../kalfa/identity/src/Agents.test.ts) exercise these cases. A new session should therefore not register another agent with the same name.
- [1815](../decisions/1815-agents-is-a-harness-session-and-a-summoned-agent-is-glue.md) joins three pieces. Identity records the agent. Program starts a process named for the human and agent. The process opens a session. There is no separate summon call in that design. A harness crash does not remove the agent's name. The [newer session glossary](../../kalfa/agents/GLOSSARY.md) gives each session one sender, agent, asker and room. [The later-run decision](https://github.com/kamp-us/tea-fabrika/issues/3771#issuecomment-7881221509) explicitly says that the agent, asker and room alone cannot select an old conversation. Session selection belongs with the current work. The older decision's singular example of one session opened by a process needs to be read with that later ruling.
- There are no project-owned agents yet. [The flow answer](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) says people bring their agents, their owner pays for each session, and one current session per agent, asker and room is kept **in a run**. The room is shared memory, but private history from an earlier chat must stay out of a fresh job session. [The later-run decision](https://github.com/kamp-us/tea-fabrika/issues/3771#issuecomment-7881221509) requires current access to any shared evidence and separation of excluded private files, Git objects, memory and tools.
- [1830](../decisions/1830-a-revoke-takes-out-the-agents-its-key-summoned.md) revokes the agents summoned by a revoked key. The current Project implements that in its active-agent lookup. A later join can reuse the name, but never the earlier id. [1787](../decisions/1787-a-summoned-agent-holds-no-key.md) assigns the agent's stamp to the runtime. A fresh conversation must not create a new agent identity or inherit an earlier authorization.

## How a harness names a conversation

The [Agent Client Protocol](https://agentclientprotocol.com/protocol/v1/session-setup) lets one agent serve independent sessions. A new session has a working directory, available tools and a unique conversation id. Loading an earlier one is a separate capability. [Codex](https://learn.chatgpt.com/docs/app-server) similarly separates `thread/start`, `thread/resume` and the turns sent to a thread. [Claude Code](https://code.claude.com/docs/en/agent-sdk/sessions) distinguishes resuming a particular id from continuing the latest conversation in a directory. A directory by itself cannot tell Kalfa which history belongs to this work.

Keep a single active agent registration. When Ada's build first needs Forge, resolve the agent's stable id. In the design, the process named for that agent opens a clean session on the Mac for this job. The project can keep a reference to the work and check the sender. The Mac keeps the conversation id and private files. Sending the same work again looks up the original turn. This uses [Program's existing process operations](../../kalfa/program/src/Process.ts) and the [planned paid handoff](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672). A new process named Forge for every ticket would collide with the one already there.

## A trial at the boundary

Run the block from the repository root after `pnpm install --frozen-lockfile`, on Node 26. The first part uses actual signed changes and the current Project. Test-only keys are generated in memory, are never printed and sign only this local trial. The second part models choosing a session and binding a turn. Kalfa has no Agents runtime yet. The fields in this test illustrate what the choice depends on. The public API and storage format remain open.

```sh
(
  cd kalfa/identity
  node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Option, Result } from "effect";
import * as Change from "./src/Change.ts";
import { Project } from "./src/Project.ts";
import { makePair } from "./src/Keys.test-support.ts";
import { kept, signText } from "./src/History.test-support.ts";

const human = "ada";
const projectId = "trial";
const original = makePair(randomBytes(32));
const secondDevice = makePair(randomBytes(32));
const sheet = makePair(randomBytes(32));
const signed = (signer, body) => signText(Change.text({ project: projectId, ...body }), signer);
const creation = signed(original, {
  _tag: "created", human, device: original.key, sheet: sheet.key,
});
let project = Result.getOrThrow(Project.created(creation));
const history = [];
const apply = (signer, body) => {
  const fact = kept(signed(signer, body), history.length + 1);
  project = Result.getOrThrow(project.apply(fact));
  history.push(fact);
};
const refused = (signer, body, reason) => {
  const attempted = project.apply(kept(signed(signer, body), history.length + 1));
  assert(Result.isFailure(attempted));
  assert.equal(attempted.failure.reason, reason);
};
const joined = (id, name) => ({ _tag: "joined", agent: { id, name } });
const lookup = name => Option.getOrThrow(project.agent(human, name));

apply(original, { _tag: "granted", kind: "human", key: secondDevice.key });
apply(original, joined("scribe-1", "scribe"));
apply(secondDevice, joined("forge-1", "forge"));
apply(original, joined("scout-1", "scout"));
refused(secondDevice, joined("forge-1", "forge"), "AgentKnown");
refused(secondDevice, joined("forge-2", "forge"), "NameTaken");
assert.equal("key" in lookup("forge"), false);
assert.equal(project.agentsFor(human).length, 3);
const registrationRevision = project.revision;
console.log("identity: three active names, duplicate id/name refused");

const room = "land-7";
const naive = new Map();
let scoped = new Map();
let turnRecords = new Map();
const key = (agent, asker, room, run, role) =>
  JSON.stringify([agent.id, asker, room, run, role]);
const naiveKey = agent => JSON.stringify([agent.id, human, room]);
const open = (name, run, role, brief) => {
  const agent = lookup(name);
  const slot = key(agent, human, room, run, role);
  if (!scoped.has(slot)) {
    scoped.set(slot, { slot, agent: agent.id, name, run, role, brief, history: [] });
  }
  return scoped.get(slot);
};
const prompt = (session, turn, text) => {
  const id = JSON.stringify([session.slot, turn]);
  if (turnRecords.has(id)) {
    assert.equal(turnRecords.get(id), text);
    return false;
  }
  turnRecords.set(id, text);
  session.history.push(text);
  return true;
};
const current = (session, run) =>
  session.run === run &&
  Option.exists(project.agent(human, session.name), agent => agent.id === session.agent);

const chat = open("forge", "chat", "chat", "unrelated private chat");
prompt(chat, 1, "private notes on ticket 8");
naive.set(naiveKey(lookup("forge")), chat);
assert.equal(naive.get(naiveKey(lookup("forge"))).history[0], "private notes on ticket 8");

const plan = open("scribe", "run-1", "plan", "ticket 7 requirements");
assert(prompt(plan, 1, "plan ticket 7"));
const savedPlan = "plan-7-v2";
const build = open("forge", "run-1", "build", savedPlan);
const review = open("scout", "run-1", "review", savedPlan);
assert.deepEqual(build.history, []);
assert.deepEqual(review.history, []);
assert.equal(build.brief, review.brief);
assert(prompt(build, 1, "write laws and code"));
assert(prompt(review, 1, "review c1"));
assert(prompt(build, 2, "fix c1"));
assert(prompt(review, 2, "recheck c2"));
assert.equal(project.revision, registrationRevision);
console.log("session model: naive tuple finds chat; job roles start cold and keep their own fixes");

scoped = new Map(JSON.parse(JSON.stringify([...scoped])));
turnRecords = new Map(JSON.parse(JSON.stringify([...turnRecords])));
project = history.reduce((before, fact) => Result.getOrThrow(before.apply(fact)),
  Result.getOrThrow(Project.created(creation)));
const recovered = open("scribe", "run-1", "plan", "ticket 7 requirements");
assert.deepEqual(recovered.history, ["plan ticket 7"]);
assert.equal(prompt(recovered, 1, "plan ticket 7"), false);
const next = open("forge", "run-2", "build", savedPlan);
assert.deepEqual(next.history, []); // same visible alias t7, another run id
assert.equal(current(build, "run-2"), false);
assert.equal(project.revision, registrationRevision);
console.log("session model: restart finds the first turn; a new t7 gets a fresh session");

apply(original, { _tag: "revoked", key: secondDevice.key });
assert(Option.isNone(project.agent(human, "forge")));
assert.equal(current(build, "run-1"), false);
assert.deepEqual(project.agentsFor(human).map(a => a.name), ["scribe", "scout"]);
refused(original, joined("forge-1", "forge"), "AgentKnown");
apply(original, joined("forge-2", "forge"));
assert.equal(lookup("forge").id, "forge-2");
assert.equal(current(next, "run-2"), false);
const replacement = open("forge", "run-3", "build", savedPlan);
assert.deepEqual(replacement.history, []);
assert.notEqual(replacement.agent, next.agent);
console.log("identity: revoked forge vanished; reused name has a different id; old handoff cannot follow name");
JS
)
```

At [the checkout used for this trial](https://github.com/kamp-us/tea-fabrika/tree/6c7bebcf7c58691cf30e192707fbe4d167d2babf), Node 26.0.0 and 26.13.0 on macOS gave the same results.

```text
identity: three active names, duplicate id/name refused
session model: naive tuple finds chat; job roles start cold and keep their own fixes
session model: restart finds the first turn; a new t7 gets a fresh session
identity: revoked forge vanished; reused name has a different id; old handoff cannot follow name
```

Four existing Identity suites also passed, 13 tests.

```sh
nice -n 15 pnpm exec vitest run kalfa/identity/src/Agents.test.ts kalfa/identity/src/AgentsLeave.test.ts kalfa/identity/src/AgentsWalk.test.ts kalfa/identity/src/Revoke.test.ts
```

The sandbox refused the change of process priority. The first run used Node 26.0.0 and pnpm warned about the version. The tests passed again with the repository's Node 26.13.0.

## What the trial means for the first run

A named agent can keep its identity and settings while the flow opens a fresh session for each role. Its identity is checked by current membership and permission at the actual handoff. The session keeps only the role's brief, current instructions and allowed shared work. Direct chat, previous jobs, and new code review do not supply a private transcript. A fix or recheck in the same run uses that role's current session. A lost reply checks the exact original turn before it can buy another. A genuinely new run with the same name is distinct. An explicitly chosen continuation follows the existing [same-open-change decision](https://github.com/kamp-us/tea-fabrika/issues/3771#issuecomment-7881221509), including its private eligibility check.

The same named agent can be set once in a personal caller's script. [Argument defaults](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606) support omitted arguments from literals or a published typed setting. Neither selection nor a saved default authorizes the agent or the payer. Resolve the exact agent and its owner for the actual caller. A team script cannot silently read Ada's private profile. Failed access or separation refuses privately. An existing usable plan skips planner spend, and each new role checks the [per-turn paid handoff](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672). No new shell word or identity join per ticket is needed.

## What this cannot tell us

The trial uses the real Identity package. It saves and reloads a model of sessions and turns. The runner, harness and admission transaction remain untested. The model shows why looking up the agent's name, or even agent, asker and room together, is insufficient. It does not establish filesystem or harness isolation, actual session recovery, continuous permission, budget enforcement, or exactly-once billing. Test those at the Mac handoff. No harness or paid model ran.
