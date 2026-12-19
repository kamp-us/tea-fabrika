import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { check, empty } from "../../../data.ts";
import { F, sameField } from "../../../declare.ts";
import { parse, resolve } from "../../../parse.ts";
import { folder, leaves } from "../programs.ts";

export const source = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const tracker = parse(source("tracker"));
const answer = {
  ticket: F.ticket,
  question: { kind: "question-id" },
  member: { kind: "linked-member" },
  notes: F.text,
};
const checkAnswer = {
  name: "check_answer",
  folder,
  args: {},
  inputs: { check: answer },
  events: {},
};
const provider = { ...leaves.sync_issue, events: { ...leaves.sync_issue.events, answer } };

// Two adapters declare the same public protocol and different startup arguments.
export const github = { ...provider, name: "github_issues", args: { repo: F.text } };
export const linear = structuredClone({
  ...provider,
  name: "linear_issues",
  args: { team: F.text },
});
export const ledger = {
  ...provider,
  name: "ledger_issues",
  args: {},
  inputs: {
    ...provider.inputs,
    reply: { ticket: answer.ticket, question: answer.question, notes: answer.notes },
  },
};
const installed = {
  ledger_issues: ledger,
  github_issues: github,
  linear_issues: linear,
  tracker: { name: "tracker", folder },
};

function imported(uses, registry) {
  const env = new Map();
  for (const use of uses)
    for (const name of use.names) {
      assert.ok(
        Object.hasOwn(registry, name) && registry[name].folder === use.folder,
        "unknown import " + name,
      );
      assert.ok(!env.has(name), "duplicate import " + name);
      env.set(name, registry[name]);
    }
  return Object.fromEntries(env);
}

// Only the two forms shown in start files. A quoted step is decoded to data,
// never executed as a shell command. No interpolation or nested quotation here.
function step(line, scope) {
  assert.match(line, /^\w+(?: --\w+ [\w./-]+)* as \w+$/u);
  const parsed = parse(line);
  const item = parsed.steps[0];
  assert.ok(item && Object.hasOwn(scope, item.program), "unavailable program " + line);
  const diagnostics = check({ ...empty, steps: [item] }, scope, { file: false });
  if (diagnostics.length) throw Error(diagnostics[0].code);
  return {
    program: item.program,
    args: item.args,
    name: item.name,
    declaration: scope[item.program],
  };
}

function validate(view) {
  // A goal of this role is to keep accepting work. A final synced event would
  // end it after one update. Also catch an adapter that accepts an empty apply:
  // a checker that drops extra fields can otherwise throw the whole update away.
  if (Object.keys(view.finals ?? {}).length || Object.keys(view.outputs ?? {}).length)
    throw Error("provider must stay live");
  const fields = view.inputs.apply;
  if (!sameField(provider.inputs.apply.update, fields?.update))
    throw Error("expected apply with update");
}

// This proposed binding sits between the existing parser and data checker.
// For a live actor, use its pinned declaration, never a new installation's.
// The same tracker file and the same checker serve both forms.
export function bind(start, { registry = installed, running = new Map() } = {}) {
  const imports = start.split("\n").filter((line) => line.startsWith("from "));
  const scope = imported(parse(imports.join("\n")).uses, registry);
  assert.ok(Object.hasOwn(scope, "tracker"), "missing tracker");
  const lines = start.split("\n").filter((line) => line.trim() && !line.startsWith("from "));
  const launch = lines.pop()?.match(/^summon tracker --provider (?:"([^"]+)"|@(\w+)) as (\w+)$/u);
  assert.ok(launch, "expected tracker with a quoted step or actor");
  const [, quoted, ref, name] = launch;
  const project = new Map();
  for (const line of lines) {
    assert.ok(line.startsWith("summon "), "expected summon");
    const declaration = step(line.slice(7), scope);
    assert.ok(!project.has(declaration.name), "duplicate project name");
    const live = running.get(declaration.name);
    project.set(
      declaration.name,
      live ?? { ...declaration, id: "root/" + declaration.name + "/1" },
    );
  }
  assert.ok(!project.has(name), "duplicate project name");
  const actor = quoted ? step(quoted + " as issues", scope) : project.get(ref);
  assert.ok(actor, "unknown actor @" + ref);
  const declaration = actor.declaration;
  const local = imported(tracker.uses, { ...leaves, check_answer: checkAnswer });
  // Its startup args are already checked at the point of creation. Only
  // expose the input and event schema to the arrows of the caller.
  const role = tracker.steps.find((s) => s.program === "$provider");
  assert.ok(role && Object.keys(role.args).length === 0);
  const programs = { ...local, $provider: { ...declaration, args: {} } };
  const graph = resolve(tracker, { provider: ref ?? quoted }, programs);
  const diagnostics = check(graph, programs, { file: true });
  if (diagnostics.length) throw Error(diagnostics.map((d) => d.code + " " + d.message).join("\n"));
  validate(declaration);
  assert.equal(graph.calls.length, 0);
  const binding = quoted
    ? { kind: "start", program: actor.program, args: actor.args }
    : { kind: "attach", id: actor.id };
  return { graph, binding, role: role.name, project, actor };
}
