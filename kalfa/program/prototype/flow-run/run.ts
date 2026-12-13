// PROTOTYPE, throwaway, never merged. The scripted runs of `land.fab`, each printed as a trace.
// Run from kalfa/program: node prototype/flow-run/run.ts        (one run: node prototype/flow-run/run.ts restart)
import { readFileSync } from "node:fs";
import { Effect, Layer, Option } from "effect";
import { Journal, Process } from "../../src/index.ts";
import { SupervisorMemory } from "../../src/SupervisorMemory.ts";
import { check, type Declarations, worstCase, worstCaseBySearch } from "./data.ts";
import { Heard, Started, say, trace } from "./declare.ts";
import { Build, build, Ci, ci, Merge, merge, planLayer, Review, review } from "./fakes.ts";
import { AddEdge, AddStep, declarationsOf, makeFlow, type Registry, resetFaults, scriptDeclaration } from "./flow.ts";
import { ParseError, parse, resolve } from "./parse.ts";

const registry: Registry = {
  declarations: { build: Build, ci: Ci, review: Review, merge: Merge } as Declarations,
  programs: { build, ci, review, merge },
  scripts: {
    land: readFileSync(new URL("./land.fab", import.meta.url), "utf8"),
    both: readFileSync(new URL("./both.fab", import.meta.url), "utf8"),
  },
};
const flow = makeFlow(registry);

const ROOM = "land-7";
let sends = 0;
const id = () => `app-${++sends}`;

// ── exec: one line in, one input onward ─────────────────────────────────────

/** What fabsh makes of one line: nothing to send and why, or the one input and the process it goes to. */
type Read =
  | { readonly _tag: "refused"; readonly why: string }
  | { readonly _tag: "send"; readonly to: string; readonly message: unknown; readonly notes: ReadonlyArray<string> };

/** fabsh's own check of a line. Plain code: no process is touched here. */
const read = (line: string): Read => {
  const typed = /^@([\w/-]+)\s+(\w+)((?:\s+--\w+\s+(?:"[^"]*"|\S+))*)$/u.exec(line);
  if (typed !== null) {
    const fields = Object.fromEntries([...typed[3]!.matchAll(/--(\w+)\s+(?:"([^"]*)"|(\S+))/gu)].map((m) => [m[1]!, m[2] ?? m[3]!]));
    return { _tag: "send", to: `${ROOM}/${typed[1]}`, message: { _tag: typed[2], ...fields }, notes: [] };
  }
  try {
    const script = parse(line);
    const step = script.steps[0];
    if (step === undefined) return { _tag: "send", to: ROOM, message: AddEdge.make({ edge: script.edges[0], line }), notes: [] };
    const text = registry.scripts[step.program];
    if (text === undefined && registry.declarations[step.program] === undefined) return { _tag: "refused", why: `no program ${step.program}` };
    if (text === undefined) return { _tag: "send", to: ROOM, message: AddStep.make({ step, line }), notes: [] };
    // `land --ticket 7 as t7` is short for `flow land.fab --ticket 7 as t7`: the file is read and checked whole.
    const data = resolve(parse(text), step.args, registry.declarations);
    const wrong = check(data, declarationsOf(registry, data), { file: true });
    if (wrong.length > 0) return { _tag: "refused", why: wrong.map((one) => `${one.code}: ${one.message}`).join("; ") };
    const worst = worstCase(data);
    const parts = worst.parts.map((part) => `${part.times} ${part.edge.from}:${part.edge.event}`).join(" + ");
    return { _tag: "send", to: ROOM, message: AddStep.make({ step, line }), notes: [`worst case: ${worst.total} sends through capped edges (${parts})`] };
  } catch (error) {
    if (error instanceof ParseError) return { _tag: "refused", why: error.message };
    throw error;
  }
};

/**
 * What `kalfa program fabsh exec --room land-7 "<line>"` would do with a line: check it, then send exactly one input
 * onward. A step or an edge goes to the room's flow, and a typed input goes to the named process. Who sent the line is
 * not carried: permissions are not part of this prototype.
 */
const exec = Effect.fn(function* (who: string, line: string) {
  yield* say(`${who.padEnd(9)}$ ${line}`);
  const process = yield* Process;
  const refuse = (why: string) => say(`          fabsh refuses the line, nothing is sent: ${why}`);
  const made = read(line);
  if (made._tag === "refused") return yield* refuse(made.why);
  for (const note of made.notes) yield* say(`          ${note}`);
  yield* process.send(Process.Name.make(made.to), made.message, { id: id() }).pipe(
    Effect.catchTag("NoProcess", () => refuse(`no process ${made.to}`)),
  );
});

// ── running one scenario ────────────────────────────────────────────────────

/** Waits until nothing has been added to the trace for a while: every process is at rest. */
const settle = Effect.gen(function* () {
  let last = -1;
  let calm = 0;
  for (let tries = 0; tries < 400 && calm < 4; tries += 1) {
    yield* Effect.sleep("10 millis");
    calm = trace.length === last ? calm + 1 : 0;
    last = trace.length;
  }
});

const count = (pattern: RegExp) => trace.filter((line) => pattern.test(line)).length;
const verdicts: Array<string> = [];
const expect = (label: string, held: boolean, kind: "law" | "gap" = "law") =>
  Effect.sync(() => {
    // A "gap" line is something the run shows that the design does not want, checked so the trace cannot drift.
    const line = `   ${kind === "gap" ? (held ? "GAP  " : "?????") : held ? "HELD " : "BROKE"} ${label}`;
    trace.push(line);
    verdicts.push(line);
  });

type Tools = { readonly exec: typeof exec; readonly settle: typeof settle; readonly process: Process["Service"] };

const scenario = (
  key: string,
  title: string,
  plan: Readonly<Record<string, ReadonlyArray<string>>>,
  body: (tools: Tools) => Effect.Effect<void, any, any>,
  faultPlan: Readonly<Record<string, number>> = {},
) => ({
  key,
  run: Effect.gen(function* () {
    trace.length = 0;
    resetFaults(faultPlan);
    const process = yield* Process;
    // The room's flow: the same program, started with no lines. It hears its steps, here only `t7`.
    yield* process.startChild(
      { name: Process.Name.make(ROOM), program: flow, args: { self: ROOM, data: { steps: [], edges: [] }, $as: ROOM, $listener: null } } as any,
      { id: id() },
    );
    yield* process.send(Process.Name.make(ROOM), Started.make({}), { id: id() });
    yield* body({ exec, settle, process });
    yield* settle;
    console.log(`\n══ ${title}`);
    console.log(`   the fakes play: ${JSON.stringify(plan)}${Object.keys(faultPlan).length === 0 ? "" : `   faults: ${JSON.stringify(faultPlan)}`}`);
    for (const line of trace) console.log(line);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(Process.layerMemory(), Journal.layerMemory, SupervisorMemory.layer, planLayer(plan))),
  ) as Effect.Effect<void>,
});

const land = ({ exec, settle }: Tools) => Effect.andThen(exec("ada", "land --ticket 7 as t7"), settle);

const scenarios = [
  scenario("happy", "1. The happy path", {}, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the flow ends done", count(/t7 +emits done/u) === 1);
      yield* expect("every step got exactly one input", count(/ got /u) === 3);
      yield* expect("the room prints t7's done as a hole", count(/· @t7: done -> \?/u) === 1);
      const alive = Option.isSome(yield* tools.process.whereis(Process.Name.make(`${ROOM}/t7`)));
      yield* expect("after done the flow's own process is still alive: a step cannot end its own process", alive, "gap");
    }),
  ),
  scenario("red-twice", "2. ci is red twice, then green", { ci: ["red", "red", "green"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the fix edge fired on each red", count(/-> builder\.fix .*cap [12] of 3/u) === 2);
      yield* expect("the red cap stands at 2 of 3 at the end", /ci:red 2\/3/u.test(trace.filter((l) => l.includes("caps:")).at(-1) ?? ""));
      yield* expect("the same edge [pushed -> ci.check] fired three times", count(/-> ci\.check/u) === 3);
    }),
  ),
  scenario("refill", "3. The reviewer's changes refill the ci cap", { ci: ["red", "red", "red", "green", "red", "red", "red", "green"], reviewer: ["changes", "approved"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the cap filled again when the reviewer asked for changes", count(/the cap of \[@ci: red.*is full again/u) === 1);
      yield* expect("six fixes came from red, three before the refill and three after", count(/-> builder\.fix \{ notes: 2 tests failed/u) === 6);
      yield* expect("the flow ends done", count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("red-four", "4. ci is red four times in a row", { ci: ["red", "red", "red", "red"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("three fixes, then the cap is used up", count(/-> builder\.fix/u) === 3 && count(/-> stopped!.*after its cap of 3 was used up/u) === 1);
      yield* expect("the flow ends stopped, and emits it once", count(/t7 +emits stopped/u) === 1);
      yield* expect("its four steps were ended", count(/^ {10}(builder|ci|reviewer|merger): ended$/u) === 4);
    }),
  ),
  scenario("hole", "5. The reviewer asks for changes three times: a hole, then a person fills it", { reviewer: ["changes", "changes", "changes", "approved"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("two fixes from changes, then the hole opens", count(/-> builder\.fix .*cap [12] of 2/u) === 2 && count(/· @reviewer: changes -> \?/u) === 1);
      yield* expect("the flow waits: no ending yet", count(/t7 +emits (done|stopped)/u) === 0);
      const before = count(/ got /u);
      // A copy of an event the flow already handled, as a resend after a dropped connection would hand it in.
      yield* tools.process.send(Process.Name.make(`${ROOM}/t7`), Heard.make({ from: "reviewer", seq: 3, event: "changes", fields: { head: "a3", notes: "rename the flag" } }), { id: id() });
      yield* tools.settle;
      yield* expect("a copy of the handled event was dropped: no second hole, nothing sent", count(/dropped: event #3 of reviewer was handled before/u) === 1 && count(/· @reviewer: changes -> \?/u) === 1 && count(/ got /u) === before);
      yield* tools.exec("ada", '@t7/builder fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the one input sent by hand reached the builder", count(/builder +got fix \{ notes: do what the review asked \}/u) === 1);
      yield* expect("the run went on to done", count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("conflict", "6. A merge conflict, and then a second one", { merger: ["conflict", "conflict"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("one fix from the first conflict", count(/-> builder\.fix .*notes: main moved.*cap 1 of 1/u) === 1);
      yield* expect("the second conflict ends the flow stopped, with the event's own why", count(/t7 +emits stopped \{ why: main moved under a2 \}/u) === 1);
    }),
  ),
  scenario("twice", "7. The same event twice: two real events with the same fields", { ci: ["green+green"], reviewer: ["changes", "changes"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("two green events with the same fields were two events: the reviewer got two checks", count(/reviewer +got check \{ head: a1 \}/u) === 2);
      yield* expect("two changes with the same notes were two events: two fixes", count(/-> builder\.fix .*cap [12] of 2/u) === 2);
      yield* expect("so the run forked: both commits reached the merge queue", count(/merger +got queue/u) === 2, "gap");
      yield* expect("the second merged came after done and was dropped", count(/dropped: the flow has ended done/u) === 1);
    }),
  ),
  scenario(
    "restart",
    "8. The flow's process dies in the middle of handling an event, and starts again",
    { ci: ["red", "green"], reviewer: ["changes", "approved"] },
    (tools) =>
      Effect.gen(function* () {
        yield* land(tools);
        yield* expect("the flow died three times and was started again each time", count(/!! the flow's process dies here/u) === 3);
        yield* expect("each step that died ran again: the flow heard those three events twice", count(/t7 +hears ci: red/u) === 2 && count(/t7 +hears builder: pushed \{ head: a2 \}/u) === 2 && count(/t7 +hears merger: merged/u) === 2);
        yield* expect("the builder got the red fix once, never twice", count(/builder +got fix \{ notes: 2 tests failed at a1 \}/u) === 1);
        yield* expect("ci got each check once, never twice", count(/ci +got check \{ head: a1 \}/u) === 1 && count(/ci +got check \{ head: a2 \}/u) === 1 && count(/ci +got check \{ head: a3 \}/u) === 1);
        yield* expect("the red cap was counted once: 1 of 3 after the step ran again", count(/cap 1 of 3/u) === 2 && count(/cap 2 of 3/u) === 0);
        yield* expect("the flow emitted done once, and the room heard it once", count(/t7 +emits done/u) === 2 && count(/land-7 +hears t7: done/u) === 1);
      }),
    { "t7:ci#1@after every send": 1, "t7:builder#2@after the first send": 1, "t7:merger#1@after every send": 1 },
  ),
  scenario("again", "9. The flow is killed from outside and started again by hand", { reviewer: ["changes", "changes", "changes", "changes", "approved"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the hole is open and the changes cap is used up", count(/· @reviewer: changes -> \?/u) === 1);
      const name = Process.Name.make(`${ROOM}/t7`);
      const where = yield* tools.process.whereis(name);
      if (Option.isSome(where)) yield* tools.process.exit(where.value.pid, "kill", { id: id() });
      yield* tools.settle;
      yield* say("          (the app killed t7, and now starts it again under the same name)");
      const data = resolve(parse(registry.scripts["land"]!), { ticket: "7" }, registry.declarations);
      const answer = yield* tools.process.startChild({ name, program: flow, args: { self: name, data, $as: "t7", $listener: ROOM } } as any, { id: id() }) as Effect.Effect<any, never, any>;
      yield* say(`          start answered: ${answer._tag}`);
      yield* tools.process.send(name, Started.make({}), { id: id() });
      yield* tools.settle;
      yield* tools.exec("ada", '@t7/builder fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the steps lived on and were not started twice", count(/starts builder from build: already_started/u) === 1);
      yield* expect("the new life began with nothing: the used-up cap counts from 1 again", count(/-> builder\.fix .*cap 1 of 2/u) === 2, "gap");
    }),
  ),
  scenario("typo", "10. A line fabsh refuses, and a name taken at the receiver", {}, (tools) =>
    Effect.gen(function* () {
      yield* tools.exec("noor", "biuld --ticket 7 as builder");
      yield* land(tools);
      yield* tools.exec("noor", "land --ticket 7 as t7");
      yield* tools.settle;
      yield* expect("the typo never left fabsh", count(/fabsh refuses the line, nothing is sent: no program biuld/u) === 1);
      yield* expect("the taken name was refused by the room's flow, with an event", count(/land-7 +emits refused \{ line: land --ticket 7 as t7, why: the name t7 is taken \}/u) === 1);
    }),
  ),
  scenario(
    "both",
    "11. Two edges on one event, a death between the two sends, and an ending beside a send",
    {},
    (tools) =>
      Effect.gen(function* () {
        yield* tools.exec("ada", "both --ticket 7 as b7");
        yield* tools.settle;
        yield* expect("the flow died once, between the two sends of one event", count(/!! the flow's process dies here \(after the first send\)/u) === 1);
        yield* expect("ci got its check once, though the send before the death ran in both lives", count(/ci +got check \{ head: a1 \}/u) === 1 && count(/-> ci\.check \{ head: a1 \}/u) === 2);
        yield* expect("the second edge fired too: the reviewer got the check from pushed", count(/reviewer +got check \{ head: a1 \}/u) >= 1);
        yield* expect("on green the send went out first, then the ending took effect", count(/-> reviewer\.check \{ head: a1 \}/u) === 2 && count(/b7 +emits done/u) === 1);
      }),
    { "b7:builder#1@after the first send": 1 },
  ),
  scenario("room", "12. A room, line by line: holes just happen", {}, (tools) =>
    Effect.gen(function* () {
      yield* tools.exec("ada", "build --ticket 7 as builder");
      yield* tools.settle;
      yield* tools.exec("ada", "review --by @scout as reviewer");
      yield* tools.exec("noor", "@builder: pushed -> @reviewer.check");
      yield* tools.settle;
      yield* tools.exec("ada", '@builder fix --notes "rename the flag"');
      yield* tools.settle;
      yield* tools.exec("noor", "@reviewer: approved -> @merger.queue");
      yield* tools.exec("noor", "@reviewer: approved -> @builder.fix");
      yield* tools.exec("ada", "build --ticket 8");
      yield* tools.settle;
      yield* expect("the first push came before any edge, so it is a hole", count(/· @builder: pushed -> \?/u) === 1);
      yield* expect("the edge typed later took the next push", count(/reviewer +got check \{ head: a2 \}/u) === 1);
      yield* expect("an edge to a step that is not there is refused by the room's flow", count(/land-7 +emits refused .*no step merger/u) === 1);
      yield* expect("an edge that does not fit is refused: approved carries no notes", count(/land-7 +emits refused .*fix needs notes/u) === 1);
      yield* expect("a step with no name is taken, under its program's name", count(/land-7 +starts build from build: started/u) === 1);
    }),
  ),
];

// ── the checker and the worst case, before any run ──────────────────────────

const data = resolve(parse(registry.scripts["land"]!), { ticket: "7" }, registry.declarations);
const declarations = declarationsOf(registry, data);
console.log("══ land.fab, read and checked");
console.log(`   ${data.steps.length} steps: ${data.steps.map((step) => `${step.name} = ${step.program}${JSON.stringify(step.args)}`).join(", ")}`);
for (const edge of data.edges) console.log(`   ${edge.id.padEnd(3)} ${edge.text}`);
const wrong = check(data, declarations, { file: true });
console.log(`   checker: ${wrong.length === 0 ? "no mistakes" : wrong.map((one) => `${one.code}: ${one.message}`).join("; ")}`);
const worst = worstCase(data);
console.log(`   worst case from the edges alone: ${worst.total} (${worst.parts.map((part) => `${part.times} from [${part.edge.from}: ${part.edge.event}]`).join(", ")})`);
const searched = worstCaseBySearch(data, declarations, "builder");
console.log(`   worst case by trying every run:  ${searched.most}`);
console.log(`   that run: ${searched.run.join(" > ")}`);
console.log(`   the script's own declaration: ${JSON.stringify(Object.keys(scriptDeclaration(registry, "land").args))} args, events ${Object.keys(scriptDeclaration(registry, "land").events).join(", ")}`);

// A file with a mistake in each rule, to see the checker name them.
const broken = registry.scripts["land"]!
  .replace("@ci: green          -> @reviewer.check { head: sha }", "@ci: green          -> @reviewer.check")
  .replace("@builder: stuck     -> stopped!\n", "")
  .replace(" max 1 then -> stopped!", "");
try {
  const bad = resolve(parse(broken), { ticket: "7" }, registry.declarations);
  console.log("══ the same file with three mistakes");
  for (const one of check(bad, declarationsOf(registry, bad), { file: true })) console.log(`   ${one.code}: ${one.message}`);
} catch (error) {
  console.log(`   ${String(error)}`);
}

const only = process.argv[2];
const picked = scenarios.filter((one) => only === undefined || one.key === only);
await Effect.runPromise(Effect.forEach(picked, (one) => one.run, { discard: true }));
console.log("\n══ every check, in one list");
for (const line of verdicts) console.log(line);
