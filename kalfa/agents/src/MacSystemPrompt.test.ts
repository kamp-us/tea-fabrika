// What a job's session is told before any prompt, asked of the project at each start (ticket 4442). The two halves run as in
// MacApart.test.ts.
import { expect, it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import { Effect, Schema } from "effect";

import { NoSession } from "./index.ts";
import { fixture } from "./Mac.test-support.ts";
import { apart, minute } from "./MacApart.test-support.ts";
import { inputs as base, runs, services } from "./Program.test-support.ts";
import { all } from "./ProgramTurn.test-support.ts";

type World = Effect.Success<ReturnType<typeof apart>>;
const inputs = { ...base, brief: Schema.NonEmptyString };
const wire = (text: string) => ({ mode: "append", content: [{ type: "text", text }] });
/** Each start of a session on the wire, with the text it had. */
const starts = ({ p }: Pick<World, "p">) =>
  p.calls
    .filter(({ method }) => method.startsWith("session/") && method !== "session/prompt")
    .map(({ method, params }) => [method, Object(params).systemPrompt]);
const unsupported =
  "The agent did not start: its harness cannot take a role's brief. Summon the agent with another harness, then start this job again.";
const zero = Revision.make(0);
const wait = { _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } } as const;

/** One turn is over, and the next one waits for the project's yes as its process ends. */
const cut = Effect.fnUntraced(function* (f: World) {
  const old = yield* f.life();
  const first = yield* f.send();
  yield* minute;
  expect(f.answers(first)).toEqual(["ended"]);
  const { decide } = f.paid.parts;
  f.paid.parts.decide = () => Effect.succeed(wait);
  const next = yield* f.send();
  yield* minute;
  old.end();
  f.paid.parts.decide = decide;
  expect(f.answers(next)).toEqual([]);
  expect(f.prompts()).toBe(1);
  return { first, next };
});

it.effect.prop(
  "B2 a process that takes up a cut job tells its session the same text again, and nothing else holds it",
  { ...inputs, reopen: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const text = "brief-" + draw.brief;
      const asked: unknown[] = [];
      f.brief.of = (origin) => {
        asked.push({ start: origin.start, work: origin.work });
        return Effect.succeed(text);
      };
      const { first, next } = yield* cut(f);
      const { host } = yield* f.life();
      if (draw.reopen) yield* host.reopen(f.origin, first);
      yield* host.takeUp;
      yield* minute;
      expect(f.answers(next)).toEqual(["ended"]);
      expect(f.prompts()).toBe(2);
      expect(starts(f)).toStrictEqual([
        ["session/new", wire(text)],
        ["session/resume", wire(text)],
      ]);
      // Once for each start, by the job the project knows it under.
      const { start, work } = f.origin;
      expect(asked).toEqual([
        { start, work },
        { start, work },
      ]);
      expect(JSON.stringify(yield* all(f.local))).not.toContain("brief-");
      expect(f.errors).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const [what, other] of [
  ["another text", (text: string) => Effect.succeed(text + "!")],
  ["no text", () => Effect.succeed(null)],
  ["a final no", () => new NoSession()],
] as const)
  it.effect.prop(
    "B4 a job that is taken up is refused, and no harness starts, when the project now answers with " +
      what,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* apart(draw);
        f.brief.of = () => Effect.succeed(draw.brief);
        const { next } = yield* cut(f);
        f.brief.of = () => other(draw.brief);
        const { length } = f.p.started;
        const { host } = yield* f.life();
        yield* host.takeUp;
        yield* minute;
        expect(f.answers(next)).toEqual(["refused"]);
        expect(f.p.started).toHaveLength(length);
        expect(f.prompts()).toBe(1);
      }).pipe(Effect.provide(services)),
    runs,
  );

for (const at of ["its first start", "a later process"] as const)
  it.effect.prop(
    "B5 while the project does not say what a session is told, the prompt waits and no harness starts, and then it runs once: " +
      at,
    { ...inputs, minutes: Schema.Literals([1, 3]) },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* apart(draw);
        f.brief.of = () => Effect.succeed(draw.brief);
        let reference;
        if (at === "its first start") {
          f.door.lost = ({ what }) => (what === "systemPrompt" ? "away" : undefined);
          reference = yield* f.send();
        } else {
          reference = (yield* cut(f)).next;
          f.door.lost = ({ what }) => (what === "systemPrompt" ? "away" : undefined);
          yield* (yield* f.life()).host.takeUp;
        }
        const before = [f.p.started.length, f.prompts()];
        for (let i = 0; i < draw.minutes; i++) yield* minute;
        expect([f.p.started.length, f.prompts()]).toEqual(before);
        expect(f.answers(reference)).toEqual([]);
        f.door.lost = undefined;
        yield* minute;
        expect(f.answers(reference)).toEqual(["ended"]);
        expect([f.p.started.length, f.prompts()]).toEqual(before.map((n) => n + 1));
        expect(starts(f).at(-1)?.[1]).toStrictEqual(wire(draw.brief));
      }).pipe(Effect.provide(services)),
    runs,
  );

it.effect.prop(
  "B5 a final no refuses the turn: no harness, no container, nothing paid, and it is not asked again",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      let asked = 0;
      f.brief.of = () => {
        asked++;
        return new NoSession();
      };
      const reference = yield* f.send();
      yield* minute;
      yield* minute;
      expect(f.answers(reference)).toEqual(["refused"]);
      expect(asked).toBe(1);
      expect(f.entered).toEqual([]);
      expect(f.box.running(f.job.home.name)).toBe(false);
      expect(f.paid.asks).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "B3 a harness that cannot take a brief is refused with a sentence that says so, once, and nothing is paid",
  { ...inputs, later: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      f.brief.of = () => Effect.succeed(draw.brief);
      let reference;
      if (draw.later) {
        reference = (yield* cut(f)).next;
        f.brief.taken = false;
        f.paid.asks.length = 0;
        yield* (yield* f.life()).host.takeUp;
      } else {
        f.brief.taken = false;
        reference = yield* f.send();
      }
      yield* minute;
      yield* minute;
      expect(f.answers(reference)).toEqual(["refused"]);
      expect(f.door.told).toEqual([{ reference, why: unsupported }]);
      expect(f.p.calls.at(-1)?.method).toBe("initialize");
      expect(f.paid.asks).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "B3 with the project in this process its person reads that sentence, and an agent without a brief works on that harness",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      f.brief.taken = false;
      f.brief.of = () => Effect.succeed(draw.brief);
      expect((yield* f.finish())?.outcome).toBe("refused");
      expect(f.inbox.get(f.work.starter)).toEqual([unsupported]);
      expect(starts(f)).toEqual([]);
      f.brief.of = () => Effect.succeed(null);
      f.errors.length = 0;
      expect((yield* f.finish())?.outcome).toBe("ended");
      expect(starts(f)).toEqual([["session/new", undefined]]);
      expect(f.refusals).toEqual([unsupported]);
    }).pipe(Effect.provide(services)),
  runs,
);
