// PROTOTYPE, throwaway. Feeds fabsh lines on today's runtime and memory journal, and prints what it said about each.
// Run from kalfa/program: node prototype/fabsh/run.ts
import { Effect, Stream } from "effect";
import { Journal } from "../../src/index.ts";
import { Started } from "../input.ts";
import { known, Programs } from "./declarations.ts";
import { fabsh, Line } from "./fabsh.ts";

const lines: ReadonlyArray<[string, string]> = [
  [
    "the good line",
    "build --ticket 7 as b | review.check --by @scout as r1 { changes max 2 -> b.fix } | ci.check as c { red -> b.fix } | ask.question --who @umut as a { yes -> done, no -> stopped }",
  ],
  ["a typo in a program name", "biuld --ticket 7 as b | review.check --by @scout as r1"],
  ["an unknown arg, and a value of the wrong kind", "build --ticket seven --colour red as b"],
  ["an answer that does not exist", "build --ticket 7 as b | review.check --by @scout as r1 { chnages -> b.fix }"],
  ["an input that does not exist", "build --ticket 7 as b | review.check --by @scout as r1 { changes -> b.fxi }"],
  ["a value that does not fit", "build --ticket 7 as b | review.check --by @scout as r1 { approved -> b.fix }"],
  [
    "two reviewers: an AND split and an AND join",
    "build --ticket 7 as b { pushed -> r1.check & r2.check } ; review --by @scout as r1 { changes -> b.fix } ; review --by @umut as r2 { changes -> b.fix } ; { r1.approved & r2.approved -> c.check } ; ci as c { green -> done, red -> b.fix }",
  ],
  ["a name used twice", "build --ticket 7 as b | review.check --by @scout as b"],
  ["`|` into a step with no input named", "build --ticket 7 as b | review --by @scout as r1"],
];

const messages = [
  Started.make({}),
  ...lines.map(([, text]) => Line.make({ text, from: "@umut" })),
  { _tag: "down", ref: "ref-1", process: "flow-1", reason: { _tag: "noproc" } } as any,
];

const show = (text: string, said: { span: readonly [number, number]; message: string; expected: string; found: string }, mark: string) => {
  const [from, to] = said.span;
  console.log(`    ${text}`);
  console.log(`    ${" ".repeat(from)}${"^".repeat(Math.max(1, to - from))}`);
  console.log(`    ${mark} at ${from + 1}-${to}: ${said.message}`);
  console.log(`      expected ${said.expected}; found ${said.found}`);
};

const program = Effect.gen(function* () {
  let i = 0;
  let last = 0;
  yield* fabsh({})(Stream.fromIterable(messages)).pipe(
    Stream.runForEach((out: any) =>
      Effect.sync(() => {
        const m = messages[i++];
        if (m._tag === "started") return console.log("fabsh started\n");
        if (m._tag === "down") {
          return console.log(`down from flow-1 -> flows: ${out.flows.map((f: any) => `${f.name} ${f.status}`).join(", ")}`);
        }
        const entry = out.history[out.history.length - 1];
        if (out.history.length === last) return;
        last = out.history.length;
        console.log(`── ${lines[i - 2]![0]}: ${entry.ok ? `OK, started ${entry.flow}` : `${entry.problems.length} problem(s)`}`);
        for (const p of entry.problems) show(entry.text, p, "error");
        if (entry.ok) for (const w of entry.warnings) show(entry.text, w, "warning");
        if (entry.ok) {
          const flow = out.flows.find((f: any) => f.name === entry.flow);
          const data = flow.data;
          console.log(`    start: ${data.start}`);
          for (const [name, st] of Object.entries<any>(data.steps)) console.log(`    ${name}: ${JSON.stringify(st)}`);
          for (const j of data.joins) console.log(`    join: ${JSON.stringify(j)}`);
        }
        console.log("");
      }),
    ),
    Effect.provideService(Programs, known),
    Effect.provide(Journal.layerMemory),
  );
});

Effect.runPromise(program as any).catch((e) => {
  console.error(e);
  process.exit(1);
});
