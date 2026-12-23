// The laws of a session home over a stand-in for the container tool. `Mac.integration.test.ts` has the same homes in real
// containers. The titles say "session home", since `MacShare.test.ts` has laws of its own under some of these numbers.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { AgentId } from "@kalfa/identity";
import { Effect, Exit, Fiber, Layer, Schema, Scope, Tracer } from "effect";
import { TestClock } from "effect/testing";

import { NoSession } from "./index.ts";
import { makeHistory } from "./ledger.ts";
import { fixture, homeOf, type Point, points, put, said } from "./Mac.test-support.ts";
import { guard } from "./mac/guard.ts";
import { layer, options } from "./Peer.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";
import { checkWork, Turns } from "./program.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
type World = Effect.Success<ReturnType<typeof fixture>>;

/** The lines a person was promised, one for each reason a container can be refused. */
const LINES: Readonly<Record<Refused["reason"], string>> = {
  missing:
    "The agent did not start: this computer cannot run the container tool that keeps agents apart. It tries again by itself.",
  image:
    "The agent did not start: the approved agent image is not on this computer. It tries again by itself.",
  foreign:
    "The agent did not start: something else on this computer has its container's name. It tries again by itself.",
  lost: "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.",
  mounted:
    "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.",
  rights:
    "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.",
  unproven:
    "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.",
  rules:
    "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.",
  reachable:
    "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.",
  failed:
    "The agent did not start: the container tool gave no usable answer. It tries again by itself.",
};
const reasons = Object.keys(LINES) as Refused["reason"][];

/** Time for one more look at every turn that waits. */
const look = Effect.andThen(TestClock.adjust("5 seconds"), rest);
/** Longer than a refused start is left alone. */
const minute = Effect.gen(function* () {
  yield* TestClock.adjust("56 seconds");
  yield* rest;
  yield* look;
  yield* look;
});
const outcomes = (f: World, reference: string) =>
  f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
const answered = (f: World, reference: string) =>
  reach("the answer of the turn", () => outcomes(f, reference).length > 0);
/** One whole turn. Unlike `finish` it goes on after a failure the private log has heard. */
const ended = Effect.fnUntraced(function* (f: World, work = f.work, text = f.prompt.text) {
  const reference = yield* f.send(work, text);
  yield* answered(f, reference);
  expect(outcomes(f, reference)).toEqual(["ended"]);
});
const prompts = (f: World) =>
  f.p.calls
    .filter((c) => c.method === "session/prompt")
    .map((c): string => Object(c.params).prompt[0].text);
/** What the project put there, by the job's own words. */
const filled = ({ folder }: ReturnType<typeof homeOf>, job: string) => [
  [folder + "/first", "files of " + job],
  [folder + "/second", "more files of " + job],
];

/** What must hold of one job's home, however often its process ended on the way. */
const kept = (f: World) => {
  const { home, work } = f.job;
  const calls = f.box.calls.filter((c) => c.name === home.name).map((c) => c.what);
  expect(f.box.made).toEqual([home.name]);
  expect(calls.lastIndexOf("make"), "made after an open").toBeLessThan(calls.indexOf("open"));
  expect(f.fills.map((fill) => fill.used)).not.toContain(true);
  expect([...f.box.files(home.name)!]).toEqual(filled(home, work.job));
  expect(f.box.specOf(home.name)).toMatchObject({
    labels: { "kalfa.session": home.digest, "kalfa.project": f.request.project },
    size: "1G",
  });
  expect(f.entered).toContainEqual({ folder: home.folder, name: home.name });
  // Each harness ran in the container of its own folder.
  for (const { folder, name } of f.entered) expect(name).toBe("kalfa-" + folder.slice(9, 41));
};

const few = { arbitrary: { runs: 4 } };
/** From here the prompt may have reached the harness, so nothing sends it again. */
const claimed = (at: Point) => points.indexOf(at) >= points.indexOf("after dispatch");
for (const at of points)
  it.effect.prop(
    "session home S1 a process that ends " + at + " loses nothing, and the next one goes on",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const reference = yield* f.issue();
        const old = yield* f.life(at);
        yield* f.deliver(reference);
        yield* reach("the end of the process " + at, old.gone);
        yield* rest;
        const now = yield* f.life();
        yield* now.moved;
        yield* answered(f, reference);
        const cut = claimed(at) && at !== "after ended";
        expect(outcomes(f, reference)[0]).toBe(cut ? "stuck" : "ended");
        expect(prompts(f)).toEqual(at === "after dispatch" ? [] : [f.prompt.text]);
        // The job goes on in the same session, without anyone's help on the computer.
        if (claimed(at)) yield* now.host.reopen(f.origin, reference);
        const next = yield* f.send(f.work, "next" + draw.text);
        yield* answered(f, next);
        expect(outcomes(f, next)).toEqual(["ended"]);
        kept(f);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S1 a process that ends after a request was saved leaves the home to the same job",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const old = yield* f.life("after allocated" as Point);
      yield* Effect.forkChild(f.issue(), { startImmediately: true });
      yield* reach("the end of the process", old.gone);
      yield* f.life();
      expect(yield* f.finish()).toMatchObject({ outcome: "ended" });
      expect((yield* all(f.local)).filter((r) => r.type === "allocated")).toHaveLength(1);
      kept(f);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S1 a process that ends in the middle of a turn, or before it closed its container, is followed by the same session",
  { ...inputs, busy: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const old = yield* f.life();
      if (draw.busy) f.answers.prompt = () => {};
      const reference = yield* f.send();
      yield* reach("the prompt", () => f.job.wires.length > 0);
      if (!draw.busy) yield* answered(f, reference);
      old.end();
      expect(f.box.running(f.job.home.name)).toBe(true);
      f.answers.prompt = (wire) => wire.respond({ stopReason: "end_turn" });
      const now = yield* f.life();
      yield* now.moved;
      yield* answered(f, reference);
      yield* rest;
      expect(outcomes(f, reference)[0]).toBe(draw.busy ? "stuck" : "ended");
      yield* now.host.reopen(f.origin, reference);
      yield* ended(f, f.work, "next");
      expect(prompts(f)).toEqual([f.prompt.text, "next"]);
      expect(f.p.calls.filter((c) => c.method === "session/new")).toHaveLength(1);
      expect(f.p.calls.filter((c) => c.method === "session/resume")).toHaveLength(1);
      kept(f);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S3 another caller or another job is refused before any call to the container tool",
  { ...inputs, started: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { origin, work, host } = f;
      const reference = draw.started ? (yield* f.finish())!.reference : yield* f.issue();
      const calls = f.box.calls.length;
      const entered = f.entered.length;
      const auth = f.current(origin);
      const strangers = [
        { ...origin, caller: "other" },
        ...[
          { starter: f.human },
          { agent: AgentId.make(draw.id + "x") },
          { room: "other" },
          { job: "other" },
          { role: "other" },
        ].map((change) => ({ ...origin, work: { ...work, ...change } })),
      ];
      for (const stranger of strangers) {
        yield* Effect.flip(host.home(stranger));
        // The receiver knows the real asker, whatever this origin says.
        f.change.current = () => auth;
        yield* Effect.flip(host.issue(stranger, f.prompt));
        yield* Effect.flip(host.reopen(stranger, reference));
        // And if it is taken in, the saved home still has one owner.
        f.change.current = f.current;
        yield* Effect.flip(host.reopen(stranger, reference));
      }
      yield* Effect.flip(host.issue(strangers[0]!, f.prompt));
      for (const patch of [
        ...strangers.map((stranger) => ({ origin: stranger })),
        { senders: [] },
        { senders: [f.senders[0]!] },
        { owner: f.other },
        { payer: f.other },
      ]) {
        f.change.current = () => ({ ...auth, ...patch });
        yield* Effect.flip(host.issue(origin, f.prompt));
        yield* Effect.flip(host.state(reference));
        yield* Effect.flip(host.reopen(origin, reference));
      }
      f.change.current = () => ({ ...auth, payer: f.other });
      if (!draw.started) {
        yield* f.deliver(reference);
        yield* reach("a refusal", () => f.errors.length > 0 || f.replies.length > 0);
      }
      yield* look;
      expect(f.box.calls).toHaveLength(calls);
      expect(f.entered).toHaveLength(entered);
      expect(f.refusals.every((words) => words === "access")).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

for (const at of ["after make", "after began", "after filled"] as const)
  it.effect.prop(
    "session home S4 a volume that goes " + at + " is made only if no container was open before",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const { home } = f.job;
        const reference = yield* f.issue();
        const old = yield* f.life(at);
        yield* f.deliver(reference);
        yield* reach("the end of the process", old.gone);
        yield* rest;
        if (at === "after make") {
          // Someone clears the computer: the container goes with its volume.
          f.box.clear(home.name);
        } else f.box.lose(home.name);
        const now = yield* f.life();
        yield* now.moved;
        if (at === "after make") {
          yield* answered(f, reference);
          expect(outcomes(f, reference)).toEqual(["ended"]);
          expect(f.refusals).toEqual([]);
          expect(f.fills).toMatchObject([{ found: "", used: false }]);
          return;
        }
        yield* reach("a refusal", () => f.refusals.length > 0);
        yield* minute;
        yield* minute;
        expect(f.refusals).toEqual([LINES.lost]);
        expect(f.box.files(home.name)).toBeUndefined();
        expect(f.box.made).toEqual([home.name]);
        expect(f.entered).toEqual([]);
        expect(outcomes(f, reference)).toEqual([]);
        expect(f.box.count("open")).toBeGreaterThan(1);
        // A stop of the job ends it, as the words say.
        yield* f.stop(draw.id).pipe(Effect.provideService(Turns, f.provider), Effect.orDie);
        const calls = f.box.calls.length;
        yield* minute;
        yield* minute;
        expect(f.box.calls).toHaveLength(calls);
        expect(f.box.files(home.name)).toBeUndefined();
      }).pipe(Effect.provide(services)),
    few,
  );

const spelled = (value: string) => [
  value,
  encodeURIComponent(value),
  ...(["base64", "base64url", "hex"] as const).map((format) => Buffer.from(value).toString(format)),
];
for (const how of ["passes", "is refused", "dies"] as const)
  it.effect.prop(
    "session home S8 a login goes in over standard input and into nothing that is kept or shown, when it " +
      how,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const secret = "made up/" + draw.n + "+" + crypto.randomUUID();
        const spans: Tracer.NativeSpan[] = [];
        const tracer = Tracer.make({
          span: (given) => {
            const span = new Tracer.NativeSpan(given);
            spans.push(span);
            return span;
          },
        });
        const f = yield* Effect.gen(function* () {
          const f = yield* fixture(draw);
          let broken = how !== "passes";
          f.parts.signIn = Effect.fnUntraced(function* (home) {
            yield* put(home, "/session/login", secret);
            if (!broken) return;
            if (how === "dies") return yield* Effect.die(new Error("cannot use " + secret));
            return yield* new Refused({ reason: "failed", detail: "cannot use " + secret });
          });
          const reference = yield* f.send();
          if (broken) {
            yield* reach("a failure", () => f.errors.length > 0);
            broken = false;
            yield* minute;
          }
          yield* answered(f, reference);
          expect(outcomes(f, reference)).toEqual(["ended"]);
          return f;
        }).pipe(Effect.provideService(Tracer.Tracer, tracer));
        expect(f.box.files(f.job.home.name)!.get("/session/login")).toBe(secret);
        // The person who pays signs in, and not the one who asked.
        expect(f.human).not.toBe(f.other);
        for (const { owner, origin } of f.signIns) {
          expect(owner).toBe(f.human);
          expect(origin.work.starter).toBe(f.other);
        }
        // Once before each harness, and once for the start that failed.
        expect(f.signIns).toHaveLength(how === "passes" ? 1 : 2);
        const shown = inspect(
          [spans, f.errors, f.refusals, f.box.calls, yield* all(f.local), yield* all(f.book)],
          { depth: null, maxArrayLength: null, maxStringLength: null },
        );
        expect(shown).toContain(f.job.home.digest);
        for (const text of spelled(secret)) expect(shown).not.toContain(text);
      }).pipe(Effect.provide(services)),
    few,
  );

const ends = ["ended", "canceled", "broken", "stopped"] as const;
it.effect.prop(
  "session home S9 ten jobs in a row each get an empty home of their own, however the one before ended",
  { ...inputs, how: Schema.Array(Schema.Literals(ends)).check(Schema.isBetweenLength(10, 10)) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      let from = f.origin;
      const homes = new Map<string, string>();
      for (const [i, how] of draw.how.entries()) {
        const work = { ...f.work, agent: from.work.agent, job: f.work.job + "/" + i };
        const home = homeOf({ ...from, work });
        homes.set(home.name, work.job);
        f.answers.prompt = (wire) =>
          how === "broken" ? wire.respond("eof") : wire.respond({ stopReason: "end_turn" });
        f.parts.at = (moment) =>
          how === "canceled" && moment === "before open"
            ? Effect.fail(new Refused({ reason: "rules", detail: "gone" }))
            : Effect.void;
        const reference = yield* f.send(work, "work", from);
        if (how === "canceled") {
          yield* reach("a refusal", () => f.refusals.length > 0);
          f.refusals.length = 0;
          yield* cancel(f, reference);
          yield* rest;
          expect(outcomes(f, reference)).toEqual(["refused"]);
          expect(f.box.files(home.name)!.size).toBe(0);
          continue;
        }
        yield* answered(f, reference);
        expect(outcomes(f, reference)[0]).toBe(how === "broken" ? "stuck" : "ended");
        expect(f.fills.at(-1)).toEqual({ job: work.job, found: "", used: false });
        expect(f.entered.at(-1)).toEqual({ folder: home.folder, name: home.name });
        if (how !== "stopped") continue;
        yield* f.stop(from.work.agent).pipe(Effect.provideService(Turns, f.provider), Effect.orDie);
        const agent = AgentId.make("next-" + i);
        const { id: start } = yield* f.summon(agent);
        from = { ...from, start, work: { ...from.work, agent } };
      }
      expect(homes.size).toBe(10);
      expect(f.box.names().sort()).toEqual([...homes.keys()].sort());
      expect(f.box.made).toHaveLength(10);
      for (const [name, job] of homes)
        expect(
          [...f.box.files(name)!.values()].every((text) => text.endsWith("files of " + job)),
        ).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

/** Sends a cancel for a prompt, as the person would. */
const cancel = Effect.fnUntraced(function* (f: World, reference: string) {
  const asked = f.calls.find((c) => c.reference === reference);
  const { turn } = Object(asked);
  const from = f.origins.get(reference)!;
  const sent = yield* f.host.issue(from, { _tag: "cancel", turn });
  f.origins.set(sent.reference, from);
  yield* f.process.send(
    f.address,
    { _tag: "cancel", data: { reference: sent.reference } },
    { id: sent.reference },
  );
  yield* reach("the cancel", () => f.calls.some((c) => c.reference === sent.reference));
});

/** Makes one part of a start fail, until the answer is called. */
const parts = ["make", "open", "fill", "the sign-in"] as const;
const fail = (
  f: World,
  part: (typeof parts)[number],
  effect: Effect.Effect<never, Refused | NoSession>,
) => {
  let broken = true;
  const now = Effect.suspend(() => (broken ? effect : Effect.void));
  const { name } = f.job.home;
  if (part === "make" || part === "open")
    f.parts.at = (moment, of) =>
      moment === "before " + part && of === name
        ? (now as Effect.Effect<void, Refused>)
        : Effect.void;
  if (part === "fill")
    f.parts.fill = (o) =>
      o.work.job === f.work.job && o.work.role === f.work.role ? now : Effect.void;
  if (part === "the sign-in")
    f.parts.signIn = (_, { origin: o }) => (o.work.role === f.work.role ? now : Effect.void);
  return () => {
    broken = false;
  };
};

for (const act of ["mend", "cancel", "stop", "lost access"] as const)
  it.effect.prop(
    "session home S10 a refused start holds its turn and no other, and is told once in words: " +
      act,
    { ...inputs, reason: Schema.Literals(reasons), part: Schema.Literals(parts) },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const line = LINES[draw.reason];
        const mend = fail(
          f,
          draw.part,
          Effect.fail(new Refused({ reason: draw.reason, detail: "private-detail" })),
        );
        const reference = yield* f.send();
        yield* reach("a refusal", () => f.refusals.length > 0);
        expect(f.box.running(f.job.home.name)).toBe(false);
        // Another job of the same agent goes on meanwhile.
        const other = f.jobs[1]!;
        yield* ended(f, other.work, "other");
        yield* minute;
        yield* minute;
        expect(outcomes(f, reference)).toEqual([]);
        expect(f.p.started).toEqual([]);
        expect(f.refusals).toEqual([line]);
        expect(inspect(f.errors, { depth: null })).toContain(
          draw.part === "the sign-in" ? "at the sign-in" : "private-detail",
        );
        if (act === "mend") {
          mend();
          yield* minute;
          expect(outcomes(f, reference)).toEqual(["ended"]);
          expect(prompts(f)).toEqual([f.prompt.text]);
          expect(f.refusals).toEqual([line]);
          kept({ ...f, box: only(f) });
          return;
        }
        const calls = f.box.calls.length;
        if (act === "cancel") {
          yield* cancel(f, reference);
          yield* rest;
          // The cancel itself started nothing.
          expect(f.box.calls).toHaveLength(calls);
        }
        if (act === "stop")
          yield* f.stop(draw.id).pipe(Effect.provideService(Turns, f.provider), Effect.orDie);
        if (act === "lost access") f.change.current = (o) => ({ ...f.current(o), payer: f.other });
        yield* minute;
        // A stopped agent has no step left to hear it.
        const over = act === "stop" ? [] : ["refused"];
        expect(outcomes(f, reference)).toEqual(over);
        const last = f.box.calls.length;
        mend();
        f.change.current = f.current;
        yield* minute;
        expect(outcomes(f, reference)).toEqual(over);
        expect(f.box.calls).toHaveLength(last);
        expect(f.p.started).toEqual([]);
        expect(f.refusals).toEqual(act === "lost access" ? [line, "access"] : [line]);
      }).pipe(Effect.provide(services)),
    { arbitrary: { runs: 8 } },
  );
/** The first job's part of the computer. */
const only = (f: World): World["box"] => {
  const { name } = f.job.home;
  return { ...f.box, made: f.box.made.filter((one) => one === name) };
};

it.effect.prop(
  "session home S10 a refusal is news again once a start has passed",
  { ...inputs, reason: Schema.Literals(reasons) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const refused = new Refused({ reason: draw.reason, detail: "" });
      let mend = fail(f, "open", Effect.fail(refused));
      const reference = yield* f.send();
      yield* reach("a refusal", () => f.refusals.length > 0);
      mend();
      // The container opens, but the harness fails in it. By the next try the container is refused again.
      f.parts.harness = Effect.suspend(() => {
        f.parts.harness = Effect.void;
        mend = fail(f, "open", Effect.fail(refused));
        return Effect.die(new Error("the harness died"));
      });
      yield* minute;
      yield* minute;
      expect(f.entered).toHaveLength(1);
      expect(f.refusals).toEqual([LINES[draw.reason], LINES[draw.reason]]);
      mend();
      yield* minute;
      expect(outcomes(f, reference)).toEqual(["ended"]);
      expect(f.refusals).toHaveLength(2);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect("session home S10 a failed start leaves the container tool alone for a minute", () =>
  Effect.gen(function* () {
    const ways = {
      refused: Effect.fail(new Refused({ reason: "rules", detail: "" })),
      "our own fault": Effect.die(new Error("our own fault")),
    };
    for (const part of parts)
      for (const [way, effect] of Object.entries(ways)) {
        const what = part + ", " + way;
        yield* Effect.gen(function* () {
          const f = yield* fixture({
            human: "h",
            name: "n",
            id: AgentId.make("a"),
            n: 1,
            text: "",
          });
          fail(f, part, effect);
          yield* f.send();
          yield* reach("a failure", () => f.errors.length > 0);
          const before = f.box.calls.length;
          for (let i = 0; i < 11; i++) yield* look;
          expect(f.box.calls, what).toHaveLength(before);
          for (let i = 0; i < 48; i++) yield* look;
          const tried = f.box.count(part === "make" ? "make" : "open");
          expect(tried, what).toBeGreaterThan(3);
          expect(tried, what).toBeLessThan(7);
        }).pipe(Effect.scoped, Effect.provide(services));
      }
  }),
);

for (const at of ["fill", "the sign-in", "who may", "the host's check"] as const)
  it.effect.prop(
    "session home S10 a fault of ours holds the turn, is tried again and is told to nobody: in " +
      at,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const reference = yield* f.issue();
        const fault = Effect.die(new Error("our own fault"));
        let mend: () => void;
        if (at === "fill" || at === "the sign-in") mend = fail(f, at, fault);
        else if (at === "who may") {
          f.change.before = (action) => (action === "open" ? fault : Effect.void);
          mend = () => {
            f.change.before = () => Effect.void;
          };
        } else {
          let broken = true;
          yield* f.life(undefined, {
            authorize: (o, action, ...rest) =>
              broken && action === "open" ? fault : f.callbacks.authorize(o, action, ...rest),
          });
          mend = () => {
            broken = false;
          };
        }
        yield* f.deliver(reference);
        yield* reach("the private log", () => f.errors.length > 0);
        yield* minute;
        expect(outcomes(f, reference)).toEqual([]);
        expect(f.refusals).toEqual([]);
        expect(f.entered).toEqual([]);
        expect(inspect(f.errors, { depth: null })).toContain(
          at === "the sign-in" ? "the sign-in died" : at === "fill" ? "our own fault" : "",
        );
        mend();
        yield* minute;
        expect(outcomes(f, reference)).toEqual(["ended"]);
        expect(prompts(f)).toEqual([f.prompt.text]);
        expect(f.refusals).toEqual([]);
        if (at === "fill") expect(f.fills.length).toBeGreaterThan(1);
      }).pipe(Effect.provide(services)),
    few,
  );

for (const at of ["fill", "the sign-in"] as const)
  it.effect.prop(
    "session home S10 no session from " + at + " refuses the turn for good",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const mend = fail(f, at, Effect.fail(new NoSession()));
        const reference = yield* f.send();
        yield* answered(f, reference);
        mend();
        yield* minute;
        expect(outcomes(f, reference)).toEqual(["refused"]);
        expect(f.refusals).toEqual(["access"]);
        expect(f.entered).toEqual([]);
        expect(f.box.running(f.job.home.name)).toBe(false);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S11 a cut turn is unknown until its container was stopped, and only then stuck",
  { ...inputs, reason: Schema.Literals(reasons) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { name } = f.job.home;
      f.answers.prompt = () => {};
      const old = yield* f.life();
      const reference = yield* f.send();
      yield* reach("the prompt", () => f.job.wires.length > 0);
      old.end();
      const mend = fail(
        f,
        "open",
        Effect.fail(new Refused({ reason: draw.reason, detail: "private-detail" })),
      );
      const told = () => f.paid.reports.filter((r) => r._tag !== "cost").map((r) => r._tag);
      const now = yield* f.life();
      yield* now.moved;
      yield* reach("the project hears that nobody knows", () => told().length > 0);
      yield* minute;
      yield* minute;
      expect(told()).toEqual(["unknown"]);
      expect(outcomes(f, reference)).toEqual([]);
      expect(inspect(f.errors, { depth: null })).toContain("private-detail");
      expect(f.refusals).toEqual([]);
      mend();
      const opens = f.box.count("open");
      yield* minute;
      expect(told()).toEqual(["unknown", "stuck"]);
      expect(outcomes(f, reference)[0]).toBe("stuck");
      // Its proof is an open that passed, and that closed again.
      expect(f.box.count("open")).toBe(opens + 1);
      expect(f.box.running(name)).toBe(false);
      expect(prompts(f)).toEqual([f.prompt.text]);
    }).pipe(Effect.provide(services)),
  few,
);

/** One session of the first job, straight through the guard. */
const session = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* fixture(draw);
  yield* f.issue();
  const guarded = yield* guard(f.local, f.callbacks, f.sessions);
  const { exited } = guarded.callbacks;
  const history = makeHistory(
    f.local,
    checkWork((r) => guarded.callbacks.authorize(f.origin, r.operation)),
  );
  const scope = yield* Scope.make();
  const agents = yield* Layer.buildWithScope(layer(guarded.rows), scope);
  const { id } = yield* Effect.gen(function* () {
    return yield* (yield* history).open({ ...options(draw.n), folder: f.job.home.folder });
  }).pipe(Effect.provide(agents), Scope.provide(scope));
  return { ...f, id, guarded, exited: exited!, close: Scope.close(scope, Exit.void) };
});

it.effect.prop(
  "session home S11 a session that is open has not exited, and nobody opens its container to see",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* session(draw);
      const { name } = f.job.home;
      const opens = f.box.count("open");
      expect(yield* f.exited(f.id)).toBe(false);
      expect(f.box.count("open")).toBe(opens);
      expect(f.box.running(name)).toBe(true);
      yield* f.close;
      expect(yield* f.exited(f.id)).toBe(true);
      expect(f.box.count("open")).toBe(opens + 1);
      expect(f.box.running(name)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home: its read works with the session open and closed, and a session that closes meanwhile fails it",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* session(draw);
      const { home, work } = { home: f.job.home, work: f.work };
      const own = yield* f.guarded.home(f.origin);
      expect(own).toMatchObject({ folder: home.folder, scratch: "/session/scratch" });
      const read = said(own, "get", home.folder + "/first");
      const opens = f.box.count("open");
      expect(yield* read).toBe("files of " + work.job);
      expect(f.box.count("open")).toBe(opens);
      // It starts while the session is open, and the session closes before it is done.
      const cut = yield* Effect.forkChild(Effect.flip(read), { startImmediately: true });
      yield* f.close;
      expect(yield* Fiber.join(cut)).toMatchObject({ _tag: "ContainerRefused" });
      expect(yield* read).toBe("files of " + work.job);
      expect(f.box.count("open")).toBe(opens + 1);
      expect(f.box.running(home.name)).toBe(false);
      // Nobody else has this home, and a job that never started has none.
      for (const change of [{ caller: "other" }, { work: { ...work, job: "other" } }])
        expect(yield* Effect.flip(f.guarded.home({ ...f.origin, ...change }))).toMatchObject({
          _tag: "NoSession",
        });
      const { host } = f;
      const next = { ...f.origin, work: { ...work, job: "next" } };
      yield* host.issue(next, f.prompt);
      yield* Effect.flip(host.home(next));
    }).pipe(Effect.scoped, Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home: a read and a session that start at once wait for each other",
  { ...inputs, readFirst: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const first = yield* f.finish();
      yield* f.host.provider.retire(f.origin.start, "kill");
      yield* reach("the container stops", () => !f.box.running(f.job.home.name));
      const cold = yield* f.connect();
      const home = yield* cold.home(f.origin);
      const read = Effect.forkDetach(said(home, "get", home.folder + "/first"), {
        startImmediately: true,
      });
      let reading: Effect.Success<typeof read> | undefined;
      if (draw.readFirst) reading = yield* read;
      else
        f.parts.signIn = () =>
          Effect.map(read, (fiber) => {
            reading = fiber;
          });
      yield* cold.reopen(f.origin, first!.reference);
      // The session is still open, and the read has its answer.
      yield* reach("the end of the read", () => reading?.pollUnsafe() !== undefined);
      expect(yield* Fiber.join(reading!)).toBe("files of " + f.work.job);
      expect((yield* cold.state(first!.reference))._tag).toBe("idle");
      expect(f.box.running(f.job.home.name)).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);
