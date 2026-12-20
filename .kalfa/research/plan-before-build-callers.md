---
summary: What happens to the two existing callers of build when the builder requires a plan or asks its own question, checked with the pinned fabsh prototype.
---

# Planning before the writer, with two callers

The existing checker accepts the same nested builder in landing and in a single CI try. Requiring a new plan argument breaks both unchanged callers. Adding a question inside the builder breaks only the caller that has no public input to answer it. Both callers can keep their own policy if the builder reports an ordinary event and the caller routes it.

This is a local experiment for [the question about planning before the first build](https://github.com/kamp-us/tea-fabrika/issues/3787). Run on December 20, 2026 with Node 26.13.0. No live agent, model, runner, code host or payment took part.

## What the experiment starts with

The [replacement decision](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644) keeps the public builder contract. The [nested builder](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/build.fab) reads the ticket's brief, sends it to the researcher, sends the researcher's plan to the writer, then verifies and pushes the work. The [declarations](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/programs.ts) distinguish the plan's fixture type, `implementation-plan`, from the brief's `ticket-snapshot` type. These are sample checker types.

Compare the [landing caller](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/land_with_builder.fab) with the [single-try caller](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/try_once.fab). Landing accepts fix notes and retries. Try once stops on the first `stuck` and has no public input.

The [paid-turn decision](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) later inserted a reservation before research. The experiment adds that sketch as sample declarations and ordinary edges, then checks its two callers as well. It does not implement reservation.

## Results

| Change                                                                                          | Result                                                                                                    |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Original nested builder                                                                         | Pass, 10 edges. Landing passes with 12 and try once with 5.                                               |
| Insert the reservation sketch before study                                                      | Pass, 13 builder edges. The two callers stay unchanged.                                                   |
| Remove the brief from `slot.held`                                                               | The checker reports `study needs brief, and held carries no brief`.                                       |
| Add a required `--plan` to research and forward it from build                                   | Build passes with an example plan value, but each caller fails with `build needs --plan`.                 |
| Make each caller declare and forward `--plan`                                                   | Both pass. Giving either caller the ticket type in place of the plan is refused.                          |
| Replace the researcher's ordinary stuck route with `@researcher: stuck -> ? -> @researcher.fix` | Build and landing pass. Try once fails with `question-without-answer`.                                    |
| Add `inputs repair builder.fix` in try once                                                     | Pass. This changes its public contract and lets it take a fix, which the original caller did not require. |
| Retain the original builder, but put `? -> @builder.fix` on landing's builder-stuck route       | Both callers pass. The single try still ends with `blocked!`.                                             |

The question is about a stuck researcher, to isolate the effect of moving a question inside a reusable script. It does not demonstrate initial plan approval. The original builder's `fix` route already reaches the researcher. Landing exposes that route and the checked obligation contains both forwarding hops. Try once does not expose it. A future use of a new approval input must have a reachable public route through each caller too, under the [question decision](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7830992315).

The reservation and plan are separate concerns. Checking the plan argument verifies its type. Checking the `held` event verifies that it carries the fields the researcher needs. Neither establishes that the plan is right, that the brief is current for that job or that the job holds the reservation. The paid-turn decision requires those checks, including a retired or missing brief, an exact retry, and an earlier paid turn whose reply went missing. In particular, a fix issued before a brief was accepted cannot become valid when the brief arrives. The prototype is incapable of asserting these facts.

## Two projects with different planning policies

This first trial puts the planner inside `build`. It predates the [standalone plan decision](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895457262) and the owner's later choice that `land` calls it when needed, while a standalone builder never hires a planner. Keep this as a counterexample. The types fit, but the program that chooses the planner is wrong for the new decision.

Use the same reservation sketch. In this trial `select_plan` takes the reserved brief. It reports a ready plan, an absent plan with the brief and reason, or a blocked result with its reason. It can also accept a new plan from research and emit a ready result. It keeps the accepted plan for this job. Only the declarations run in this trial.

In the first project, a ready plan goes straight to the writer. Ada's separate agent `@scribe` researches only if the plan is absent. Forge remains the writer. The following lines replace the researcher's startup and repair connections inside the reserved builder.

```fab
inputs fix plans.fix

select_plan as plans
research --by @scribe as researcher
implement --by $by as writer

@slot: held       -> @plans.select
@plans: ready     -> @writer.write
@plans: missing   -> @researcher.study max 1 then -> stuck { why: why }
@plans: blocked   -> stuck { why: why }
@plans: repair    -> @writer.fix
@researcher: ready -> @plans.save
@researcher: stuck -> stuck { why: why }
```

The cap bounds the path back to research after accepting its result. The old checker sees a cycle through the two programs even though the proposed plan program would keep that result. The `repair` event carries both the saved plan and new notes. Its route goes to the writer independently of the research route.

The second project requires a prepared plan. Remove the research import, its step and both of its event lines. The missing case ends with the following line.

```fab
@plans: missing -> stuck { why: why }
```

The writer, reservation, verifier and publisher have the same places. Both builders still take `--ticket`, `--by` and `fix { notes }`, and emit ordinary `pushed { head }` and `stuck { why }`.

| Check                                  | Result                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Generate a plan on absence             | Pass, 17 edges. The missing route goes to the declared `@scribe` step. Both unchanged callers pass, with 12 and 5 edges. |
| Require a prepared plan                | Pass, 15 edges. No research step, and absence emits `stuck`. Both unchanged callers pass.                                |
| Remove the notes from the repair event | The checker reports `fix needs notes, and repair carries no notes`.                                                      |

These results show different routes with the same public contract, using the existing checker. They do not show that the plan selector validates or saves a plan, treats absence differently from stale or unreadable data, protects first work under its reservation or actually runs the distinct agent. The selector needs to refuse a repair that has no accepted plan for the original brief, under [the early-fix rule](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672). The prototype only checks that the repair route carries both fields. Runtime evidence must also establish that those fields belong to the current accepted work.

## Land calls the same plan program when needed

The [later choice](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895504437) keeps `plan` independent and `build` prepared-only. The [role decision](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895594938) gives Ada a separate planner, Scribe, chosen in her personal script. Forge builds and Scout reviews. Each role starts with a fresh session. This comparison tests the new names against the old example using test declarations and existing syntax. There is no decision that a program has a generic start mode.

The standalone `plan` script wraps one ordinary planning program. It can start with the ticket argument, publish the resulting plan on the ticket, and finish. It also has a separate input for an owner's answer. A wrapped question requires that every caller forward the answer.

```fab
from /packs/fabrika use plan_work
args --ticket plan_work.ticket
     --by plan_work.by
     --start plan_work.start = standalone
inputs prepare worker.prepare
       answer worker.answer
outputs ready   { brief, plan }
        blocked { why }

plan_work --ticket $ticket --by $by --start $start as worker
@worker: ready   -> ready!
@worker: blocked -> blocked!
@worker: asks    -> ? -> @worker.answer
```

The sample `land` extends the earlier script. It opens the ticket, reserves the work, and asks `choose_plan` for the plan that still fits. It starts the planner and builder in an explicit waiting mode so neither can buy work before the reservation and selection. The planner can use the standalone path in another caller. The builder's other mode reads and requires a prepared plan and never starts a planner. Ada chooses `@scribe` here, distinct from Forge and Scout. The fixture binds those identities but cannot verify fresh sessions.

```fab
inputs fix builder.fix
       answer planner.answer

read_ticket --ticket $ticket as lookup
reserve --work land as slot
choose_plan as selection
plan --ticket $ticket --by @scribe --start on_request as planner
build --ticket $ticket --by $builder --start on_request as builder

@lookup: found      -> @slot.take
@lookup: missing    -> stopped!
@slot: held         -> @selection.select
@slot: busy         -> stopped!
@slot: failed       -> stopped!
@selection: ready   -> @builder.prepare
@selection: missing -> @planner.prepare
@selection: blocked -> stopped!
@planner: ready     -> @builder.prepare
@planner: blocked   -> stopped!
```

The rest of landing uses the original edges. In particular, `@builder: stuck -> @builder.fix { notes: why }` retains its original cap and fallback. It cannot supply an owner's planning answer. The whole run would require evidence for the brief, reservation and current plan before spending, as in [the paid-turn decision](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672).

| Check                                                                                                                                                                                                                              | Result                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Standalone plan, with its declared default                                                                                                                                                                                         | Pass, 3 edges. The worker gets the standalone value and the typed `@scribe` agent.                                                                     |
| Land with both steps waiting for explicit work                                                                                                                                                                                     | Pass, 22 edges. The three distinct agent arguments resolve. The answer reaches the plan worker through two forwarding inputs.                          |
| Try once with the prepared-only build contract                                                                                                                                                                                     | Pass, 5 edges and no planner step in the caller.                                                                                                       |
| Remove both waiting arguments from land                                                                                                                                                                                            | Still passes, 22 edges. The old checker cannot prevent startup work from racing selection.                                                             |
| Remove the outer answer input, or forward that input to builder.fix                                                                                                                                                                | The checker reports `question-without-answer`.                                                                                                         |
| Wrap land in [the guide's check-after-land script](https://github.com/kamp-us/tea-fabrika/blob/6c7bebcf7c58691cf30e192707fbe4d167d2babf/.kalfa/guidelines/programs/fabsh.md#a-caller-that-uses-the-commit) without an answer input | The checker reports `question-without-answer`. Adding `answer t7.answer` to its existing inputs declaration passes, 5 edges and three forwarding hops. |
| Route `planner.ready` to `builder.fix` instead of `builder.prepare`                                                                                                                                                                | The checker reports `fix needs notes, and ready carries no notes`.                                                                                     |
| Send builder stuck notes to planner.answer                                                                                                                                                                                         | The checker requires the answer field.                                                                                                                 |
| Explicitly rename the failure reason to the answer field                                                                                                                                                                           | Still passes, 22 edges. The old checker cannot establish authority or which question the answer would settle.                                          |

The declarations in the trial make the waiting mode explicit. They have no handlers to verify that the mode is honored, the standalone planner writes a ticket, or that the builder's default runs only a prepared plan. The earlier prepared-only builder actually compiles with no researcher, but its old startup path is insufficient to gate work inside `land`. A first implementation must ensure a builder has taken no paid work just because its process started. On any attempt, check the accepted brief and plan and the job's reservation. Keep the owner's question identity and current authorization across every input route. A typed value, even one from a correctly mapped edge, cannot satisfy a pending question without that check. See [the shared controls decision](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952).

## Run again

Use the [original checker commit](https://github.com/kamp-us/tea-fabrika/tree/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run) and Node 26.13.0. From a checkout with that Git object, extract the pinned prototype into a temporary directory. This leaves the working tree untouched. Run the upstream check first, then the changed cases.

```sh
trial_dir=$(mktemp -d)
git archive 8bfa1ebdbe4eafd083eee6eddac0ac28f5358941 kalfa/program/prototype/flow-run |
  tar -x -C "$trial_dir"
cd "$trial_dir/kalfa/program/prototype/flow-run/calls/ordinary"
node check.ts
cat > plan-check.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileEndings } from "../endings/compile.ts";
import { landArgs } from "../../landing/programs.ts";
import { buildSteps, folder, leaves } from "./programs.ts";

const source = name => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const services = { github: {} };
const ticket = { ticket: "7" };
const buildArgs = { ...ticket, by: "@forge" };
const tryArgs = { ...ticket, builder: "@forge" };
const compile = (name, text, programs, args) =>
  compileEndings(name, text, programs, args, services);
function pass(label, result) {
  assert.deepEqual(result.diagnostics, []);
  console.log(label + ": pass (" + result.data.edges.length + " edges)");
  return result;
}
function fail(label, result, code) {
  console.log(label + ": " + result.diagnostics.map(d => d.code + ": " + d.message).join(" | "));
  assert.ok(result.diagnostics.some(d => d.code === code));
}
const read = pass("read_ticket", compile("read_ticket", source("read_ticket"), leaves, ticket));
const pack = { ...leaves, read_ticket: { ...read.visible, folder } };
const makeBuild = (text, steps = buildSteps, args = buildArgs) =>
  compile("build", text, { ...pack, ...steps }, args);
const nest = build => ({ ...pack, build: { ...build.visible, folder } });
const call = (name, build, text = source(name), args = name === "try_once" ? tryArgs : landArgs) =>
  compile(name, text, nest(build), args);

const build = pass("build", makeBuild(source("build")));
pass("land", call("land_with_builder", build));
pass("try_once", call("try_once", build));

// Sketch from #3763: place reservation before the initial study.
const brief = buildSteps.research.inputs.study;
const reserveSteps = {
  ...buildSteps,
  reserve: {
    name: "reserve", folder, args: { work: { kind: "text" } },
    inputs: { take: brief },
    events: { held: brief, busy: buildSteps.research.events.stuck, failed: buildSteps.research.events.stuck },
  },
};
const reservedText = source("build")
  .replace("use read_ticket, research", "use read_ticket, reserve, research")
  .replace("read_ticket --ticket $ticket as lookup", "read_ticket --ticket $ticket as lookup\nreserve --work land as slot")
  .replace("@lookup: found     -> @researcher.study",
    "@lookup: found -> @slot.take\n@slot: held -> @researcher.study\n@slot: busy -> stuck { why: why }\n@slot: failed -> stuck { why: why }");
const reserved = pass("builder with reservation sketch", makeBuild(reservedText, reserveSteps));
pass("land with reservation sketch", call("land_with_builder", reserved));
pass("try_once with reservation sketch", call("try_once", reserved));
fail("reservation without the brief", makeBuild(reservedText,
  { ...reserveSteps, reserve: { ...reserveSteps.reserve,
    events: { ...reserveSteps.reserve.events, held: {} } } }), "edge-does-not-fit");

// Make the plan a required arg on the research step, with its declared plan type.
const plan = buildSteps.research.events.ready.plan;
const steps = {
  ...buildSteps,
  research: {
    ...buildSteps.research,
    args: { ...buildSteps.research.args, plan },
  },
};
const requiredText = source("build")
  .replace("args   --ticket --by", "args   --ticket --by --plan")
  .replace("research --by $by as researcher", "research --by $by --plan $plan as researcher");
const required = pass("build with required plan", makeBuild(requiredText, steps, { ...buildArgs, plan: "p7" }));
assert.equal(required.visible.args.plan.kind, "implementation-plan");
fail("unchanged land", call("land_with_builder", required), "missing-arg");
fail("unchanged try_once", call("try_once", required), "missing-arg");
for (const name of ["land_with_builder", "try_once"]) {
  const text = source(name)
    .replace(/^args /mu, "args --plan build.plan\n       ")
    .replace("build --ticket $ticket --by $builder as builder",
      "build --ticket $ticket --by $builder --plan $plan as builder");
  const args = { ...(name === "try_once" ? tryArgs : landArgs), plan: "p7" };
  pass(name + " supplies required plan", call(name, required, text, args));
  fail(name + " supplies ticket as plan",
    call(name, required, text.replace("--plan build.plan", "--plan build.ticket"), args),
    "arg-does-not-fit");
}
const questionText = source("build")
  .replace("@researcher: stuck -> stuck { why: why }", "@researcher: stuck -> ? -> @researcher.fix");
const asking = pass("builder with internal question", makeBuild(questionText));
assert.equal(asking.questions.length, 1);
const withQuestion = pass("land can answer private builder question", call("land_with_builder", asking));
assert.ok(withQuestion.questions.some(q => q.target.to === "researcher" &&
  q.routes.some(route => route.name === "fix" && route.hops.length === 2)));
fail("try_once cannot answer private builder question", call("try_once", asking), "question-without-answer");
const exposed = source("try_once").replace("outputs tested", "inputs repair builder.fix\noutputs tested");
pass("try_once exposes repair", call("try_once", asking, exposed));

const landPolicy = source("land_with_builder")
  .replace("@builder: stuck     -> @builder.fix { notes: why } max 1\n                       then -> stopped!",
           "@builder: stuck     -> ? -> @builder.fix");
const result = pass("land owns question", call("land_with_builder", build, landPolicy));
assert.ok(result.questions.some(q => q.target.to === "builder" && q.target.input === "fix"));
pass("try_once retains blocked ending", call("try_once", build));

// Two project policies, the same builder contract.
const why = buildSteps.research.events.stuck;
const notes = buildSteps.research.inputs.fix;
const planFields = buildSteps.research.events.ready;
const policySteps = {
  ...reserveSteps,
  select_plan: {
    name: "select_plan", folder, args: {},
    inputs: { select: brief, save: planFields, fix: notes },
    events: {
      ready: planFields,
      missing: { ...brief, ...why },
      blocked: why,
      repair: { ...planFields, ...notes },
    },
  },
  implement: {
    ...buildSteps.implement,
    inputs: { ...buildSteps.implement.inputs, fix: { ...planFields, ...notes } },
  },
};
const commonPolicy = reservedText
  .replace("use read_ticket, reserve, research", "use read_ticket, reserve, select_plan, research")
  .replace("inputs fix researcher.fix", "inputs fix plans.fix")
  .replace("research --by $by as researcher", "select_plan as plans\nresearch --by @scribe as researcher")
  .replace("@slot: held -> @researcher.study", "@slot: held -> @plans.select")
  .replace("@researcher: ready -> @writer.write",
    "@researcher: ready -> @plans.save\n@plans: ready -> @writer.write\n@plans: repair -> @writer.fix\n@plans: blocked -> stuck { why: why }");
const generateWhenMissing = commonPolicy.replace("@plans: blocked -> stuck { why: why }",
  "@plans: missing -> @researcher.study max 1 then -> stuck { why: why }\n@plans: blocked -> stuck { why: why }");
const preparedOnly = commonPolicy
  .replace(", research,", ",")
  .replace("research --by @scribe as researcher\n", "")
  .replace("@researcher: ready -> @plans.save\n", "")
  .replace("@researcher: stuck -> stuck { why: why }\n", "")
  .replace("@plans: blocked -> stuck { why: why }",
    "@plans: missing -> stuck { why: why }\n@plans: blocked -> stuck { why: why }");

for (const [label, text] of [["generate on absence", generateWhenMissing], ["prepared only", preparedOnly]]) {
  const result = pass(label, makeBuild(text, policySteps));
  assert.deepEqual(result.visible.inputs, build.visible.inputs);
  assert.deepEqual(result.visible.events, build.visible.events);
  assert.deepEqual(result.visible.args, build.visible.args);
  assert.equal(result.data.steps.some(step => step.program === "research"), label === "generate on absence");
  assert.equal(result.data.edges.filter(edge => edge.from === "plans" && edge.event === "repair").length, 1);
  const repair = result.data.edges.find(edge => edge.from === "plans" && edge.event === "repair");
  assert.equal(repair.target.to, "writer");
  assert.equal(repair.target.input, "fix");
  const missing = result.data.edges.find(edge => edge.from === "plans" && edge.event === "missing");
  assert.equal(missing.target._tag, label === "generate on absence" ? "send" : "emit");
  if (label === "generate on absence") {
    assert.equal(missing.target.to, "researcher");
    assert.equal(result.data.steps.find(step => step.name === "researcher").args.by, "@scribe");
  }
  pass(label + " in land", call("land_with_builder", result));
  pass(label + " in try_once", call("try_once", result));
}
const lostNotes = { ...policySteps, select_plan: {
  ...policySteps.select_plan,
  events: { ...policySteps.select_plan.events, repair: planFields },
} };
fail("prepared only: fix without notes", makeBuild(preparedOnly, lostNotes), "edge-does-not-fit");

// Later choice: land orchestrates; build never hires a planner.
const chosenPlan = { ...brief, ...planFields };
const startMode = { kind: "start-mode" };
const planWork = {
  name: "plan_work", folder,
  args: { ticket: build.visible.args.ticket, by: build.visible.args.by, start: startMode },
  inputs: { prepare: brief, answer: { answer: { kind: "text" } } },
  events: {
    ready: chosenPlan, blocked: why,
    asks: { question: { kind: "text" } },
  },
};
const planText = `
from /packs/fabrika use plan_work
args --ticket plan_work.ticket
     --by plan_work.by
     --start plan_work.start = standalone
inputs prepare worker.prepare
       answer worker.answer
outputs ready { brief, plan }
        blocked { why }

plan_work --ticket $ticket --by $by --start $start as worker
@worker: ready -> ready!
@worker: blocked -> blocked!
@worker: asks -> ? -> @worker.answer
`;
const planned = pass("standalone plan", compile("plan", planText, { plan_work: planWork }, { ...ticket, by: "@scribe" }));
assert.equal(planned.visible.args.by.kind, "agent");
assert.equal(planned.data.steps[0].args.by, "@scribe");
assert.equal(planned.data.steps[0].args.start, "standalone");

const stagedBuild = {
  ...build.visible, folder,
  args: { ...build.visible.args, start: startMode },
  optional: ["start"],
  inputs: { ...build.visible.inputs, prepare: chosenPlan },
};
const selector = {
  name: "choose_plan", folder, args: {},
  inputs: { select: brief },
  events: { ready: chosenPlan, missing: brief, blocked: why },
};
const separated = { ...pack, reserve: reserveSteps.reserve, choose_plan: selector,
  plan: { ...planned.visible, folder }, build: stagedBuild };
const landWithPlan = source("land_with_builder")
  .replace("use build, ci, review, deliver",
    "use read_ticket, reserve, choose_plan, plan, build, ci, review, deliver")
  .replace("inputs fix builder.fix", "inputs fix builder.fix\n       answer planner.answer")
  .replace("build --ticket $ticket --by $builder as builder",
    "read_ticket --ticket $ticket as lookup\nreserve --work land as slot\nchoose_plan as selection\nplan --ticket $ticket --by @scribe --start on_request as planner\nbuild --ticket $ticket --by $builder --start on_request as builder")
  .replace("@builder: pushed", `@lookup: found -> @slot.take
@lookup: missing -> stopped!
@slot: held -> @selection.select
@slot: busy -> stopped!
@slot: failed -> stopped!
@selection: ready -> @builder.prepare
@selection: missing -> @planner.prepare
@selection: blocked -> stopped!
@planner: ready -> @builder.prepare
@planner: blocked -> stopped!
@builder: pushed`);
const stagedLand = pass("land with gated plan and builder", compile("land", landWithPlan, separated, landArgs));
assert.ok(stagedLand.questions.some(q => q.target.input === "answer" && q.routes.some(r =>
  r.name === "answer" && r.hops.length === 2)));
pass("try_once with prepared-only build", compile("try_once", source("try_once"), separated, tryArgs));
const agentFor = name => stagedLand.data.steps.find(step => step.name === name).args.by;
assert.deepEqual(["planner", "builder", "reviewer"].map(agentFor), ["@scribe", "@forge", "@scout"]);

const checkAfter = readFileSync(new URL("../../landing/check_after_land.fab", import.meta.url), "utf8")
  .replace("inputs fix t7.fix", "inputs fix t7.fix\noutputs done {}\n        stopped {}");
const wrappedLand = { ...pack, land: { ...stagedLand.visible, folder: "." } };
fail("check after land lacks plan answer", compile("check_after_land", checkAfter, wrappedLand, {}),
  "question-without-answer");
const wrapper = pass("check after land forwards plan answer", compile("check_after_land",
  checkAfter.replace("inputs fix t7.fix", "inputs fix t7.fix\n       answer t7.answer"), wrappedLand, {}));
assert.ok(wrapper.questions.some(q => q.target.input === "answer" && q.routes.some(r =>
  r.name === "answer" && r.hops.length === 3)));
fail("plan ready cannot fill builder fix",
  compile("land", landWithPlan.replace("@planner: ready -> @builder.prepare",
    "@planner: ready -> @builder.fix"), separated, landArgs),
  "edge-does-not-fit");

const noGates = landWithPlan.replaceAll(" --start on_request", "");
const race = pass("startup race also passes old checker", compile("land", noGates, separated, landArgs));
assert.equal(race.data.steps.find(s => s.name === "planner").args.start, undefined);

fail("plan question not exposed", compile("land", landWithPlan.replace("       answer planner.answer\n", ""), separated, landArgs),
  "question-without-answer");
fail("plan answer wrongly mapped to builder fix",
  compile("land", landWithPlan.replace("answer planner.answer", "answer builder.fix"), separated, landArgs),
  "question-without-answer");
fail("stuck notes sent as planner answer",
  compile("land", landWithPlan.replace("@builder: stuck     -> @builder.fix { notes: why }",
    "@builder: stuck     -> @planner.answer { notes: why }"), separated, landArgs),
  "edge-does-not-fit");
const misrouted = pass("renaming why to answer passes old checker",
  compile("land", landWithPlan.replace("@builder: stuck     -> @builder.fix { notes: why }",
    "@builder: stuck     -> @planner.answer { answer: why }"), separated, landArgs));
assert.equal(misrouted.data.edges.find(e => e.from === "builder" && e.event === "stuck").target.input, "answer");
JS
node plan-check.mjs
```

## Limits

These checks use the old compiler and its experimental declarations. They do not prove the current parser, plan payload validation, the result of research, the behavior of an approval step or a restart. The extra plan argument on the researcher tests how callers handle a new required argument. The change to landing's stuck route removes its automatic builder-stuck retry, which is a caller policy change. It does not establish that a waiting question is useful when the builder never obtained a brief. The [paid-turn decision](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) would refuse that early fix. The [replay trial](./plan-before-build-replay.md) and [owner question trial](./plan-before-build-question.md) check what happens to stale and incomplete plans. No production code changed.
