import { expect, it } from "@effect/vitest";
import { Journal, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema, Stream } from "effect";

import * as reader from "./read_change_request.fab.ts";

type Look = reader.Look;
type Question = reader.Question;
const commitOf = (n: number) => n.toString(16).padStart(40, "0");
const briefOf = (ticket: number): Question["brief"] => ({
  ticket,
  revision: 1,
  author: { _tag: "human", id: "ada" },
  title: "Help " + ticket,
  titleVersion: 1,
  body: "",
  bodyVersion: 1,
  criteria: [],
  status: "triage",
  assignmentVersion: 1,
  links: [],
});

it.effect(
  "R6 type: one question in, five events that are all final, and nothing it needs names a host",
  () =>
    Effect.gen(function* () {
      const told = yield* Effect.fromResult(Program.inspect(reader.declaration));
      expect(told.name).toBe("read_change_request");
      expect(Object.keys(told.inputs).sort()).toEqual(["@followed", "read"]);
      expect(told.inputs["@followed"]?.actions).toEqual([]);
      expect(told.inputs["read"]?.actions).toEqual(["read_change_request"]);
      expect(Object.keys(told.events).sort()).toEqual([
        "absent",
        "closed",
        "merged",
        "open",
        "queued",
      ]);
      for (const [name, event] of Object.entries(reader.declaration.events))
        expect(Schema.resolveAnnotations(event)?.["final"], name).toBe(true);
      expect(told.needs.map(({ operation, version }) => [operation, version])).toEqual([
        ["read_change_request", "2"],
      ]);
    }),
);

/** Every wait, and two of a kind that differ. */
const waits: readonly Look[] = [
  { _tag: "waiting", why: [{ _tag: "host" }] },
  { _tag: "waiting", why: [{ _tag: "records" }] },
  { _tag: "waiting", why: [{ _tag: "publishing", writer: "a" }] },
  { _tag: "waiting", why: [{ _tag: "publishing", writer: "b" }, { _tag: "host" }] },
  { _tag: "waiting", why: [{ _tag: "ending", job: "old" }] },
  // As a project of version 1 saved it.
  { _tag: "waiting", why: [{ _tag: "branch", branch: "work/1" }] },
  { _tag: "waiting", why: [{ _tag: "branch", branch: "work/1", beside: true }] },
  { _tag: "waiting", why: [{ _tag: "leftover", branch: "work/1" }] },
  { _tag: "waiting", why: [{ _tag: "leftover", branch: "work/1", beside: true }] },
  { _tag: "waiting", why: [{ _tag: "missing", change: 7 }] },
];
const ends = ["absent", "open", "queued", "merged", "closed", "denied", "invalid"] as const;
type End = (typeof ends)[number];
const lookOf = (end: End, n: number): Look => {
  if (end === "denied" || end === "invalid") return { _tag: "refused", reason: end };
  if (end === "absent") return { _tag: end };
  return { _tag: end, change: n, patchSet: 2, commit: commitOf(n), others: [n + 1] };
};
/** What the one event of an answer says, or nothing for a refusal. */
const told = (end: End, n: number) => {
  if (end === "denied" || end === "invalid") return [];
  if (end === "absent") return [[end, { brief: briefOf(n) }]];
  if (end === "closed") return [[end, { why: "The change request was closed without a merge." }]];
  return [[end, { commit: commitOf(n) }]];
};

const upTo = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const move = Schema.Struct({
  kind: Schema.Literals(["ask", "wait", "wait", "a stranger"]),
  which: upTo(9),
  look: upTo(waits.length - 1),
});
const depth = (fast: number, full: number) => ({
  arbitrary: { seed: 3838, runs: runsFor({ fast, full }) },
});

// Plants: emit on `waiting`; answer the last question and not the named one; ask again with nothing seen.
it.effect.prop(
  "R6 each wait is kept and asked about again, and an answer leaves as one event with the brief of its own question",
  {
    moves: Arbitrary.array(Arbitrary.schema(move), { minLength: 1, maxLength: 12 }),
    end: Arbitrary.schema(Schema.Literals(ends)),
    last: Arbitrary.schema(upTo(9)),
  },
  ({ moves, end, last }) =>
    Effect.gen(function* () {
      const did: unknown[] = [];
      const ports: reader.Ports<never> = {
        follow: (question) => Effect.sync(() => void did.push(["follow", question])),
        emit: (name, body) => Effect.sync(() => void did.push([name, body])),
      };
      const model: Question[] = [];
      let state: ReadonlyArray<Question> = [];
      for (const [n, { kind, which, look: drawn }] of [
        { kind: "ask", which: 0, look: 0 } as const,
        ...moves,
      ].entries()) {
        const id = Program.DeliveryId.make("m" + n);
        const at = which % Math.max(1, model.length);
        if (kind === "ask") {
          const brief = briefOf(n + 1);
          state = yield* reader.step(ports, state, { _tag: "Asked", id, brief });
          model.push({ id, brief, seen: null });
          expect(did.splice(0)).toEqual([["follow", { id, brief, seen: null }]]);
        } else {
          const look = waits[drawn]!;
          const known = kind === "wait";
          const of = known ? model[at]!.id : id;
          state = yield* reader.step(ports, state, { _tag: "Answered", id: of, look });
          if (known) model[at] = { ...model[at]!, seen: look };
          expect(did.splice(0)).toEqual(known ? [["follow", model[at]]] : []);
        }
        expect(state).toEqual(model);
      }
      const asked = model[last % model.length]!;
      const look = lookOf(end, asked.brief.ticket);
      const answer = reader.step(ports, state, { _tag: "Answered", id: asked.id, look });
      if (look._tag === "refused")
        expect(yield* Effect.flip(answer)).toMatchObject({ _tag: "Refused", reason: look.reason });
      else yield* answer;
      expect(did).toEqual(told(end, asked.brief.ticket));
    }),
  depth(50, 400),
);

// Plants: make one event not final; answer a wait with a refusal; leave the reasons out of `outputs`.
it.effect.prop(
  "R6 the program itself: any row of waits, then one answer or a refusal, ends it once, also across restarts on one journal",
  {
    drawn: Arbitrary.array(Arbitrary.schema(upTo(waits.length - 1)), { maxLength: 5 }),
    end: Arbitrary.schema(Schema.Literals(ends)),
    // The host's answers that arrive before the project goes down, and so on after it. Zero answers is a restart in the wait itself.
    cuts: Arbitrary.array(Arbitrary.schema(upTo(2)), { minLength: 1, maxLength: 4 }),
  },
  ({ drawn, end, cuts }) =>
    Effect.gen(function* () {
      const program = yield* Effect.fromResult(
        Program.bind(
          { declaration: reader.declaration, implementation: reader.implementation },
          { name: "/packs/fabrika/work/read_change_request" },
        ),
      );
      const journal = yield* Journal;
      const calls: Parameters<reader.Follow["Service"]["call"]>[0][] = [];
      const shown: unknown[] = [];
      const brief = briefOf(12);
      const answers = [...drawn.map((at) => waits[at]!), lookOf(end, 12)];
      const asking = Program.deliver({ _tag: "read", data: { brief } } as const, {
        id: Program.DeliveryId.make("question"),
      });
      /** One life of the process, which gets this many of the host's answers. */
      const life = Effect.fnUntraced(function* (count: number, first = false) {
        const inputs = Stream.fromIterable([
          ...(first ? [asking] : []),
          ...Array.from({ length: count }, () => null),
        ]).pipe(
          Stream.rechunk(1),
          Stream.map((given) => {
            if (given) return given;
            const { token, id } = calls.at(-1)!;
            const look = answers.shift() ?? waits[0]!;
            return { _tag: "@followed", data: Tool.succeed(token, { id, look }) } as const;
          }),
        );
        const outputs = yield* inputs.pipe(
          program(),
          Stream.runCollect,
          Effect.provideService(
            reader.Follow,
            reader.Follow.of({
              contract: reader.follow,
              call: (input) => Effect.sync(() => void calls.push(input)),
            }),
          ),
          Effect.provideService(Journal, journal),
        );
        shown.push(...outputs);
      });
      yield* life(0, true);
      for (const count of cuts) yield* life(Math.min(count, answers.length));
      yield* life(answers.length);
      const { length } = calls;
      // What comes late finds it over: no new question, no second event.
      yield* life(1);
      expect(calls).toHaveLength(length);
      expect(new Set(calls.map(({ id }) => id)).size).toBe(1);
      expect(calls.every((call) => JSON.stringify(call.brief) === JSON.stringify(brief))).toBe(
        true,
      );
      expect(shown).toContainEqual({ answer: null });
      for (const at of drawn) expect(shown).toContainEqual({ answer: waits[at] });
    }).pipe(Effect.provide(Journal.layerMemory)),
  depth(40, 300),
);
