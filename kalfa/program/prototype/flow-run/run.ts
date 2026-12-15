// PROTOTYPE, throwaway, never merged. The scripted runs of `land.fab`, each printed as a trace.
// Run from kalfa/program: node prototype/flow-run/run.ts        (one run: node prototype/flow-run/run.ts restart)
import { readFileSync } from "node:fs";
import { Effect, Layer, Option } from "effect";
import { Journal, Process } from "../../src/index.ts";
import { SupervisorMemory } from "../../src/SupervisorMemory.ts";
import { check, type Declarations, errors, type Sender, warnings, worstCase, worstCaseBySearch } from "./data.ts";
import { Heard, resetFaults, Started, say, Typed, trace } from "./declare.ts";
import { agentsLayer, Build, build, Ci, ci, Deliver, deliver, planLayer, Review, restarted, review } from "./fakes.ts";
import { AddEdge, AddStep, declarationsOf, makeFlow, type Registry, scriptDeclaration } from "./flow.ts";
import { ParseError, parse, resolve } from "./parse.ts";

const landText = readFileSync(new URL("./land.fab", import.meta.url), "utf8");
const registry: Registry = {
  declarations: { build: Build, ci: Ci, review: Review, deliver: Deliver } as Declarations,
  // Every step runs under a restart policy: a step that crashes is started again and goes on from its last finished step.
  programs: { build: restarted(build), ci: restarted(ci), review: restarted(review), deliver: restarted(deliver) },
  scripts: {
    land: landText,
    both: readFileSync(new URL("./both.fab", import.meta.url), "utf8"),
    // land.fab with its `inputs` line taken out: its `-> ?` is a question nobody can answer.
    bare: landText.replace(/^inputs .*\n/mu, ""),
    // land.fab with one more line, which catches the runner's `ended` for the builder.
    guarded: `${landText}@builder: ended -> stopped!\n`,
  },
};
const flow = makeFlow(registry);

const ROOM = "land-7";
/** The room's budget setting, in dollars. PICK: its first value would come from what hand runs have cost. */
const ROOM_BUDGET = 50;
/** A run names two agents: forge builds and scout reviews. */
const LAND = "land --ticket 7 --builder forge --reviewer scout as t7";
const LAND_ARGS = { ticket: "7", builder: "forge", reviewer: "scout" };
let sends = 0;
const id = () => `app-${++sends}`;

// ── exec: one line in, one input onward ─────────────────────────────────────

/** What fabsh makes of one line: nothing to send and why, or the one input and the process it goes to. */
type Read =
  | { readonly _tag: "refused"; readonly why: string }
  | { readonly _tag: "send"; readonly to: string; readonly message: unknown; readonly notes: ReadonlyArray<string> }
  | { readonly _tag: "signal"; readonly to: string; readonly signal: "shutdown" | "kill" };

/**
 * STAND-IN: who typed the line, and whether that is a person or an agent. The package carries no sender on a send, so
 * the prototype puts it in the message as plain data. The real answer comes from the door and Permissions.
 */
const senders: Readonly<Record<string, Sender>> = {
  ada: { name: "ada", kind: "person" },
  noor: { name: "noor", kind: "person" },
  scout: { name: "scout", kind: "agent" },
};

/** fabsh's own check of a line. Plain code: no process is touched here. */
const read = (line: string, by: Sender): Read => {
  // Two of fabsh's seven words: `stop` asks a process to end, `kill` ends it at once. One signal, as the typer.
  // PICK: the words take a name of this room only. Whether a person may stop a step inside a flow is not ruled.
  const word = /^(stop|kill)\s+([\w-]+)$/u.exec(line);
  if (word !== null) return { _tag: "signal", to: `${ROOM}/${word[2]}`, signal: word[1] === "stop" ? "shutdown" : "kill" };
  const typed = /^@([\w/-]+)\s+(\w+)((?:\s+--\w+\s+(?:"[^"]*"|\S+))*)$/u.exec(line);
  if (typed !== null) {
    const name = typed[1]!;
    // No way into a flow's steps: a flow is a program, and what it takes is on its `inputs` line.
    if (name.includes("/")) {
      const outer = name.slice(0, name.indexOf("/"));
      return { _tag: "refused", why: `${name} is a step inside ${outer}, and only ${outer} sends to its own steps. Send the input to @${outer} instead` };
    }
    const fields = Object.fromEntries([...typed[3]!.matchAll(/--(\w+)\s+(?:"([^"]*)"|(\S+))/gu)].map((m) => [m[1]!, m[2] ?? m[3]!]));
    // fabsh cannot tell from outside what a name takes, so a typed line has one shape and the receiver checks it.
    return { _tag: "send", to: `${ROOM}/${name}`, message: Typed.make({ name: typed[2]!, fields, by, line }), notes: [] };
  }
  try {
    const script = parse(line);
    const step = script.steps[0];
    if (step === undefined) return { _tag: "send", to: ROOM, message: AddEdge.make({ edge: script.edges[0], line }), notes: [] };
    const text = registry.scripts[step.program];
    if (text === undefined && registry.declarations[step.program] === undefined) return { _tag: "refused", why: `no program ${step.program}` };
    if (text === undefined) return { _tag: "send", to: ROOM, message: AddStep.make({ step, line, by: by.name }), notes: [] };
    // `land --ticket 7 as t7` is short for `flow land.fab --ticket 7 as t7`: the file is read and checked whole.
    const data = resolve(parse(text), step.args, registry.declarations);
    const found = check(data, declarationsOf(registry, data), { file: true });
    const wrong = errors(found);
    if (wrong.length > 0) return { _tag: "refused", why: wrong.map((one) => `${one.code}: ${one.message}`).join("; ") };
    const worst = worstCase(data);
    const parts = worst.parts.map((part) => `${part.times} ${part.edge.from}:${part.edge.event}`).join(" + ");
    // A warning is shown and the script still starts.
    const warned = warnings(found).map((one) => `warning, ${one.code}: ${one.message}`);
    return { _tag: "send", to: ROOM, message: AddStep.make({ step, line, by: by.name }), notes: [...warned, `worst case: ${worst.total} sends through capped edges (${parts})`] };
  } catch (error) {
    if (error instanceof ParseError) return { _tag: "refused", why: error.message };
    throw error;
  }
};

/**
 * What `kalfa program fabsh exec --room land-7 "<line>"` would do with a line: check it, then send exactly one input
 * onward. A step or an edge goes to the room's flow, a typed input goes to the named process, and `stop` or `kill`
 * sends one signal. Who sent the line travels with a typed input as plain data, a stand-in: see `senders`.
 */
const exec = Effect.fn(function* (who: string, line: string) {
  yield* say(`${who.padEnd(9)}$ ${line}`);
  const process = yield* Process;
  const refuse = (why: string) => say(`          fabsh refuses the line, nothing is sent: ${why}`);
  const made = read(line, senders[who] ?? { name: who, kind: "person" });
  if (made._tag === "refused") return yield* refuse(made.why);
  if (made._tag === "signal") {
    const where = yield* process.whereis(Process.Name.make(made.to));
    if (Option.isNone(where)) return yield* refuse(`no process ${made.to}`);
    yield* say(`          fabsh sends the ${made.signal} signal to ${made.to}, as ${who}`);
    return yield* process.exit(where.value.pid, made.signal, { id: id() });
  }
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
/** The place of the first line that fits, or past the end when none does. */
const at = (pattern: RegExp) => {
  const found = trace.findIndex((line) => pattern.test(line));
  return found === -1 ? Number.MAX_SAFE_INTEGER : found;
};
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
  budget: number = ROOM_BUDGET,
) => ({
  key,
  run: Effect.gen(function* () {
    trace.length = 0;
    resetFaults(faultPlan);
    const process = yield* Process;
    // The room's flow: the same program, started with no lines. It hears its steps, here only `t7`.
    yield* process.startChild(
      { name: Process.Name.make(ROOM), program: flow, args: { self: ROOM, data: { steps: [], edges: [], budget }, $as: ROOM, $listener: null, $for: null } } as any,
      { id: id() },
    );
    yield* process.send(Process.Name.make(ROOM), Started.make({}), { id: id() });
    yield* body({ exec, settle, process });
    yield* settle;
    console.log(`\n══ ${title}`);
    console.log(`   the fakes play: ${JSON.stringify(plan)}${Object.keys(faultPlan).length === 0 ? "" : `   faults: ${JSON.stringify(faultPlan)}`}${budget === ROOM_BUDGET ? "" : `   room budget: $${budget}`}`);
    for (const line of trace) console.log(line);
  }).pipe(
    Effect.scoped,
    Effect.provide(Layer.mergeAll(Process.layerMemory(), Journal.layerMemory, SupervisorMemory.layer, planLayer(plan), agentsLayer())),
  ) as Effect.Effect<void>,
});

const land = ({ exec, settle }: Tools, line: string = LAND) => Effect.andThen(exec("ada", line), settle);

/**
 * Ends one step of t7 from outside, at once. STAND-IN for a person's `kill`: whether a person may name a step inside a
 * flow in `stop` or `kill` is not ruled, so the app sends the signal itself here.
 */
const endStep = Effect.fn(function* (tools: Tools, step: string) {
  const where = yield* tools.process.whereis(Process.Name.make(`${ROOM}/t7/${step}`));
  yield* say(`          (the app ends t7's ${step} from outside, as a kill would)`);
  if (Option.isSome(where)) yield* tools.process.exit(where.value.pid, "kill", { id: id() });
  yield* tools.settle;
});
const alive = (tools: Tools, name: string) => Effect.map(tools.process.whereis(Process.Name.make(`${ROOM}/${name}`)), Option.isSome);
const threeChanges = { reviewer: ["changes", "changes", "changes", "approved"] };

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
  scenario("failed-twice", "2. ci fails twice, then passes", { ci: ["failed", "failed", "passed"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the fix edge fired on each failure", count(/-> builder\.fix .*cap [12] of 3/u) === 2);
      yield* expect("the failed cap stands at 2 of 3 at the end", /ci:failed 2\/3/u.test(trace.filter((l) => l.includes("caps:")).at(-1) ?? ""));
      yield* expect("the same edge [pushed -> ci.check] fired three times", count(/-> ci\.check/u) === 3);
    }),
  ),
  scenario("refill", "3. The reviewer's changes refill the ci cap", { ci: ["failed", "failed", "failed", "passed", "failed", "failed", "failed", "passed"], reviewer: ["changes", "approved"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the cap filled again when the reviewer asked for changes", count(/the cap of \[@ci: failed.*is full again/u) === 1);
      yield* expect("six fixes came from failed, three before the refill and three after", count(/-> builder\.fix \{ notes: check: post\.spec\.ts:41 expected 2, got 3/u) === 6);
      yield* expect("the flow ends done", count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("failed-four", "4. ci fails four times in a row", { ci: ["failed", "failed", "failed", "failed"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("three fixes, then the cap is used up, and the stop carries the failure's own why", count(/-> builder\.fix/u) === 3 && count(/-> stopped! +why: check: post\.spec\.ts:41 expected 2, got 3/u) === 1);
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
      // Round 2: the answer is an input to the flow that asked. Round 1 sent it straight to the flow's builder.
      yield* tools.exec("ada", '@t7 fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the flow got the input and passed it on: the builder got it once", count(/t7 +gets fix \{ notes: do what the review asked \} +from ada, a person/u) === 1 && count(/builder +got fix \{ notes: do what the review asked \}/u) === 1);
      yield* expect("the hole closed and the trace shows who answered", count(/\[@reviewer: changes -> \?\] answered by ada/u) === 1 && count(/open holes: none/u) === 1);
      yield* expect("it closed at once: before the builder's next event was heard", at(/answered by ada/u) < at(/t7 +hears builder: pushed \{ head: a4 \}/u));
      yield* expect("the run went on to done", count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("land-failed", "6. The landing fails, and then fails again", { merger: ["failed", "failed"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("one fix from the first failure", count(/-> builder\.fix .*notes: main moved.*cap 1 of 1/u) === 1);
      yield* expect("the second failure ends the flow stopped, with the event's own why", count(/t7 +emits stopped \{ why: main moved under a2 \}/u) === 1);
    }),
  ),
  scenario("twice", "7. The same event twice: two real events with the same fields", { ci: ["passed+passed"], reviewer: ["changes", "changes"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("two passed events with the same fields were two events: the reviewer got two checks", count(/reviewer +got check \{ head: a1 \}/u) === 2);
      yield* expect("two changes with the same notes were two events: two fixes", count(/-> builder\.fix .*cap [12] of 2/u) === 2);
      yield* expect("so the run forked: both commits were handed to deliver", count(/merger +got ready/u) === 2, "gap");
      yield* expect("the second landed came after done and was dropped", count(/dropped: the flow has ended done/u) === 1);
    }),
  ),
  scenario(
    "restart",
    "8. The flow's process dies in the middle of handling an event, and starts again",
    { ci: ["failed", "passed"], reviewer: ["changes", "approved"] },
    (tools) =>
      Effect.gen(function* () {
        yield* land(tools);
        yield* expect("the flow died three times and was started again each time", count(/!! the flow's process dies here/u) === 3);
        yield* expect("each step that died ran again: the flow heard those three events twice", count(/t7 +hears ci: failed/u) === 2 && count(/t7 +hears builder: pushed \{ head: a2 \}/u) === 2 && count(/t7 +hears merger: landed/u) === 2);
        yield* expect("the builder got the failed fix once, never twice", count(/builder +got fix \{ notes: check: post\.spec\.ts:41 expected 2, got 3 \}/u) === 1);
        yield* expect("ci got each check once, never twice", count(/ci +got check \{ head: a1 \}/u) === 1 && count(/ci +got check \{ head: a2 \}/u) === 1 && count(/ci +got check \{ head: a3 \}/u) === 1);
        yield* expect("the failed cap was counted once: 1 of 3 after the step ran again", count(/cap 1 of 3/u) === 2 && count(/cap 2 of 3/u) === 0);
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
      const data = { ...resolve(parse(registry.scripts["land"]!), LAND_ARGS, registry.declarations), budget: ROOM_BUDGET };
      const answer = yield* tools.process.startChild({ name, program: flow, args: { self: name, data, $as: "t7", $listener: ROOM, $for: "ada" } } as any, { id: id() }) as Effect.Effect<any, never, any>;
      yield* say(`          start answered: ${answer._tag}`);
      yield* tools.process.send(name, Started.make({}), { id: id() });
      yield* tools.settle;
      yield* tools.exec("ada", '@t7 fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the room heard at once that t7 was gone, as a hole", count(/land-7 +hears t7: ended \{ reason: killed \}/u) === 1 && count(/· @t7: ended -> \?/u) === 1);
      yield* expect("the steps lived on and were not started twice", count(/starts builder from build: already_started/u) === 1);
      yield* expect("the new life began with nothing: the open hole is forgotten, so the answer closed no hole", count(/answered by ada/u) === 0 && count(/t7 +gets fix/u) === 1, "gap");
      yield* expect("the new life began with nothing: the used-up cap counts from 1 again", count(/-> builder\.fix .*cap 1 of 2/u) === 2, "gap");
    }),
  ),
  scenario("typo", "10. A line fabsh refuses, and a name taken at the receiver", {}, (tools) =>
    Effect.gen(function* () {
      yield* tools.exec("noor", "biuld --ticket 7 as builder");
      yield* land(tools);
      yield* tools.exec("noor", LAND);
      yield* tools.settle;
      yield* expect("the typo never left fabsh", count(/fabsh refuses the line, nothing is sent: no program biuld/u) === 1);
      yield* expect("the taken name was refused by the room's flow, with an event", count(/land-7 +emits refused \{ line: land --ticket 7 --builder forge --reviewer scout as t7, why: the name t7 is taken \}/u) === 1);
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
        yield* expect("on passed the send went out first, then the ending took effect", count(/-> reviewer\.check \{ head: a1 \}/u) === 2 && count(/b7 +emits done/u) === 1);
      }),
    { "b7:builder#1@after the first send": 1 },
  ),
  scenario("room", "12. A room, line by line: holes just happen", {}, (tools) =>
    Effect.gen(function* () {
      yield* tools.exec("ada", "build --ticket 7 --by @forge as builder");
      yield* tools.settle;
      yield* tools.exec("ada", "review --by @scout as reviewer");
      yield* tools.exec("noor", "@builder: pushed -> @reviewer.check");
      yield* tools.settle;
      yield* tools.exec("ada", '@builder fix --notes "rename the flag"');
      yield* tools.settle;
      yield* tools.exec("noor", "@reviewer: approved -> @merger.ready");
      yield* tools.exec("noor", "@reviewer: approved -> @builder.fix");
      yield* tools.exec("ada", "build --ticket 8 --by @forge");
      yield* tools.settle;
      yield* expect("the first push came before any edge, so it is a hole", count(/· @builder: pushed -> \?/u) === 1);
      yield* expect("the edge typed later took the next push", count(/reviewer +got check \{ head: a2 \}/u) === 1);
      yield* expect("an edge to a step that is not there is refused by the room's flow", count(/land-7 +emits refused .*no step merger/u) === 1);
      yield* expect("an edge that does not fit is refused: approved carries no notes", count(/land-7 +emits refused .*fix needs notes/u) === 1);
      yield* expect("a step with no name is taken, under its program's name", count(/land-7 +starts build from build: started/u) === 1);
    }),
  ),
  // ── round 2 ──
  scenario("reach", "13. A line that reaches into a flow's steps is refused", threeChanges, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      const before = count(/ got /u);
      yield* tools.exec("ada", '@t7/builder fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("fabsh refused the line with plain words", count(/fabsh refuses the line, nothing is sent: t7\/builder is a step inside t7, and only t7 sends to its own steps\. Send the input to @t7 instead/u) === 1);
      yield* expect("nothing reached the builder, and the hole is still open", count(/ got /u) === before && count(/answered by/u) === 0 && count(/t7 +emits (done|stopped)/u) === 0);
    }),
  ),
  scenario("agent", "14. An agent answers an open hole and is refused, then a person answers", threeChanges, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      const before = count(/ got /u);
      yield* tools.exec("scout", '@t7 fix --notes "i can do this one"');
      yield* tools.settle;
      yield* expect("the flow refused the agent, and said why", count(/t7 +gets fix .* from scout, an agent/u) === 1 && count(/refused: it is waiting on a person at \[@reviewer: changes -> \?\], and an agent cannot fill a hole/u) === 1);
      yield* expect("nothing reached the builder, and the hole is still open", count(/ got /u) === before && count(/answered by/u) === 0 && count(/open holes: @reviewer: changes -> \?/u) === 1);
      yield* tools.exec("ada", '@t7 fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the person's answer closed the hole, and the run went on to done", count(/answered by ada/u) === 1 && count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("two-holes", "15. Holes with no step behind them: an input that matches none leaves them all open", threeChanges, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* endStep(tools, "ci");
      yield* endStep(tools, "reviewer");
      yield* expect("each step ended from outside was heard at once, as a hole", count(/t7 +hears ci: ended \{ reason: killed \}/u) === 1 && count(/· @ci: ended -> \?/u) === 1 && count(/· @reviewer: ended -> \?/u) === 1);
      yield* tools.exec("ada", '@t7 fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the answer closed the one hole that was waiting to send to the builder, and left the other two", count(/\[@reviewer: changes -> \?\] answered by ada/u) === 1 && count(/open holes: @ci: ended -> \?, @reviewer: ended -> \?/u) === 1);
      yield* expect("the builder's push could not reach ci, which is gone: a hole, nothing lost silently", count(/· @builder: pushed -> \? +ci is gone \(killed\), so nothing can take check/u) === 1);
      yield* tools.exec("ada", '@t7 fix --notes "try once more"');
      yield* tools.settle;
      yield* expect("with three holes open and none waiting on the builder, all three stayed open", count(/3 holes stay open: none was waiting to send to builder/u) === 1 && count(/answered by ada/u) === 1);
      yield* expect("the input still went on to the builder", count(/builder +got fix \{ notes: try once more \}/u) === 1);
      yield* expect("the flow has not ended", count(/t7 +emits (done|stopped)/u) === 0);
    }),
  ),
  scenario("bare", "16. A script with a -> ? and no inputs line: a warning, and stop is the only answer", threeChanges, (tools) =>
    Effect.gen(function* () {
      yield* tools.exec("ada", "bare --ticket 7 --builder forge --reviewer scout as t7");
      yield* tools.settle;
      yield* expect("fabsh warned before it started the script, and started it", count(/warning, hole-without-answer: .*a person can only answer this -> \? by stopping the flow/u) === 1 && count(/land-7 +starts t7 from bare: started/u) === 1);
      yield* expect("the hole opened", count(/· @reviewer: changes -> \?/u) === 1);
      yield* tools.exec("ada", '@t7 fix --notes "do what the review asked"');
      yield* tools.settle;
      yield* expect("the flow refused the input: this script takes none", count(/refused: it takes no input fix: this script takes no inputs at all/u) === 1 && count(/builder +got fix \{ notes: do what/u) === 0);
      yield* tools.exec("ada", "stop t7");
      yield* tools.settle;
      yield* expect("stop ended the flow, and the room heard it at once as a hole", count(/land-7 +hears t7: ended \{ reason: shutdown \}/u) === 1 && count(/· @t7: ended -> \?/u) === 1);
      const flowAlive = yield* alive(tools, "t7");
      const left = [];
      for (const step of ["builder", "ci", "reviewer", "merger"]) if (yield* alive(tools, `t7/${step}`)) left.push(step);
      yield* say(`          (after stop: t7 is ${flowAlive ? "alive" : "gone"}, and of its steps these are still alive: ${left.length === 0 ? "none" : left.join(", ")})`);
      yield* expect("the flow's process is gone", !flowAlive);
      yield* expect("its four steps live on, with no flow left to hear them: a child outlives its parent", left.length === 4, "gap");
    }),
  ),
  scenario(
    "crash",
    "17. The builder crashes once in the middle of a fix, and is started again",
    { ci: ["failed", "passed"] },
    (tools) =>
      Effect.gen(function* () {
        yield* land(tools);
        yield* expect("the builder died once, after it pushed", count(/!! builder's process dies here, in the middle of the fix \(after it pushed\)/u) === 1);
        yield* expect("the flow heard the crash and the restart, and opened no hole", count(/t7 +hears that builder crashed and was started again \(restart 1\)/u) === 1 && count(/· @builder/u) === 0);
        yield* expect("the builder's new life ran the fix step again", count(/builder +got fix \{ notes: check: post\.spec\.ts:41 expected 2, got 3 \}/u) === 2);
        yield* expect("nothing was sent twice: the flow heard pushed a2 once, and ci got that check once", count(/t7 +hears builder: pushed \{ head: a2 \}/u) === 1 && count(/ci +got check \{ head: a2 \}/u) === 1);
        yield* expect("the fix was sent once: the cap stands at 1 of 3", count(/-> builder\.fix/u) === 1 && count(/cap 1 of 3/u) === 1);
        yield* expect("the run went on to done", count(/t7 +emits done/u) === 1);
      }),
    { "builder:fix@after it pushed": 1 },
  ),
  scenario(
    "gone",
    "18. The builder is gone for good in the middle of a fix: a hole right away",
    { ci: ["failed", "passed"] },
    (tools) =>
      Effect.gen(function* () {
        yield* land(tools);
        yield* expect("the builder died three times: two restarts, and then its restarts ran out", count(/!! builder's process dies here/u) === 3);
        yield* expect("the flow heard at once that the builder was gone, as one last event", count(/t7 +hears builder: ended \{ reason: defect \} +\(made by the runner: the step is gone for good, after 2 restarts\)/u) === 1);
        yield* expect("with no line for it, that is a hole: the flow waits on a person and does not hang", count(/· @builder: ended -> \? +no edge takes this event/u) === 1 && count(/t7 +emits (done|stopped)/u) === 0);
        yield* tools.exec("ada", '@t7 fix --notes "try it again"');
        yield* tools.settle;
        yield* expect("an input for the gone step is refused with words, never lost", count(/refused: builder is gone \(defect\), so nothing can take fix/u) === 1);
        yield* expect("no input reaches the builder again, so this hole can only be answered with stop", count(/answered by/u) === 0, "gap");
      }),
    { "builder:fix@before it pushes": 3 },
  ),
  scenario("gone-edge", "19. A room, line by line: an edge sends to a step that was killed", { reviewer: ["changes"] }, (tools) =>
    Effect.gen(function* () {
      yield* tools.exec("ada", "build --ticket 7 --by @forge as builder");
      yield* tools.exec("ada", "review --by @scout as reviewer");
      yield* tools.exec("noor", "@reviewer: changes -> @builder.fix");
      yield* tools.settle;
      yield* tools.exec("noor", "kill builder");
      yield* tools.settle;
      yield* expect("the room heard at once that the builder was gone, as a hole", count(/land-7 +hears builder: ended \{ reason: killed \}/u) === 1 && count(/· @builder: ended -> \?/u) === 1);
      yield* tools.exec("ada", "@reviewer check --head a1");
      yield* tools.settle;
      yield* expect("the reviewer asked for changes, and the edge had a gone step at its end: a hole", count(/· @reviewer: changes -> \? +builder is gone \(killed\), so nothing can take fix/u) === 1);
      yield* expect("the hole keeps the event, so nothing was lost", count(/-> builder\.fix/u) === 0);
    }),
  ),
  scenario(
    "caught",
    "20. A script that catches ended: the builder is gone for good, and the flow ends stopped",
    { ci: ["failed", "passed"] },
    (tools) =>
      Effect.gen(function* () {
        yield* tools.exec("ada", "guarded --ticket 7 --builder forge --reviewer scout as t7");
        yield* tools.settle;
        yield* expect("the flow heard ended, and its own line took it: no hole", count(/t7 +hears builder: ended \{ reason: defect \}/u) === 1 && count(/· @builder: ended/u) === 0);
        yield* expect("the flow ended stopped, and said why", count(/t7 +emits stopped \{ why: builder ended \(defect\) \}/u) === 1);
        yield* expect("the three steps still running were ended, and the builder was gone already", count(/^ {10}(ci|reviewer|merger): ended$/u) === 3 && count(/^ {10}builder: was gone already$/u) === 1);
      }),
    { "builder:fix@before it pushes": 3 },
  ),
  scenario("canceled", "21. ci's build is canceled: the flow ends stopped", { ci: ["canceled"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the flow heard canceled with its account, and its own line took it: no hole", count(/t7 +hears ci: canceled \{ account: noor-gh \}/u) === 1 && count(/· @ci/u) === 0);
      yield* expect("nothing was sent back to the builder, and the flow ends stopped, once", count(/-> builder\.fix/u) === 0 && count(/t7 +emits stopped/u) === 1);
      yield* expect("its four steps were ended", count(/^ {10}(builder|ci|reviewer|merger): ended$/u) === 4);
    }),
  ),
  scenario("replaced", "22. A new commit after ready: the change goes back to ci, passes review again, and lands", { merger: ["replaced", "landed"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the flow heard replaced with the new head, and its own line took it: no hole", count(/t7 +hears merger: replaced \{ head: a1x \}/u) === 1 && count(/· @merger/u) === 0);
      yield* expect("the new commit went back to ci, then to the reviewer, then to deliver again", count(/ci +got check \{ head: a1x \}/u) === 1 && count(/reviewer +got check \{ head: a1x \}/u) === 1 && count(/merger +got ready \{ head: a1x \}/u) === 1);
      yield* expect("the flow ends done, once, on the new commit", count(/t7 +hears merger: landed \{ head: a1x \}/u) === 1 && count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("withdrawn", "23. The change is withdrawn after ready: the flow ends stopped", { merger: ["withdrawn"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the flow heard withdrawn with its account, and its own line took it: no hole", count(/t7 +hears merger: withdrawn \{ account: ada-gh \}/u) === 1 && count(/· @merger/u) === 0);
      yield* expect("nothing was sent back to the builder, and the flow ends stopped, once", count(/-> builder\.fix/u) === 0 && count(/t7 +emits stopped/u) === 1);
      yield* expect("its four steps were ended", count(/^ {10}(builder|ci|reviewer|merger): ended$/u) === 4);
    }),
  ),
  scenario("fix-during-wait", "24. A person sends fix four times while the merger waits for a yes, and then the yes lands it", { merger: ["wait", "wait", "wait", "wait", "wait"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      for (const round of ["one", "two", "three", "four"]) {
        yield* tools.exec("ada", `@t7 fix --notes "typo ${round}"`);
        yield* tools.settle;
      }
      const where = yield* tools.process.whereis(Process.Name.make(`${ROOM}/t7/merger`));
      yield* say("          (a person's yes arrives on GitHub: the app sends it to the merger, as the real step would read it)");
      if (Option.isSome(where)) yield* tools.process.send(Process.Name.make(`${ROOM}/t7/merger`), { _tag: "yes" }, { id: id() });
      yield* tools.settle;
      yield* expect("ci got one check per commit, five commits and five checks", [1, 2, 3, 4, 5].every((n) => count(new RegExp(`ci +got check \\{ head: a${n} \\}`, "u")) === 1) && count(/ci +got check/u) === 5);
      yield* expect("each commit reached the merger as a ready, after review approved it", count(/merger +got ready/u) === 5 && count(/reviewer +emits approved/u) === 5);
      yield* expect("each new ready let the old one go, with no event: four times, and the merger never said replaced", count(/merger lets go of ready/u) === 4 && count(/merger +emits replaced/u) === 0);
      yield* expect("the replaced cap was never used", count(/-> ci\.check .*cap/u) === 0 && /merger:replaced 0\/3/u.test(trace.filter((l) => l.includes("caps:")).at(-1) ?? ""));
      yield* expect("the yes landed the newest commit, and the flow ends done, once", count(/t7 +hears merger: landed \{ head: a5 \}/u) === 1 && count(/t7 +emits done/u) === 1);
    }),
  ),
  scenario("outside-pushes", "25. Commits t7 did not make arrive four times while the merger waits: three go back, the fourth stops the flow", { merger: ["wait+replaced", "wait+replaced", "wait+replaced", "wait+replaced"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the merger said replaced four times, and the flow heard each", count(/merger +emits replaced/u) === 4 && count(/t7 +hears merger: replaced/u) === 4);
      yield* expect("the first three went back to ci, each with the cap counting 1, 2 and 3 of 3", count(/-> ci\.check \{ head: a1x+ \} +cap [123] of 3/u) === 3);
      yield* expect("each of the three passed ci and review again, and reached the merger as a ready", count(/ci +got check/u) === 4 && count(/reviewer +emits approved/u) === 4 && count(/merger +got ready/u) === 4);
      yield* expect("the fourth stopped the flow, with its reason, once", count(/-> stopped! +why:/u) === 1 && count(/t7 +emits stopped/u) === 1 && count(/-> ci\.check/u) === 4);
      yield* expect("the merger was ended with the other three steps", count(/^ {10}(builder|ci|reviewer|merger): ended$/u) === 4);
    }),
  ),
  // ── round 3: two agents, stuck, and the budget ──
  scenario("same-agent-twice", "26. One agent is named to build and to review: the run stops at its start", {}, (tools) =>
    Effect.gen(function* () {
      yield* land(tools, "land --ticket 7 --builder scout --reviewer scout as t7");
      yield* expect("review refused to start, and said why", count(/reviewer +refuses to start: scout already builds in land-7 for ada, and a reviewer must be an agent that wrote none of the code/u) === 1 && count(/t7 +starts reviewer from review: not_started \(AgentAlreadyBuildsHere\)/u) === 1);
      yield* expect("the run stopped at its start, with the reason, and the room heard it", count(/t7 +emits stopped \{ why: reviewer did not start \(AgentAlreadyBuildsHere\) \}/u) === 1 && count(/land-7 +hears t7: stopped/u) === 1);
      yield* expect("no turn ran: no step got an input, and nothing was pushed", count(/'s turn \d+ ends/u) === 0 && count(/ got /u) === 0 && count(/emits pushed/u) === 0);
      yield* expect("nothing was spent: $0", count(/Nothing was spent: \$0\.00 of \$50\.00/u) === 1 && count(/budget check/u) === 0);
      yield* expect("the two steps started before it were ended, and the merger never started", count(/^ {10}(builder|ci): ended$/u) === 2 && count(/starts merger/u) === 0);
      yield* expect("the room reads the reason only as a class name: a start that fails carries no words", count(/land-7 +hears t7: stopped \{ why: reviewer did not start \(AgentAlreadyBuildsHere\) \}/u) === 1, "gap");
    }),
  ),
  // The plan has an answer after max_tokens: a retry would use it, approve, and land.
  scenario("reviewer-stuck", "27. The reviewer's turn ends on max_tokens: the run stops, and nothing retries", { reviewer: ["max_tokens", "approved"] }, (tools) =>
    Effect.gen(function* () {
      yield* land(tools);
      yield* expect("the turn ended with no answer, and review emitted stuck with the stop reason", count(/scout's turn 1 ends: max_tokens, no answer/u) === 1 && count(/reviewer +emits stuck \{ why: max_tokens \}/u) === 1);
      yield* expect("the run stopped with that reason, once", count(/t7 +emits stopped \{ why: max_tokens \}/u) === 1);
      yield* expect("no retry: one reviewer turn, one check, and the plan's next answer was never used", count(/scout's turn \d+ ends/u) === 1 && count(/reviewer +got check/u) === 1 && count(/emits approved/u) === 0);
      yield* expect("nothing went back to the builder, and the four steps were ended", count(/-> builder\.fix/u) === 0 && count(/^ {10}(builder|ci|reviewer|merger): ended$/u) === 4);
      yield* expect("the turn with no answer was still billed", count(/t7 +hears reviewer's turn 1 cost: \$1\.00/u) === 1);
    }),
  ),
  scenario(
    "over-budget",
    "28. The run passes its $10 budget: one question, no turn starts while it waits, and $20 lets it land",
    { builder: ["good $4.10", "good $3.40", "good $2.60"], ci: ["failed", "passed", "passed"], reviewer: ["changes $1.30", "approved $0.90"] },
    (tools) =>
      Effect.gen(function* () {
        yield* land(tools);
        yield* expect("the budget was shown when the run started, before any turn", at(/t7 +runs with a budget of \$10\.00/u) < at(/'s turn 1 ends/u));
        yield* expect("the budget was checked as each turn ended, and under it nothing asked", count(/budget check: spent \$(4\.10|7\.50|8\.80) of \$10\.00$/u) === 3);
        yield* expect("the turn that passed it ended first, then the run asked its starter, once", count(/t7 +asks ada: \$11\.40 spent of \$10\.00\. Go on\?/u) === 1 && at(/forge's turn 3 ends: done, \$2\.60/u) < at(/t7 +asks ada/u));
        yield* tools.exec("ada", '@t7 fix --notes "one more thing"');
        yield* tools.settle;
        yield* expect("a fix sent while it waits is refused: it would start a turn", count(/refused: it waits on its budget question, and no new turn starts while it waits/u) === 1);
        const waiting = trace.slice(at(/t7 +asks ada/u));
        yield* expect("no turn started while it waited: the push to ci was held, and no step got an input", count(/held: ci\.check \{ head: a3 \}/u) === 1 && waiting.filter((line) => / got |'s turn \d+ ends/u.test(line)).length === 0);
        yield* tools.exec("ada", "@t7 budget --amount 20");
        yield* tools.settle;
        yield* expect("ada's answer named $20, and only then the held push went out", count(/answered by ada: go on, the budget is \$20\.00/u) === 1 && count(/-> ci\.check \{ head: a3 \} +held until the answer/u) === 1 && at(/ci +got check \{ head: a3 \}/u) > at(/t7 +gets budget/u));
        yield* expect("the run went on and landed, with no second question", count(/t7 +emits done/u) === 1 && count(/t7 +asks/u) === 1 && count(/budget check: spent \$12\.30 of \$20\.00$/u) === 1);
        yield* expect("each turn's cost reached the flow as a message beside the step's events: the design says the flow sums the costs, not how it hears them", count(/t7 +hears (builder|reviewer)'s turn \d+ cost: \$/u) === 5, "gap");
      }),
    {},
    10,
  ),
  scenario("cost-not-reported", "29. The reviewer runs on a harness that reports no cost: not reported, never zero", {}, (tools) =>
    Effect.gen(function* () {
      yield* land(tools, "land --ticket 7 --builder forge --reviewer loom as t7");
      yield* expect("the reviewer's turn ended with its cost not reported, and the flow heard it so", count(/loom's turn 1 ends: approved, cost not reported/u) === 1 && count(/t7 +hears reviewer's turn 1 cost: not reported/u) === 1);
      yield* expect("the budget check says so, and does not count it as zero", count(/budget check: spent at least \$2\.00 of \$50\.00; reviewer turn 1 not reported, not counted as \$0$/u) === 1);
      yield* expect("no line shows any cost as $0.00", count(/\$0\.00/u) === 0);
      yield* expect("the run landed", count(/t7 +emits done/u) === 1);
    }),
  ),
];

// ── the checker and the worst case, before any run ──────────────────────────

const data = resolve(parse(registry.scripts["land"]!), LAND_ARGS, registry.declarations);
const declarations = declarationsOf(registry, data);
console.log("══ land.fab, read and checked");
console.log(`   ${data.steps.length} steps: ${data.steps.map((step) => `${step.name} = ${step.program}${JSON.stringify(step.args)}`).join(", ")}`);
for (const edge of data.edges) console.log(`   ${edge.id.padEnd(3)} ${edge.text}`);
for (const input of data.inputs) console.log(`   in  ${input.text}   (takes ${JSON.stringify(input.take)})`);
const wrong = check(data, declarations, { file: true });
console.log(`   checker: ${wrong.length === 0 ? "no mistakes" : wrong.map((one) => `${one.code}: ${one.message}`).join("; ")}`);
const worst = worstCase(data);
console.log(`   worst case from the edges alone: ${worst.total} (${worst.parts.map((part) => `${part.times} from [${part.edge.from}: ${part.edge.event}]`).join(", ")})`);
const searched = worstCaseBySearch(data, declarations, "builder");
console.log(`   worst case by trying every run:  ${searched.most}`);
console.log(`   that run: ${searched.run.join(" > ")}`);
const own = scriptDeclaration(registry, "land");
console.log(`   the script's own declaration: args ${Object.keys(own.args).join(", ")}; inputs ${Object.entries(own.inputs).map(([name, fields]) => `${name} { ${Object.keys(fields).join(", ")} }`).join(", ")}; events ${Object.keys(own.events).join(", ")}`);
console.log("   not counted in the worst case: each input a person sends to the flow is one more send");

// The same file without its inputs line: the checker warns, and the script still runs.
const bare = resolve(parse(registry.scripts["bare"]!), LAND_ARGS, registry.declarations);
console.log("══ the same file without its inputs line");
for (const one of check(bare, declarationsOf(registry, bare), { file: true })) console.log(`   ${one.level}, ${one.code}: ${one.message}`);

// A file with a mistake in each rule, to see the checker name them.
const broken = registry.scripts["land"]!
  .replace("@ci: failed         -> @builder.fix { notes: why } max 3", "@ci: failed         -> @builder.fix max 3")
  .replace("@builder: stuck     -> stopped!\n", "")
  .replace(" max 1 then -> stopped!", "");
try {
  const bad = resolve(parse(broken), LAND_ARGS, registry.declarations);
  console.log("══ the same file with three mistakes");
  for (const one of check(bad, declarationsOf(registry, bad), { file: true })) console.log(`   ${one.level}, ${one.code}: ${one.message}`);
} catch (error) {
  console.log(`   ${String(error)}`);
}

const only = process.argv[2];
const picked = scenarios.filter((one) => only === undefined || one.key === only);
await Effect.runPromise(Effect.forEach(picked, (one) => one.run, { discard: true }));
console.log("\n══ every check, in one list");
for (const line of verdicts) console.log(line);
