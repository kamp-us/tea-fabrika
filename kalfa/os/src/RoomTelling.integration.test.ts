import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { RoomPublication } from "./ExportRows.ts";
import { Script } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { open } from "./node.ts";
import { build, native, root, script } from "./Pack.test-support.ts";
import { setup, Told, wordsOf } from "./RoomFlow.test-support.ts";
import type { JobRow } from "./RoutingLedger.ts";
import { draws } from "./Tree.test-support.ts";
import { SendDoor, Tree } from "./Tree.ts";

/** One event of a step: of a kind of `Told`, a publication, or one with no words. */
type Event = typeof Told.Type | typeof RoomPublication.Type | "no words";
/** One row, as a person reads it: whose step says it, and what. An answer has the name of who gave it too. */
type Said = {
  readonly who: string;
  readonly text: string;
  readonly by?: string;
  readonly result?: string;
  readonly question?: true;
};

/** What each event leaves in the room, written by hand. A quiet one leaves nothing. */
const rowOf = (event: Event, by: string): Omit<Said, "who"> | undefined => {
  if (event === "no words") return { text: "plain" };
  if ("_tag" in event) {
    if (event._tag === "line") throw new Error("not told here");
    if (event._tag === "step") return { result: event.result, text: event.text };
    if (event._tag === "question") return { question: true, text: event.text };
    return event._tag === "answer" ? { by, text: event.text } : { text: event.text };
  }
  switch (event.kind) {
    case "quiet":
      return undefined;
    case "whole line":
      return { result: "failed", text: "failed to land: " + event.text };
    case "result apart":
      return { result: "passed", text: event.text };
    case "notice":
      return { text: event.text };
    case "question":
      return { question: true, text: event.text };
    default:
      return { text: "told" };
  }
};
/** The event of the script that passes each one on. Its own events have no words, whatever the step's say. */
const passed = (event: Event) =>
  event === "no words" ? "plain" : "_tag" in event ? "published" : "told";
const kinds = Told.fields.kind.literals;
const more = Arbitrary.array(
  Arbitrary.schema(Schema.Union([Told.fields.kind, Schema.Literal("no words")])),
  { maxLength: 4 },
);

// The two readers of a job, asked by the same people: a room's file, and the reply that a joined prompt prints. The steps of a real script
// say every kind of event. One step sits in a folder that one of the two people may not open: the first step, a middle one or the last.
// Plants: leave out one kind on one side; show the bare name of a quiet event on one side; tell a nested step's stop on one side; find the
// words of a step before the check of its folder; give the lines of the one who typed to the other one too; tell a typed line twice; leave out
// a row of the job at the prompt.
// The job ends with an event of its own, and its steps stop with it, or a step ends and the job ends after it.
for (const [place, order, ends] of [
  ["first", ["secret", "one", "two"], "step"],
  ["middle", ["one", "secret", "two"], "job"],
  ["last", ["one", "two", "secret"], "step"],
] as const)
  it.effect.prop(
    "W9 a joined prompt tells what a room's file tells, plus the lines its own reader typed and nothing else, and neither tells a step its reader may not open (" +
      place +
      ")",
    { ...draws, more },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* setup(draw);
        const text = "text-" + draw.word;
        const events: Record<string, readonly Event[]> = {
          one: [
            ...kinds.map((kind, i) => ({ kind, text: text + i })),
            "no words",
            { _tag: "step", at: 7, result: "failed", text },
            { _tag: "step", at: 7, result: "passed", text: "" },
            { _tag: "notice", at: 7, text: text + " told" },
            { _tag: "question", at: 7, question: "open", text: "Proceed?" },
            ...draw.more.map((kind, i) =>
              kind === "no words" ? kind : { kind, text: "more" + i + text },
            ),
          ],
          // It works, and says nothing.
          two: [],
          secret: (["notice", "result apart", "throws", "quiet"] as const).map((kind) => ({
            kind,
            text: "secret-sentinel",
          })),
          answer: [{ _tag: "answer", at: 7, question: "open", text: "Yes" }],
        };
        const asked: string[] = [];
        const stepOf = (name: string) => {
          const step = Program.make(name, {
            args: {},
            inputs: {
              tell: Schema.Struct({ list: Schema.String }).annotate({ actions: [] }),
              leave: Schema.Struct({}).annotate({ actions: [] }),
              finish: Schema.Struct({}).annotate({ actions: [] }),
            },
            outputs: {},
            events: {
              told: Program.say(Told, (data) => {
                asked.push(data.text);
                return wordsOf(data);
              }),
              published: RoomPublication,
              plain: Schema.Struct({}),
              over: Schema.Struct({}),
            },
            startup: { actions: [] },
            needs: [],
          });
          const implementation = Program.implement(step, {
            inputs: {
              tell: ({ list }) =>
                Effect.gen(function* () {
                  for (const event of events[list]!)
                    if (event === "no words") yield* Program.emit(step, "plain", {});
                    else if ("_tag" in event) yield* Program.emit(step, "published", event);
                    else yield* Program.emit(step, "told", event);
                }),
              leave: () => Process.finish,
              finish: () => Program.emit(step, "over", {}),
            },
          });
          return { declaration: step, implementation };
        };
        const pack = yield* build([
          native("tools/step", stepOf("step")),
          native("private/hidden", stepOf("hidden")),
          script(
            "task",
            [
              "from ./tools use step",
              "from ./private use hidden",
              ...order.map((name) => "inputs tell-" + name + " " + name + ".tell"),
              "inputs leave two.leave",
              "inputs finish one.finish",
              "outputs done {}",
              ...order.map((name) => (name === "secret" ? "hidden" : "step") + " as " + name),
              ...order.flatMap((name) => [
                "@" + name + ": told -> told-" + name,
                "@" + name + ": published -> published-" + name,
                "@" + name + ": plain -> plain-" + name,
                "@" + name + ": over -> " + (name === "one" ? "done!" : "over-" + name),
              ]),
            ].join("\n"),
          ),
        ]);
        for (const change of pack.changes) yield* f.change(change);
        const { tree, sendDoor } = yield* f.bind([f.host]);
        const hidden = (yield* tree.open(root + "/private")).read.room;
        yield* f.change({ _tag: "restricted", room: hidden });
        yield* f.setup(hidden);
        const { programs, versions, declaration } = yield* Script.prepare(pack, root, "task").pipe(
          Effect.provideService(Tree, tree),
        );
        const file = yield* fileOf;
        const options = { ...f.installed, file, programs, versions, senders: [f.host] as const };
        yield* Effect.scoped(open(options)).pipe(Effect.provideService(Tree, tree));
        yield* seed(file, f.ledger);
        const shell = {
          packs: new Map([["sample", pack]]),
          script: () => Effect.succeed(declaration),
        };
        let asks = 0;
        const rowsFor = (posts: NonNullable<Effect.Success<ReturnType<typeof open>>["posts"]>) =>
          Effect.gen(function* () {
            const read = yield* posts.open(f.path);
            const follow = delivery("ask" + asks++);
            return (yield* posts.followJobs({ read, follow, history: true })).rows;
          });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open(options);
            const prompt = yield* p.fabsh(shell).prompt(f.path);
            yield* prompt.line("from /packs/sample use task");
            expect(yield* prompt.line("task as after")).toMatchObject({ _tag: "accepted" });
            const [saved] = yield* p.find();
            yield* Effect.repeat(p.step(saved!.send), { until: (step) => !!step });
            /** Types a line, and waits until the prompt has as many more rows with this ending. */
            const type = Effect.fnUntraced(function* (line: string, end: string, count: number) {
              const has = (rows: readonly JobRow[]) =>
                rows.filter((row) => row.text.endsWith(end)).length;
              let rows = yield* rowsFor(p.posts!);
              const before = has(rows);
              expect(yield* prompt.line(line)).toMatchObject({ _tag: "accepted" });
              for (let i = 0; i < 100 && has(rows) < before + count; i++) {
                // A script hears of its step's events a moment later, by the clock.
                yield* TestClock.adjust("10 seconds");
                rows = yield* rowsFor(p.posts!);
              }
              expect(has(rows), line + "\n" + rows.map((row) => row.text).join("\n")).toBe(
                before + count,
              );
            });
            for (const name of order)
              yield* type(
                "@after tell-" + name + " --list " + name,
                name === "two" ? "two: running" : "-" + name,
                Math.max(1, events[name]!.length),
              );
            yield* type("@after tell-one --list answer", "published-one", 1);
            if (ends === "step") yield* type("@after leave", "ended (normal)", 2);
            else yield* type("@after finish", "done", 1);
          }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
        );
        const by = String(f.owner);
        const own = (text: string): Said => ({ who: "after", text });
        const speaks = (name: string, list = name): Said[] => [
          ...events[list]!.flatMap((event) => {
            const row = rowOf(event, by);
            return row ? [{ who: name, ...row }] : [];
          }),
          ...events[list]!.map((event) => own(passed(event) + "-" + name)),
        ];
        // What the host typed, in the place where each line stands at their prompt. Every other row is the job's.
        const line = (text: string): Said => ({ who: "typed", text: "@after " + text });
        const [first, ...later] = order.map((name) => [
          line("tell-" + name + " --list " + name),
          { who: name, text: "running" },
          ...speaks(name),
        ]);
        const whole: readonly Said[] = [
          first![0]!,
          own("running"),
          ...first!.slice(1),
          ...later.flat(),
          line("tell-one --list answer"),
          ...speaks("one", "answer"),
          ...(ends === "step"
            ? [line("leave"), { who: "two", text: "ended (normal)" }, own("ended (normal)")]
            : [line("finish"), { who: "one", text: "over" }, own("done")]),
        ];
        for (const [sender, sees] of [
          [f.host, true],
          [f.guest, false],
        ] as const) {
          asked.length = 0;
          const bound = yield* f.bind([sender]);
          const [prompted, lines] = yield* Effect.scoped(
            Effect.gen(function* () {
              const p = yield* open({ ...options, senders: [sender] });
              const read = yield* p.posts!.open(f.path);
              const { body } = yield* p.posts!.exportRoom(read, {
                format: "jsonl",
                includeMine: false,
              });
              return [yield* rowsFor(p.posts!), body.trimEnd().split("\n")] as const;
            }),
          ).pipe(
            Effect.provideService(Tree, bound.tree),
            Effect.provideService(SendDoor, bound.sendDoor),
          );
          const job = whole.filter(({ who }) => who !== "typed");
          // The file has a typed line for neither of them. The prompt has them all for the host, who typed them, and none for the guest.
          const expected = sees ? job : job.filter(({ who }) => who !== "secret");
          expect(
            prompted.map(({ step, result, text, question }) => ({ step, result, text, question })),
          ).toEqual(
            (sees ? whole : expected).map(({ who, by, result, text, question }) => {
              const nested = who === "after" || who === "typed" ? [] : [who];
              return result
                ? { step: nested[0], result, text }
                : { text: [...nested, ...(by ? [by] : []), text].join(": "), question };
            }),
          );
          const rows = lines.map((line) =>
            Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(line),
          );
          expect(
            rows.map(({ _tag, author, result, text }) => ({ _tag, author, result, text })),
          ).toEqual(
            expected.map(({ who, by, result, text, question }) => ({
              _tag: result ? "step" : question ? "question" : by ? "answer" : "notice",
              author: by ?? who,
              result,
              text,
            })),
          );
          expect(asked.some((text) => text === "secret-sentinel")).toBe(sees);
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    // Each run holds every kind, and there is one test for each place. The draws only add more events.
    { arbitrary: { runs: 2 } },
  );
