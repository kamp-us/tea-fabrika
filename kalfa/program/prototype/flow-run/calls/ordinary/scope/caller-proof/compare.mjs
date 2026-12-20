// Throwaway #3764 comparison. Can a new review watch break two unchanged callers?
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { Effect, Result, Schema } from "effect";

import { runner } from "../native/bindings.mjs";
import { check } from "../native/effect/connect.ts";
import { Ready, watchReviews } from "../native/effect/declaration.ts";
import { after, before, watchPushes } from "./declaration.ts";

const original = pathToFileURL(process.argv[2] + "/");
const { compileEndings } = await import(new URL("calls/endings/compile.ts", original));
const { buildSteps, folder, leaves } = await import(
  new URL("calls/ordinary/programs.ts", original)
);
const { landArgs } = await import(new URL("landing/programs.ts", original));
const { parse } = await import(new URL("parse.ts", original));
const read = (name, base = original) => readFileSync(new URL(name + ".fab", base), "utf8");
const ordinary = (name) => read("calls/ordinary/" + name);
const copy = (data) => JSON.parse(JSON.stringify(data));
const ticket = { ticket: "7" };
const callers = { land_with_builder: landArgs, try_once: { ...ticket, builder: "@forge" } };

// The old checker needs names while compiling. No listener is consulted until admission.
function compile(name, text, programs, args = {}) {
  const result = compileEndings(name, text, programs, args, { github: {}, changes: {} });
  assert.deepEqual(result.diagnostics, []);
  return result;
}

// The old compiler uses named fields. This bridge covers just the primitive fields here.
const fields = (doc) =>
  Object.fromEntries(
    Object.entries(doc.schema.properties).map(([name, field]) => [name, { kind: field.type }]),
  );
const ready = fields(Schema.toJsonSchemaDocument(Ready));
const catalog = [watchPushes.requirement, watchReviews.requirement];
const operations = new Map(catalog.map((need) => [need.operation, need]));

function script(reviews) {
  const full = read("changerequest", import.meta.url);
  const source = reviews ? full : full.replace(/^.*review.*$/gmu, "");
  const [role] = parse(source).requires;
  // The old compiler only allows arrows to steps. Use the earlier scope experiment's
  // stand-in during compilation. The actual borrowed listener is checked separately.
  const body = source
    .replace("use @" + role, "listener as " + role)
    .replace("use begin_watch", "use listener, begin_watch");
  const observed = Object.fromEntries(catalog.map((op) => [op.event, fields(op.result)]));
  const compiled = compile("changerequest", body, {
    begin_watch: { args: {}, inputs: { ready }, events: { ready } },
    listener: {
      args: {},
      inputs: Object.fromEntries(catalog.map((op) => [op.operation, fields(op.input)])),
      events: reviews ? observed : { pushed: observed.pushed },
    },
    record_change: { args: {}, inputs: observed, events: {} },
  });
  const uses = compiled.data.edges
    .filter(({ target }) => target.to === role)
    .map(({ target }) => ({ ...operations.get(target.input), role }));
  return child(compiled.visible, uses);
}

function child(surface, manifest) {
  if (!Array.isArray(manifest)) throw Error("unknown requirements");
  const needs = [...new Set(manifest.map((use) => use.role))];
  const deps = manifest.map((need) => ({ path: [surface.name], need }));
  return { ...surface, folder, needs, deps };
}

// For this fixture the TypeScript adapter takes one Ready input and emits no public answer.
const input = { name: "changerequest", args: {}, inputs: { ready }, events: {}, finals: {} };
const native = ({ manifest }) => child(input, manifest);

// Read the actual steps at every level. Carry each use through its own path.
function compose(name, body, programs, args) {
  const { visible, data } = compile(name, body, programs, args);
  const deps = data.steps.flatMap(({ program }) => {
    const uses = programs[program].deps;
    if (!Array.isArray(uses)) throw Error("unknown requirements for " + program);
    return uses.map(({ path, need }) => ({ path: [name, ...path], need }));
  });
  return { ...visible, folder, deps };
}

const withoutOuter = (name) => ordinary(name).replace("use @github", "");
const noActors = Object.fromEntries(
  Object.entries({ ...leaves, ...buildSteps }).map(([name, leaf]) => [name, { ...leaf, deps: [] }]),
);
const readTicket = compose("read_ticket", ordinary("read_ticket"), noActors, ticket);
assert.deepEqual(readTicket.needs, []);
assert.deepEqual(Object.keys(readTicket.finals), ["found", "missing"]);
const buildArgs = { ...ticket, by: "@forge" };
const packSteps = { ...noActors, read_ticket: readTicket };
const originalBuild = compile("build", ordinary("build"), packSteps, buildArgs);
const originalSteps = { ...noActors, build: { ...originalBuild.visible, folder } };

function pack(changerequest) {
  const publish = {
    ...noActors.push,
    name: "publish",
    events: { ...buildSteps.push.events, opened: ready },
  };
  const push = compose("push", read("push", import.meta.url), { publish, changerequest }, ticket);
  const build = compose("build", withoutOuter("build"), { ...packSteps, push }, buildArgs);
  assert.deepEqual(surface(push), surface(buildSteps.push));
  assert.deepEqual(surface(build), surface(originalBuild.visible));
  const programs = { ...noActors, build };
  const result = { read_ticket: readTicket, changerequest, push, build };
  for (const [name, args] of Object.entries(callers)) {
    const caller = compose(name, withoutOuter(name), programs, args);
    result[name] = caller;
    const original = compile(name, ordinary(name), originalSteps, args);
    assert.deepEqual(surface(original.visible), surface(caller));
    assert.deepEqual(original.visible.needs, ["github"]);
    const repeat = ordinary(name).replace("use @github", "use @changes");
    assert.deepEqual(compose(name, repeat, programs, args), caller);
    for (const local of ["github", "changes"]) {
      const shadow = withoutOuter(name)
        .replace("ci as ci", "ci as " + local)
        .replaceAll("@ci", "@" + local);
      assert.deepEqual(compose(name, shadow, programs, args).deps, caller.deps);
      const missing = compileEndings(name, shadow, programs, args, {});
      assert.deepEqual(
        missing.diagnostics.map((error) => error.message),
        ["step builder needs @changes"],
      );
    }
  }
  return result;
}

function help({ needs }) {
  return needs;
}
function deps({ deps }) {
  return copy(deps);
}
function surface({ args, inputs, events, finals = {} }) {
  return copy({ args, inputs, events, finals });
}
const versions = {
  script: [pack(script(false)), pack(script(true))],
  native: [pack(native(before)), pack(native(after))],
};
for (const name of Object.keys(versions.script[0])) {
  for (const [index, program] of versions.script.entries()) {
    const other = versions.native[index][name];
    assert.deepEqual(surface(program[name]), surface(versions.script[0][name]));
    assert.deepEqual(surface(other), surface(program[name]));
    assert.deepEqual(help(other), help(program[name]));
    assert.deepEqual(deps(other), deps(program[name]));
  }
}
assert.throws(() => native({}), /unknown requirements/);
const {
  positionals: [command],
  values,
} = parseArgs({
  args: process.argv.slice(3),
  allowPositionals: true,
  options: { program: { type: "string" } },
});
if (command) {
  const inspect = { help, deps }[command];
  assert.ok(
    (command === "help" || command === "deps") && Object.hasOwn(versions.script[0], values.program),
  );
  const [first, second] = versions.script.map((programs) => inspect(programs[values.program]));
  console.log(JSON.stringify({ program: values.program, before: first, after: second }, null, 2));
  process.exit(0);
}

const offer = ({ role: _role, ...operation }) => operation;
const [pushes, reviews] = catalog.map(offer);
const github = { name: "github", offers: [pushes, reviews] };
const sandbox = { ...github, name: "sandbox" };
const old = { name: "github", offers: [pushes] };
const clock = { name: "github", offers: [{ operation: "tick" }] };
const badSandbox = { name: "sandbox", offers: [pushes] };

// "with" is a normalized choice on one call. Check the whole set before entering work.
function start(calls, project, enter) {
  const routes = [];
  for (const { program, supply } of calls) {
    const selected = new Map(Object.entries({ ...project, ...supply }));
    for (const { path, need } of deps(program)) {
      const result = Effect.runSync(Effect.result(check([need], selected)));
      if (Result.isFailure(result)) return [path.join("/"), need.operation, result.failure.reason];
      routes.push({ target: result.success.get(need.role), operation: need.operation });
    }
  }
  return enter(routes);
}

let rejected = 0;
let entered = 0;
function refuse(calls, listener, expected) {
  const attempted = start(calls, listener ? { changes: listener } : {}, enter);
  assert.deepEqual(attempted, expected);
  assert.equal(entered, 0);
  rejected++;
}

for (const [language, [first, second]] of Object.entries(versions)) {
  for (const name of Object.keys(callers)) {
    const path = name + "/build/push/changerequest";
    const call = { program: second[name] };
    assert.deepEqual(help(first[name]), ["changes"]);
    assert.deepEqual(help(call.program), ["changes"]);
    const list = (program) => deps(program).map(({ need }) => need.operation);
    assert.deepEqual(list(first[name]), ["watch"]);
    assert.deepEqual(list(call.program), ["watch", "watch_reviews"]);
    refuse([call], undefined, [path, "watch", "missing listener"]);
    refuse([call], clock, [path, "watch", "incompatible listener"]);
    const noReviews = [path, "watch_reviews", "incompatible listener"];
    refuse([call], old, noReviews);
    refuse([{ ...call, supply: { changes: badSandbox } }], github, noReviews);
    console.log(language, "help --program", name, help(call.program));
    console.log(
      language,
      "deps --program",
      name,
      path,
      list(first[name]),
      "->",
      list(call.program),
    );
    console.log("Push-only listener refused at", path, "watch_reviews. Starts", entered);
  }
  const trial = { program: second.land_with_builder, supply: { changes: sandbox } };
  const normal = { program: second.try_once };
  refuse([trial, normal], old, [
    "try_once/build/push/changerequest",
    "watch_reviews",
    "incompatible listener",
  ]);
}

console.log(rejected, "refusals before loading the example handler. Starts", entered);
function enter(routes) {
  entered++;
  return routes.map(({ target }) => target);
}
for (const [first, second] of Object.values(versions)) {
  const accept = (calls, project, expected) =>
    assert.deepEqual(start(calls, project, enter), expected);
  accept([{ program: readTicket }], {}, []);
  for (const name of Object.keys(callers)) {
    accept([{ program: first[name] }], { changes: old }, ["github"]);
    accept([{ program: second[name] }], { changes: github }, ["github", "github"]);
    const trial = { program: second[name], supply: { changes: sandbox } };
    accept([trial], {}, ["sandbox", "sandbox"]);
    accept([trial, { program: second[name] }], { changes: github }, [
      "sandbox",
      "sandbox",
      "github",
      "github",
    ]);
  }
}
console.log(entered, "accepted cases. read_ticket needs no listener.");

// The memory runner checks the selected recipient even when both are permitted.
const shape = { operation: "watch_reviews", fields: { request: "number" } };
const host = runner(
  new Map([
    ["github", [shape]],
    ["sandbox", [shape]],
  ]),
  () => true,
);
function deliver(routes) {
  const handler = fileURLToPath(new URL("./handler.ts", import.meta.url));
  const packets = JSON.parse(execFileSync(process.execPath, [handler], { encoding: "utf8" }));
  assert.deepEqual(
    packets.map(({ operation }) => operation),
    ["watch", "watch", "watch_reviews"],
  );
  const { role, operation, body } = packets[2];
  const choices = routes.filter((route) => route.operation === operation);
  assert.deepEqual(
    choices.map(({ target }) => target),
    ["sandbox", "github"],
  );
  for (const selected of choices) {
    const plan = new Map([[role, { target: selected.target, shape }]]);
    const step = host.open(plan, ["Ada"]);
    for (const target of ["github", "sandbox"]) {
      const decision = host.compare(step, {
        via: step.uses[role],
        target,
        operation,
        fields: body,
      });
      assert.equal(decision.permission, true);
      assert.equal(decision.bound, target === selected.target);
    }
  }
  return choices.length;
}
const [, updated] = versions.native;
const trial = { program: updated.land_with_builder, supply: { changes: sandbox } };
const normal = { program: updated.try_once };
const decision = start([trial, normal], { changes: github }, deliver);
assert.equal(decision, 2);
console.log("Each review request can go only to its selected listener.");
