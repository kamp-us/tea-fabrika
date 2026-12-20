---
summary: Check whether two build callers can bind different plan readers while preserving the existing builder arguments, inputs and events.
---

# Binding the plan reader

[The scoped actor decision](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) lets a caller supply an actor to one child and its descendants. Consider that approach to [planning before build](https://github.com/kamp-us/tea-fabrika/issues/3787), instead of adding a public builder start input. It differs from the gated arguments in [the earlier trial](./plan-before-build-callers.md).

Here is a sketch of the relevant lines in landing. The names and new operation contracts are examples.

```fab
select_plan as selected
build --ticket $ticket --by $builder with { chosen_plan: @selected } as builder

@slot: held -> @selected.select
@selected: needs_plan -> @planner.prepare
@planner: ready -> @selected.accept
```

A private step inside build declares a read operation on `chosen_plan`. It requests the accepted plan using the reserved brief. The selected actor can accept the planner's result and answer the waiting request when that result is ready and verified. The builder's read does not trigger a paid planner. For the single try, the caller can supply a local actor that reads only a prepared plan. Each caller supplies its own actor, so there is no need for a shared project service for these two compositions. A direct, unbound invocation of build would still need a project actor under the approved scope rules. A default local provider for a role is an open design question.

Two checks are separate. The old checker compiles a concrete plan reader inside build, with the same public args, inputs, events and endings as the existing builder. The [historic requirement experiment](https://github.com/kamp-us/tea-fabrika/blob/5f9fee52286b0611c0495ecb134877ec6b0b57d8/kalfa/program/prototype/flow-run/calls/ordinary/scope/requirements.test.mjs) separately checks the read operation against a supplied actor. It does not parse `with`. We reuse its original `errors`, `supply` and `wrap` functions.

- Both concrete source declarations fit the builder, with 13 edges each. The unchanged landing and try-once texts compile with that builder. Neither concrete builder has a researcher.
- The scope checks pass for both a selected source and a prepared-only source. Missing read, wrong plan type and missing binding fail. Supplying both local sources needs no project actor. Supplying only one leaves its sibling's requirement intact.
- The old checker refuses a selector exposing its additional `needs_plan` event directly to the builder. The operation-specific view is a fixture here. The newer role decision describes a declared operation with the required fields and answers. It still needs an implementation to isolate the builder's read result from unrelated selector events.

A reservation establishes who may work. It is not a plan. All initialized steps are unpaid. Before a turn, the runtime must connect the selected plan, accepted brief and request to that same reservation and current job, as [the reservation decision](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) requires. A reply from the wrong job, a blocked plan or a builder that starts immediately must not admit a turn. The selected actor can wait for work, but this experiment does not test a wait, a restart, permission, classification of absence, or any agent call. It establishes neither final catalog nor final syntax spelling. No new public builder.start or plan argument is used.

## Run the comparison

Use Node 26.13.0 and the Git object linked above, from a checkout. The archived prototype and the appended tests live in a temporary directory.

```sh
trial_dir=$(mktemp -d)
git archive 5f9fee52286b0611c0495ecb134877ec6b0b57d8 kalfa/program/prototype/flow-run |
  tar -x -C "$trial_dir"
cd "$trial_dir/kalfa/program/prototype/flow-run/calls/ordinary/scope"
node --test boundary.test.mjs requirements.test.mjs
cat >> requirements.test.mjs <<'JS'
// Plan source: use the existing scoped requirement test, not a new checker.
import { buildSteps, leaves } from "../programs.ts";
import { landArgs } from "../../../landing/programs.ts";
const ticketArgs = { ticket: "7" };
const buildArgs = { ...ticketArgs, by: "@forge" };
const tryArgs = { ...ticketArgs, builder: "@forge" };
const upstream = name => readFileSync(new URL("../" + name + ".fab", import.meta.url), "utf8");
const checked = (name, source, programs, args, services = { github: {} }) => {
  const result = compileEndings(name, source, programs, args, services);
  assert.deepEqual(result.diagnostics, []);
  return result;
};
const ticketRead = checked("read_ticket", upstream("read_ticket"), leaves, ticketArgs);
const pack = { ...leaves, read_ticket: { ...ticketRead.visible, folder } };
const oldBuild = checked("build", upstream("build"), { ...pack, ...buildSteps }, buildArgs);
const brief = buildSteps.research.inputs.study;
const plan = buildSteps.research.events.ready;
const why = buildSteps.research.events.stuck;
const notes = buildSteps.research.inputs.fix;
const prepared = { name: "listener", folder, args: {}, inputs: { read: brief },
  events: { ready: plan, failed: why } };
const selected = { ...prepared, inputs: { ...prepared.inputs, accept: plan } };
const reserve = { name: "reserve", folder, args: { work: F.text },
  inputs: { take: brief }, events: { held: brief, busy: why, failed: why } };
const writer = { ...buildSteps.implement, inputs: { ...buildSteps.implement.inputs, fix: notes } };
const registry = { ...pack, ...buildSteps, reserve, implement: writer };
const builderText = upstream("build")
  .replace("read_ticket, research", "read_ticket, reserve, listener")
  .replace("inputs fix researcher.fix", "inputs fix writer.fix")
  .replace("research --by $by as researcher", "reserve --work land as slot\nlistener as chosen")
  .replace("@lookup: found     -> @researcher.study",
    "@lookup: found -> @slot.take\n@slot: held -> @chosen.read\n@slot: busy -> stuck { why: why }\n@slot: failed -> stuck { why: why }")
  .replace("@researcher: ready -> @writer.write", "@chosen: ready -> @writer.write")
  .replace("@researcher: stuck -> stuck { why: why }", "@chosen: failed -> stuck { why: why }");

test("both callers accept build with either concrete source and the old public contract", () => {
  for (const provider of [selected, prepared]) {
    const builder = checked("build", builderText, { ...registry, listener: provider }, buildArgs);
    for (const key of ["args", "inputs", "events", "finals"])
      assert.deepEqual(builder.visible[key], oldBuild.visible[key]);
    assert.equal(builder.data.steps.some(s => s.program === "research"), false);
    const nested = { ...pack, build: { ...builder.visible, folder } };
    checked("land", upstream("land_with_builder"), nested, landArgs);
    checked("try_once", upstream("try_once"), nested, tryArgs);
    console.log("concrete source:", Object.keys(provider.inputs).join(", "), "builder:", builder.data.edges.length, "edges");
  }
});

// Retained use, with the same read and ready/failed routes as builder.
// This is a concrete view of that one operation, not the whole selector.
const planRead = parse(`
from /packs/fabrika use pickup, listener, consumer
args --request pickup.request
pickup --request $request as start
listener as chosen
consumer as consume
@start: held -> @chosen.read
@chosen: ready -> @consume.write
@chosen: failed -> @consume.fail
`);
const rolesForRead = {
  pickup: { name: "pickup", folder, args: { request: F.text }, inputs: {}, events: { held: brief } },
  consumer: { name: "consumer", folder, args: {}, inputs: { write: plan, fail: why }, events: {} },
};
const needed = { requirements: [{ key: "chosen_plan", path: "build", script: planRead, roles: rolesForRead }] };
test("scope checks selected and prepared sources, rejects missing or wrong providers", () => {
  assert.deepEqual(errors(needed, { chosen_plan: selected }), []);
  assert.deepEqual(errors(needed, { chosen_plan: prepared }), []);
  assert.deepEqual(errors(needed, {}), ["build: missing chosen_plan"]);
  const wrong = { ...selected, inputs: { accept: plan } };
  assert.deepEqual(errors(needed, { chosen_plan: wrong }), ["build: unknown-input"]);
  assert.throws(() => supply(needed, "chosen_plan", wrong), /unknown-input/);
  const local = supply(needed, "chosen_plan", selected);
  assert.deepEqual(errors(local, {}), []);
  const wrongPlan = { ...selected, events: { ...selected.events, ready: brief } };
  assert.deepEqual(errors(needed, { chosen_plan: wrongPlan }), ["build: edge-does-not-fit"]);
  const wholeSelector = { ...selected, events: { ...selected.events, needs_plan: brief } };
  assert.deepEqual(errors(needed, { chosen_plan: wholeSelector }), ["build: event-without-line"]);
  const localPrepared = supply(needed, "chosen_plan", prepared);
  assert.deepEqual(errors(wrap("project", [local, localPrepared]), {}), []);
  const sibling = wrap("try_once", [needed]);
  assert.deepEqual(errors(wrap("project", [local, sibling]), {}), ["project/try_once/build: missing chosen_plan"]);
  assert.deepEqual(errors(wrap("project", [local, sibling]), { chosen_plan: prepared }), []);
});
JS
node --test requirements.test.mjs
```

All four boundary tests and six original requirement tests passed. The appended run passed all eight cases, including the two new tests. The assertions use the actual old route checker and the existing scope model. No production code changed.
