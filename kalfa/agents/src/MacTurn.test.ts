import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { IdentityUnavailable } from "@kalfa/identity";
import { StorageFailed } from "@kalfa/ledger";
import { Effect, Exit, Option, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { NoSession, type TurnId } from "./index.ts";
import { zero } from "./Ledger.test-support.ts";
import { AgentsUnavailable } from "./ledger.ts";
import { fixture } from "./Mac.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
/** Long enough for one look at the turns that wait. */
const look = Effect.andThen(TestClock.adjust("5 seconds"), rest);
const looks = Effect.gen(function* () {
  for (let i = 0; i < 4; i++) yield* look;
});

/** The real guard, with one turn that waits for the project's yes. */
const waiting = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* fixture(draw);
  const { parts } = f.paid;
  let yes = false;
  let wake: (() => void) | undefined;
  parts.decide = () =>
    Effect.sync(() =>
      yes ? { _tag: "yes" } : { _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } },
    );
  parts.changed = () =>
    Effect.callback<void>((resume) => {
      wake = () => resume(Effect.void);
    });
  const reference = yield* f.send();
  yield* reach("a wait for news", () => wake !== undefined);
  yield* rest;
  return {
    ...f,
    says: (next: boolean) => {
      yes = next;
    },
    reference,
    /** The project changed. It may say yes now. */
    news: Effect.gen(function* () {
      const ring = wake;
      wake = undefined;
      ring?.();
      yield* rest;
    }),
    outcomes: () => f.replies.filter((r) => r.reference === reference).map((r) => r.outcome),
    prompts: () => f.p.calls.filter((c) => c.method === "session/prompt").length,
  };
});
type World = Effect.Success<ReturnType<typeof waiting>>;

it.effect.prop(
  "A24 a turn that waits for news asks who may, and leaves its container alone",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* waiting(draw);
      const calls = f.box.calls.length;
      f.parts.at = () => Effect.fail(new Refused({ reason: "failed", detail: "" }));
      yield* looks;
      expect(f.box.calls).toHaveLength(calls);
      expect(f.outcomes()).toEqual([]);
      expect(f.refusals).toEqual([]);
      f.parts.at = () => Effect.void;
      f.says(true);
      yield* f.news;
      yield* looks;
      expect(f.outcomes()).toEqual(["ended"]);
      expect(f.prompts()).toBe(1);
      expect(f.refusals).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

const lost: Readonly<Record<string, (f: World) => Effect.Effect<unknown>>> = {
  "another payer": (f) =>
    Effect.sync(() => {
      f.change.current = (o) => ({ ...f.current(o), payer: f.other });
    }),
  "a revoked key": (f) => Effect.orDie(f.revoke()),
  "the room": (f) =>
    Effect.sync(() => {
      f.contributors.push(f.senders[0]!);
      f.grants.room = false;
    }),
};
for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "A24 lost access refuses a waiting turn once: " + name,
    { ...inputs, news: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* waiting(draw);
        expect(yield* f.host.said(f.reference)).toBeUndefined();
        yield* lose(f);
        f.says(true);
        if (draw.news) yield* f.news;
        yield* looks;
        expect(f.outcomes()).toEqual(["refused"]);
        // Nobody has the access any more, and the asker still learns that it was refused.
        expect(yield* f.host.said(f.reference)).toEqual({ how: "refused" });
        expect(f.refusals).toEqual(["access"]);
        expect(f.prompts()).toBe(0);
        expect(f.paid.asks).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );

/** Issues a prompt, lets something happen, and only then sends it to its agent. */
const between = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof fixture>>,
  happens: Effect.Effect<unknown>,
) {
  const data = yield* f.host.issue(f.origin, f.prompt);
  f.origins.set(data.reference, f.origin);
  yield* happens;
  yield* f.process.send(f.address, { _tag: "prompt", data }, { id: data.reference });
  return data.reference;
});
// Plant: drop a prompt nobody may send without a word.
for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "A24 a prompt that nobody may send by the time it is delivered is refused, and its end is saved: " +
      name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const reference = yield* between(f, lose(f as World));
        yield* looks;
        expect(yield* f.host.outcome(reference)).toEqual({ how: "refused" });
        expect(f.replies.map((r) => r.outcome)).toEqual(["refused"]);
        expect(f.refusals).toEqual(["access"]);
        expect(f.p.started).toEqual([]);
        expect(f.paid.asks).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );
// Plant: refuse for good what a later look can pass.
it.effect.prop(
  "A24 a prompt delivered while its container cannot start waits, and runs once it can",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const mend = { now: () => {} };
      const reference = yield* between(
        f,
        Effect.sync(() => (mend.now = block(f))),
      );
      yield* looks;
      expect(yield* f.host.outcome(reference)).toBeUndefined();
      expect(f.replies).toEqual([]);
      expect(f.refusals).toEqual([told]);
      mend.now();
      // A refused start is tried again after a minute.
      yield* TestClock.adjust("1 minutes");
      yield* looks;
      expect(yield* f.host.outcome(reference)).toMatchObject({ how: "ended" });
      expect(f.refusals).toEqual([told]);
    }).pipe(Effect.provide(services)),
  runs,
);
for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "C5 the last message needs the access its turn had: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* waiting(draw);
        f.says(true);
        yield* f.news;
        yield* looks;
        expect(yield* f.host.said(f.reference)).toEqual({
          how: "ended",
          reason: "end_turn",
          text: "",
          whole: true,
        });
        yield* lose(f);
        expect(yield* Effect.flip(f.host.said(f.reference))).toEqual(new NoSession());
      }).pipe(Effect.provide(services)),
    runs,
  );

type Fixture = Effect.Success<ReturnType<typeof fixture>>;
const offline = new StorageFailed({ cause: Redacted.make("offline") });
const shared = <K extends string>(on: Record<K, unknown>, name: K, put: unknown) => {
  const was = on[name];
  Object.assign(on, { [name]: put });
  return () => Object.assign(on, { [name]: was });
};
const down = "the agent's process is not up";
/** Trouble that passes. It says nothing about who may. */
const troubles: Readonly<Record<string, (f: Fixture) => () => void>> = {
  "identity storage is away": (f) =>
    shared(f.members, "view", Effect.fail(new IdentityUnavailable({ reason: offline }))),
  [down]: (f) => shared(f.process, "whereis", () => Effect.succeed(Option.none())),
  "the receiver cannot read who asked": (f) =>
    shared(f.sessions, "current", () => Effect.fail(new AgentsUnavailable({ reason: offline }))),
  "the receiver cannot read the room": (f) =>
    shared(f.sessions, "mayUse", () => Effect.fail(new AgentsUnavailable({ reason: offline }))),
};
/** Nothing of a job's container answers. Only a start asks for one. */
const blocked = "no container can start";
const told =
  "The agent did not start: the container tool gave no usable answer. It tries again by itself.";
const block = (f: Fixture) => {
  f.parts.at = () => Effect.fail(new Refused({ reason: "failed", detail: "" }));
  return () => {
    f.parts.at = () => Effect.void;
  };
};
const answered = { how: "ended", reason: "end_turn", text: "", whole: true };

for (const [name, fail] of Object.entries(troubles))
  it.effect.prop(
    "C5 trouble that passes says look again, tells nobody, and then the words are there: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const reference = yield* f.send();
        yield* looks;
        expect(yield* f.host.said(reference)).toEqual(answered);
        const mend = fail(f);
        for (let i = 0; i < 10; i++)
          expect(yield* Effect.flip(f.host.said(reference))).toBeInstanceOf(AgentsUnavailable);
        expect(f.refusals).toEqual([]);
        mend();
        expect(yield* f.host.said(reference)).toEqual(answered);
      }).pipe(Effect.provide(services)),
    runs,
  );

it.effect.prop(
  "C5 a read of the last message leaves the job's container alone, also while none can start",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const reference = yield* f.send();
      yield* looks;
      block(f);
      const calls = f.box.calls.length;
      for (let i = 0; i < 10; i++) expect(yield* f.host.said(reference)).toEqual(answered);
      expect(f.box.calls).toHaveLength(calls);
      expect(f.refusals).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "C5 a read also asks the host's own check, and its no tells nobody",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const reference = yield* f.send();
      yield* looks;
      f.grants.look = false;
      expect(yield* Effect.exit(f.host.said(reference))).toEqual(Exit.fail(new NoSession()));
      expect(f.refusals).toEqual([]);
      f.grants.look = true;
      expect(yield* f.host.said(reference)).toEqual(answered);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "C5 a final no tells nobody, however often it is asked and whatever else fails: " + name,
    { ...inputs, how: Schema.Literals(["nothing", down, blocked]) },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const reference = yield* f.send();
        yield* looks;
        yield* lose(f as World);
        const mend = draw.how === blocked ? block(f) : troubles[draw.how]?.(f);
        for (let i = 0; i < 10; i++)
          expect(yield* Effect.exit(f.host.said(reference))).toEqual(Exit.fail(new NoSession()));
        expect(f.refusals).toEqual([]);
        mend?.();
        if (name === "a revoked key") return;
        f.change.current = f.current;
        f.grants.room = true;
        expect(yield* f.host.said(reference)).toEqual(answered);
      }).pipe(Effect.provide(services)),
    runs,
  );

it.effect.prop(
  "A24 while the agent's process is not up, only a prompt waits: its state and a new cancel get a no",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* waiting(draw);
      const { turn } = Object(f.calls[0]) as { turn: TurnId };
      const cancel = f.host.issue(f.origin, { _tag: "cancel", turn });
      const mend = troubles[down]!(f);
      expect(yield* Effect.exit(f.host.state(f.reference))).toEqual(Exit.fail(new NoSession()));
      expect(yield* Effect.exit(cancel)).toEqual(Exit.fail(new NoSession()));
      yield* looks;
      expect(f.outcomes()).toEqual([]);
      mend();
      expect(yield* f.host.state(f.reference)).toEqual({ _tag: "idle" });
      yield* cancel;
    }).pipe(Effect.provide(services)),
  runs,
);

/** A prompt that was asked for and is not yet with the agent's step. */
const asked = Effect.fnUntraced(function* (f: Fixture) {
  const { reference } = yield* f.host.issue(f.origin, f.prompt);
  f.origins.set(reference, f.origin);
  const handOver = f.process.send(
    f.address,
    { _tag: "prompt", data: { reference } },
    { id: reference },
  );
  const outcomes = () => f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
  const prompts = () => f.p.calls.filter((c) => c.method === "session/prompt").length;
  return { reference, handOver, outcomes, prompts };
});

for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "A24 a prompt whose access is gone before its step hands it over is refused for good: " + name,
    { ...inputs, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const p = yield* asked(f);
        yield* lose(f as World);
        yield* p.handOver;
        yield* looks;
        expect(yield* f.host.said(p.reference)).toEqual({ how: "refused" });
        expect(p.outcomes()).toEqual(["refused"]);
        expect(f.refusals).toEqual(["access"]);
        f.change.current = f.current;
        f.grants.room = true;
        const host = draw.restart ? yield* f.connect() : f.host;
        yield* Effect.exit(host.provider.call(f.calls[0]!));
        yield* looks;
        expect(yield* host.said(p.reference)).toEqual({ how: "refused" });
        expect(new Set(p.outcomes())).toEqual(new Set(["refused"]));
        expect(p.prompts()).toBe(0);
        expect(f.paid.asks).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );

for (const [name, lose] of Object.entries(lost))
  it.effect.prop(
    "A24 a setting whose access is gone before its step hands it over is not kept: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const { reference } = yield* f.host.issue(f.origin, { _tag: "config", model: "any" });
        f.origins.set(reference, f.origin);
        const before = yield* all(f.local);
        yield* lose(f as World);
        yield* f.process.send(
          f.address,
          { _tag: "config", data: { reference } },
          { id: reference },
        );
        yield* looks;
        expect(f.calls.map((c) => c._tag)).toEqual(["config"]);
        expect(yield* f.host.provider.call(f.calls[0]!)).toBe(false);
        yield* looks;
        // A worker writes down that it began, with or without a request.
        const rows = (yield* all(f.local)).filter((row) => row.type !== "life");
        expect(rows).toEqual(before);
        expect(f.replies).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );

for (const [name, fail] of Object.entries({ ...troubles, [blocked]: block }))
  it.effect.prop(
    "A24 trouble that passes refuses no prompt while its step hands it over: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const p = yield* asked(f);
        const mend = fail(f);
        yield* p.handOver;
        yield* looks;
        expect(p.outcomes()).toEqual([]);
        expect(yield* f.host.said(p.reference)).toBeUndefined();
        expect((yield* all(f.local)).map((row) => row.type)).not.toContain("closed");
        expect(p.prompts()).toBe(0);
        mend();
        // A refused start is not tried again for a minute.
        if (name === blocked) yield* TestClock.adjust("1 minutes");
        yield* looks;
        expect(p.outcomes()).toEqual(["ended"]);
        expect(yield* f.host.said(p.reference)).toEqual(answered);
        expect(p.prompts()).toBe(1);
        expect(f.refusals).not.toContain("access");
      }).pipe(Effect.provide(services)),
    runs,
  );
