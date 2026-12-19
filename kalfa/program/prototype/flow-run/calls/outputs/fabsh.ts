// Throwaway text prompt for two checked scripts. No network or repository operations.
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { Effect, Exit, Schema, Scope } from "effect";

import { compileEndings, projectOutput } from "../endings/compile.ts";
import { project, registry } from "../fixtures.ts";
import { Build } from "../portable/Build.ts";
import { direct } from "../portable/direct.ts";
import { Outcome, Work } from "../portable/turn.ts";
import { line } from "./line.ts";

const files = new Map([
  ["land", new URL("../replies/land.fab", import.meta.url)],
  ["read_ticket", new URL("../endings/read_ticket.fab", import.meta.url)],
]);
const services = { ...project, github: {} };
const available = new Set(["tracker", "github", "root", "forge", "scout"]);
const imported = new Set<string>();
const running = new Map<string, { run: ReturnType<typeof landing>; answer: Answer }>();
const print = (text: string) => console.log("  " + text);
const startExample = "land --ticket 7 --builder @forge --reviewer @scout as t7";
const fixExample = (name: string, answer?: Answer) => {
  const input = answer?.name ?? "fix";
  const field = answer ? Object.keys(answer.fields)[0] : "notes";
  return "@" + name + " " + input + " --" + field + ' "rename the flag to --dry-run"';
};
type Args = Record<string, string>;
type Flow = ReturnType<typeof compileEndings>;
type Answer = Flow["questions"][number]["routes"][number];

function ticket(value: string | undefined) {
  if (!value || !/^[1-9]\d*$/u.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("expected a ticket number, for example --ticket 7");
  return Number(value);
}

function load(program: string, args: Args) {
  const file = files.get(program);
  if (!file || !imported.has(program))
    throw Error(file ? "first type use " + program : "this example has land and read_ticket");
  const flow = compileEndings(program, readFileSync(file, "utf8"), registry, args, services);
  if (flow.diagnostics.length)
    throw Error(
      flow.diagnostics
        .map((d) => d.message)
        .join("\n")
        .trim(),
    );
  ticket(args.ticket);
  for (const [flag, type] of Object.entries(flow.visible.args)) {
    if (type.kind === "agent" && !["@forge", "@scout"].includes(args[flag] ?? ""))
      throw Error("--" + flag + " needs @forge or @scout in this example");
  }
  return flow;
}

function route(flow: Flow, from: string, event: string) {
  const matches = flow.data.edges.filter((e) => e.from === from && e.event === event);
  if (matches.length !== 1) throw Error("this example needs one route for @" + from + ": " + event);
  return matches[0]!;
}
function take(fields: Readonly<Args>, values: Args) {
  return Object.fromEntries(
    Object.entries(fields).map(([key, source]) => {
      if (!Object.hasOwn(values, source)) throw Error("missing " + source);
      return [key, values[source]!];
    }),
  );
}
function finish(name: string, answer: { event: string; payload: Record<string, unknown> }) {
  print("@" + name + " finished with " + answer.event + " " + JSON.stringify(answer.payload));
}

// The two reads use the same shared fixture. Only the named child ends.
function lookup(name: string, args: Args, flow?: Flow) {
  if (Object.keys(args).some((key) => key !== "ticket")) throw Error("read only takes --ticket");
  const n = ticket(args.ticket);
  const event = n === 7 ? "found" : "missing";
  const payload =
    n === 7
      ? { brief: { ticket: n, revision: 1, title: "Rename the preview flag" } }
      : { why: "No ticket " + n + " in the sample project" };
  if (!flow) return finish(name, { event, payload });
  const request = flow.data.calls[0];
  if (!request || request.process !== "tracker" || request.input !== "read")
    throw Error("expected a Tracker read");
  print("@tracker read --ticket " + n + " as " + request.name);
  const edge = route(flow, request.name, event);
  if (edge.target._tag !== "emit" || !edge.target.final) throw Error("expected an ending");
  print(edge.text);
  finish(name, projectOutput(edge.target, payload));
}

// Only the builder uses an Effect handler. The other three programs supply
// scripted events. The compiled file selects all destinations, caps and endings.
function* landing(name: string, flow: Flow): Generator<Answer, void, Args> {
  const step = flow.data.steps.find((s) => s.program === "build");
  if (!step) throw Error("expected a builder");
  const args = Schema.decodeUnknownSync(Schema.Struct(Build.args))({
    ticket: ticket(step.args.ticket),
    by: step.args.by,
  });
  const outcomes = Schema.decodeUnknownSync(Outcome);
  const events: (typeof Outcome.Type)[] = [];
  let round = 0;
  const requests = ["add a flag for preview mode", "document the flag", "choose a final flag name"];
  const work = Work.of(({ notes }) =>
    Effect.sync(() => {
      if (notes !== null) print("  builder received " + JSON.stringify({ notes }));
      return outcomes({ _tag: "pushed", head: "c" + ++round });
    }),
  );
  const scope = Effect.runSync(Scope.make());
  try {
    const inputs = Effect.runSync(
      Effect.gen(function* () {
        const start = yield* Build.Start;
        return yield* start(args, (e) => events.push(e));
      }).pipe(
        Effect.provide(direct),
        Effect.provideService(Work, work),
        Effect.provideService(Scope.Scope, scope),
      ),
    );
    const sendFix = (to: string, input: string, values: Args) => {
      if (to !== step.name || input !== "fix") throw Error("expected builder.fix");
      Effect.runSync(inputs.fix(Schema.decodeUnknownSync(Build.inputs.fix)(values)));
    };
    const nextPush = (): { from: string; event: string; values: Args } => {
      const e = events.shift();
      if (e?._tag !== "pushed") throw Error("expected a push from the sample builder");
      return { from: step.name, event: e._tag, values: { head: e.head } };
    };
    let current = nextPush();
    const used = new Map<string, number>();
    while (true) {
      const { from, event, values } = current;
      for (const e of flow.data.edges)
        if (e.cap?.per?.step === from && e.cap.per.event === event) used.delete(e.id);
      const edge = route(flow, from, event);
      const count = used.get(edge.id) ?? 0;
      const over = edge.cap !== null && count >= edge.cap.max;
      const target = over ? edge.cap!.exhausted : edge.target;
      if (edge.cap && !over) used.set(edge.id, count + 1);
      print(edge.text + (event === "pushed" ? "  // " + values.head : ""));
      if (target._tag === "emit" && target.final) {
        finish(name, projectOutput(target, values));
        return;
      }
      if (target._tag === "hole") {
        const question = flow.questions.find((q) => q.id === edge.id + (over ? ":then" : ""));
        const answer = question?.routes[0];
        if (!answer || answer.hops.length !== 1) throw Error("expected one public route for notes");
        const hop = answer.hops[0]!;
        print("Review asked again. @" + name + " is waiting for your notes.");
        print("Try " + fixExample(name, answer));
        const fields = yield answer;
        print(flow.data.inputs.find((i) => i.name === answer.name)!.text);
        sendFix(hop.to, hop.input, take(hop.take, fields));
        current = nextPush();
        continue;
      }
      if (target._tag !== "send") throw Error("unsupported route in sample");
      const data = take(target.take, values);
      const to = flow.data.steps.find((s) => s.name === target.to);
      if (!to) throw Error("unknown step");
      switch (to.program) {
        case "build":
          sendFix(to.name, target.input, data);
          current = nextPush();
          break;
        case "ci":
          current = { from: to.name, event: "passed", values: data };
          break;
        case "review": {
          const notes = requests.shift();
          current = notes
            ? { from: to.name, event: "changes", values: { ...data, notes } }
            : { from: to.name, event: "approved", values: data };
          break;
        }
        case "deliver":
          current = { from: to.name, event: "landed", values: data };
          break;
        default:
          throw Error("unsupported program " + to.program);
      }
    }
  } finally {
    Effect.runSync(Scope.close(scope, Exit.void));
  }
}

function advance(name: string, run: ReturnType<typeof landing>, args?: Args) {
  running.delete(name);
  const next = args ? run.next(args) : run.next();
  if (!next.done) running.set(name, { run, answer: next.value });
}

function submit(source: string) {
  const cmd = line(source);
  if (cmd.kind === "ignore") return;
  if (cmd.kind === "use") {
    for (const name of cmd.names)
      if (!files.has(name)) throw Error("this example has land and read_ticket");
    for (const name of cmd.names) imported.add(name);
    return;
  }
  const { name } = cmd;
  if (cmd.kind === "stop" || cmd.kind === "send") {
    const active = running.get(name);
    if (!active) throw Error("no waiting run named @" + name);
    if (cmd.kind === "stop") {
      active.run.return();
      running.delete(name);
      print("Stopped @" + name + ".");
      return;
    }
    const { run, answer } = active;
    const fields = Object.keys(answer.fields);
    if (
      cmd.input !== answer.name ||
      fields.length !== Object.keys(cmd.args).length ||
      fields.some((key) => !Object.hasOwn(cmd.args, key))
    ) {
      throw Error(
        "@" + name + " is waiting for " + answer.name + ". Try " + fixExample(name, answer),
      );
    }
    advance(name, run, cmd.args);
    return;
  }
  if (available.has(name) || running.has(name)) throw Error("@" + name + " is already in use");
  if (cmd.kind === "call") {
    if (cmd.process !== "tracker" || cmd.input !== "read")
      throw Error("this example supports @tracker read");
    return lookup(name, cmd.args);
  }
  const flow = load(cmd.program, cmd.args);
  if (cmd.program === "read_ticket") return lookup(name, cmd.args, flow);
  if (ticket(cmd.args.ticket) !== 7) throw Error("this landing example uses ticket 7");
  print("@" + name + " started " + cmd.program + ".fab");
  advance(name, landing(name, flow));
}

const prompt = "land-7> ";
const demo = ["use land", startExample, fixExample("t7")];
const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
function enter(text: string) {
  try {
    submit(text);
  } catch (e) {
    print("Refused. " + (e instanceof Error ? e.message : String(e)));
  }
}
console.log("fabsh prototype · local sample data · no GitHub writes");
if (process.argv.includes("--demo")) {
  for (const text of demo) {
    console.log(prompt + text);
    enter(text);
  }
} else {
  const io = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: tty,
    prompt,
  });
  if (tty) {
    console.log("Try these lines. Ctrl-D leaves this local example.");
    console.log("  use land\n  " + startExample);
    io.on("SIGINT", () => {
      io.write(null, { ctrl: true, name: "u" });
    });
    io.prompt();
  }
  io.on("line", (text) => {
    if (!tty) console.log(prompt + text);
    enter(text);
    if (tty) io.prompt();
  });
  await once(io, "close");
}
for (const { run } of running.values()) run.return();
