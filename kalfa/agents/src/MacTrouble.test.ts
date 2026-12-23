// What a job keeps while the project is away for one question, or a first start fails. The two halves run as in MacApart.test.ts.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { NoSession } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { apart, minute, type Question } from "./MacApart.test-support.ts";
import type { Wire } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type World = Effect.Success<ReturnType<typeof apart>>;
const few = { arbitrary: { runs: 2 } };

/** A harness that offers one model. `turns` answers the calls a law wants to answer itself. */
const harness = (n: number, turns: (method: string, wire: Wire) => boolean = () => false) => {
  const model = "model-" + n;
  const configOptions = [
    {
      type: "select",
      id: model,
      name: model,
      category: "model",
      currentValue: model,
      options: [{ value: model, name: model }],
    },
  ];
  const world: { f?: World } = {};
  const seen = new Map<World["p"], number>();
  const answer = (wire: Wire) => {
    // Each job has a harness of its own, and all of them share this script.
    const p = world
      .f!.jobs.map((job) => job.p)
      .find((one) => one.calls.length > (seen.get(one) ?? 0))!;
    seen.set(p, p.calls.length);
    const { method } = p.calls.at(-1)!;
    if (turns(method, wire)) return;
    if (method === "initialize")
      return wire.respond({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      });
    if (method === "session/new" || method === "session/resume")
      return wire.respond({ sessionId: p.remote, configOptions });
    wire.respond(method === "session/prompt" ? normal : { configOptions });
  };
  return {
    model,
    script: Array.from({ length: 40 }, () => answer),
    /** Known before any harness starts. */
    in: (f: World) => {
      world.f = f;
      return f;
    },
  };
};
const sets = (f: World) => f.p.calls.filter((c) => c.method === "session/set_config_option").length;
/** Issues a change of the settings, to be sent later. */
const change = Effect.fnUntraced(function* (f: World, model: string) {
  const { reference } = yield* f.host.issue(f.origin, { _tag: "config", model });
  f.origins.set(reference, f.origin);
  return {
    reference,
    deliver: f.process.send(f.address, { _tag: "config", data: { reference } }, { id: reference }),
  };
});

for (const how of ["away", "a fault"] as const)
  it.effect.prop(
    "A8 an answer that could not be told is told later, once: " + how,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        for (const action of ["accept", "turn", "deliver"] as const) {
          yield* Effect.gen(function* () {
            const f = yield* apart(draw);
            f.harness.prompt = () => {};
            const reference = yield* f.send();
            yield* reach("the prompt", () => f.job.wires.length > 0);
            let lost = 0;
            f.door.lost = (question) =>
              question.action === action && lost++ === 0 ? how : undefined;
            f.job.wires[0]!.respond(normal);
            yield* rest;
            expect(lost, action).toBeGreaterThan(0);
            yield* minute;
            expect(f.answers(reference), action).toEqual(["ended"]);
            expect(
              f.calls.filter((c) => c._tag === "consume"),
              action,
            ).toHaveLength(1);
            expect(f.prompts(), action).toBe(1);
          }).pipe(Effect.scoped, Effect.provide(services));
        }
      }),
    few,
  );

for (const first of [true, false])
  it.effect.prop(
    "A9 a change of the settings waits while the project is away for one question, and is then set once: " +
      (first ? "it opens the session" : "the session is open"),
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const questions: Question[] = [];
        // Each run loses the next answer, until there is none left to lose.
        for (let nth = 0; nth <= questions.length; nth++) {
          yield* Effect.gen(function* () {
            const h = harness(draw.n);
            const f = h.in(yield* apart(draw, h.script));
            if (!first) {
              yield* f.send();
              yield* minute;
              expect(f.prompts()).toBe(1);
            }
            const settings = yield* change(f, h.model);
            const next = yield* f.issue();
            questions.length = 0;
            f.door.lost = (question) => (questions.push(question) === nth + 1 ? "away" : undefined);
            yield* settings.deliver;
            yield* f.deliver(next);
            yield* minute;
            yield* minute;
            const { what, action } = questions[nth] ?? { what: "nothing" };
            const why = `lost: ${nth}, ${what} ${action ?? ""}`;
            // A step that runs again is told again, under the same id, and takes it once.
            expect(new Set(f.answers(settings.reference)), why).toEqual(new Set(["set"]));
            expect(sets(f), why).toBe(1);
            expect(new Set(f.answers(next)), why).toEqual(new Set(["ended"]));
            expect(f.prompts(), why).toBe(first ? 1 : 2);
          }).pipe(Effect.scoped, Effect.provide(services));
        }
        expect(questions.length).toBeGreaterThan(10);
      }),
    { arbitrary: { runs: 1 } },
  );

it.effect.prop(
  "A9 a change of the settings that finds its agent not up yet waits, and is then set",
  { ...inputs, first: Schema.Boolean, at: Schema.Literals(["accept", "open", "set", "set again"]) },
  (draw) =>
    Effect.gen(function* () {
      const h = harness(draw.n);
      const f = h.in(yield* apart(draw, h.script));
      if (!draw.first) {
        yield* f.send();
        yield* minute;
      }
      const { reference, deliver } = yield* change(f, h.model);
      // It goes down right before this question, and comes back a minute later. An open session is not opened again.
      const at = draw.at === "open" && !draw.first ? "set" : draw.at;
      let set = 0;
      f.door.lost = ({ action }) => {
        if (action === at || (action === "set" && ++set === 2)) f.door.up = false;
        return undefined;
      };
      yield* deliver;
      yield* minute;
      expect(f.door.up).toBe(false);
      f.door.lost = undefined;
      expect(f.answers(reference)).toEqual([]);
      f.door.up = true;
      yield* minute;
      expect(f.answers(reference)).toEqual(["set"]);
      expect(sets(f)).toBe(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A9 a no to a change of the settings stays a no, and the next prompt goes on",
  { ...inputs, first: Schema.Boolean, lost: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const h = harness(draw.n);
      const f = h.in(yield* apart(draw, h.script));
      if (!draw.first) {
        yield* f.send();
        yield* minute;
      }
      const { reference, deliver } = yield* change(f, h.model);
      const next = yield* f.issue();
      // The no itself can be lost on its way, too.
      let told = 0;
      f.door.lost = ({ action }) =>
        draw.lost && action === "deliver" && told++ === 0 ? "away" : undefined;
      f.door.people = (ask, usual) => (ask.action === "set" ? { ...usual, payer: f.other } : usual);
      yield* deliver;
      yield* minute;
      f.door.people = undefined;
      yield* f.deliver(next);
      yield* minute;
      expect(f.answers(reference)).toEqual(["refused"]);
      expect(sets(f)).toBe(0);
      expect(f.answers(next)).toEqual(["ended"]);
    }).pipe(Effect.provide(services)),
  runs,
);

/** Each way a first start can end in a no that a later start need not get. */
const causes = ["no files", "the harness failed", "signed out", "access lost meanwhile"] as const;
for (const cause of causes)
  it.effect.prop(
    "A10 after a start that failed, the next prompt of the job starts again: " + cause,
    { ...inputs, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        let broken = true;
        const h = harness(draw.n, (method, wire) => {
          if (!broken || method !== "session/new") return false;
          if (cause === "the harness failed") wire.reject(-32603);
          else if (cause === "signed out") wire.reject(-32000);
          else {
            f.door.people = (_, usual) => ({ ...usual, payer: f.other });
            return false;
          }
          return true;
        });
        const f: World = h.in(yield* apart(draw, h.script));
        if (cause === "no files")
          f.parts.fill = () => (broken ? Effect.fail(new NoSession()) : Effect.void);
        const refused = yield* f.send();
        yield* minute;
        expect(f.answers(refused)).toEqual(["refused"]);
        broken = false;
        f.door.people = undefined;
        // A refused start is tried again after a minute.
        yield* minute;
        if (draw.restart) yield* f.life();
        const next = yield* f.send();
        yield* minute;
        expect(f.answers(next)).toEqual(["ended"]);
        expect(f.answers(refused)).toEqual(["refused"]);
        expect(f.prompts()).toBe(1);
      }).pipe(Effect.provide(services)),
    runs,
  );

for (const session of ["new", "open"] as const) {
  it.effect.prop(
    "A16 a change of the settings whose person loses access is refused once, and the next prompt goes on: a session that is " +
      session,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        let nth = 0;
        let asked = 0;
        // Each run loses the access one question later, until there are no more. The first one is the hand-over.
        do {
          nth++;
          yield* Effect.gen(function* () {
            const h = harness(draw.n);
            const f = h.in(yield* apart(draw, h.script));
            if (session === "open") {
              yield* f.send();
              yield* minute;
            }
            const { reference, deliver } = yield* change(f, h.model);
            const next = yield* f.issue();
            asked = 0;
            f.door.people = (ask, usual) =>
              ask.reference === reference && asked++ >= nth ? { ...usual, payer: f.other } : usual;
            yield* deliver;
            yield* minute;
            yield* f.deliver(next);
            yield* minute;
            const why = "lost from question " + nth;
            if (sets(f) === 0)
              expect(new Set(f.answers(reference)), why).toEqual(new Set(["refused"]));
            expect(f.answers(next), why).toEqual(["ended"]);
          }).pipe(Effect.scoped, Effect.provide(services));
        } while (asked > nth);
        expect(nth).toBeGreaterThan(5);
      }),
    { arbitrary: { runs: 1 } },
  );
  it.effect.prop(
    "A16 a waiting change of the settings whose person loses access is refused, and the next prompt goes on: a session that is " +
      session,
    { ...inputs, behind: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        let held: Wire | undefined;
        let hold = false;
        const h = harness(draw.n, (method, wire) => {
          if (!hold || method !== "session/prompt") return false;
          held = wire;
          return true;
        });
        const f = h.in(yield* apart(draw, h.script));
        if (session === "open") {
          yield* f.send();
          yield* minute;
        }
        const { reference, deliver } = yield* change(f, h.model);
        // It waits for its turn, or for an agent that is not up yet.
        if (draw.behind) {
          hold = true;
          yield* f.send(session === "open" ? f.work : f.jobs[1]!.work);
          yield* reach("the turn", () => held !== undefined);
          hold = false;
        } else f.door.up = false;
        yield* deliver;
        yield* minute;
        expect(f.answers(reference)).toEqual([]);
        f.door.people = (ask, usual) =>
          ask.reference === reference ? { ...usual, payer: f.other } : usual;
        f.door.up = true;
        held?.respond(normal);
        yield* minute;
        const next = yield* f.send();
        yield* minute;
        expect(f.answers(reference)).toEqual(["refused"]);
        expect(sets(f)).toBe(0);
        expect(f.answers(next)).toEqual(["ended"]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

for (const kind of ["a prompt", "a change of the settings"] as const)
  it.effect.prop(
    "A19 a harness that dies after a good start and before its first prompt is started again: " +
      kind,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        let last: Wire | undefined;
        const h = harness(draw.n, (_, wire) => {
          last = wire;
          return false;
        });
        const f = h.in(yield* apart(draw, h.script));
        // The session is open when the project goes away.
        f.door.lost = ({ action }) =>
          f.p.calls.some((call) => call.method === "session/new") &&
          (action === "start" || action === "set")
            ? "away"
            : undefined;
        const { reference, deliver } =
          kind === "a prompt"
            ? yield* Effect.map(f.issue(), (one) => ({ reference: one, deliver: f.deliver(one) }))
            : yield* change(f, h.model);
        yield* deliver;
        yield* minute;
        expect(f.p.started).toHaveLength(1);
        last!.respond("eof");
        yield* rest;
        f.door.lost = undefined;
        yield* minute;
        const next = yield* f.send();
        yield* minute;
        expect(f.answers(reference)).toEqual([kind === "a prompt" ? "ended" : "set"]);
        expect(f.answers(next)).toEqual(["ended"]);
        expect(f.p.started).toHaveLength(2);
      }).pipe(Effect.provide(services)),
    runs,
  );

/** One turn ended, and `kind` waits behind it as its process dies. The next process comes back to an agent that is up. */
const waited = Effect.fnUntraced(function* (
  draw: Parameters<typeof apart>[0],
  kind: "a prompt" | "a change of the settings",
  turns?: Parameters<typeof harness>[1],
) {
  const h = harness(draw.n, turns);
  const f = h.in(yield* apart(draw, h.script));
  const old = yield* f.life();
  const first = yield* f.send();
  yield* minute;
  expect(f.answers(first)).toEqual(["ended"]);
  const { reference, deliver } =
    kind === "a prompt"
      ? yield* Effect.map(f.issue(), (one) => ({ reference: one, deliver: f.deliver(one) }))
      : yield* change(f, h.model);
  f.door.up = false;
  yield* deliver;
  yield* minute;
  old.end();
  const { host } = yield* f.life();
  f.door.up = true;
  return { f, reference, host };
});
const opened = (f: World) =>
  f.p.calls.map((call) => call.method).filter((method) => /new|resume/u.test(method));

for (const kind of ["a prompt", "a change of the settings"] as const) {
  it.effect.prop(
    "A20 what waited behind an ended turn as its process died goes on in the same session: " + kind,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const questions: Question[] = [];
        // Each run loses the next answer of the project, until there is none left to lose.
        for (let nth = 0; nth <= questions.length; nth++) {
          yield* Effect.gen(function* () {
            const { f, reference, host } = yield* waited(draw, kind);
            questions.length = 0;
            f.door.lost = (question) => (questions.push(question) === nth + 1 ? "away" : undefined);
            yield* host.takeUp;
            yield* minute;
            yield* minute;
            const why = `lost: ${nth}, ${JSON.stringify(questions[nth])}`;
            const how = kind === "a prompt" ? "ended" : "set";
            expect(new Set(f.answers(reference)), why).toEqual(new Set([how]));
            expect(f.prompts(), why).toBe(kind === "a prompt" ? 2 : 1);
            expect(new Set(opened(f).slice(1)), why).toEqual(new Set(["session/resume"]));
          }).pipe(Effect.scoped, Effect.provide(services));
        }
        expect(questions.length).toBeGreaterThan(10);
      }),
    { arbitrary: { runs: 1 } },
  );
  it.effect.prop(
    "A20 what waited behind an ended turn waits on while its agent is down, and is refused only after a real no: " +
      kind,
    { ...inputs, no: Schema.Literals(["the project", "the harness"]), late: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const { f, reference, host } = yield* waited(draw, kind, (method, wire) => {
          if (method !== "session/resume" || draw.no !== "the harness") return false;
          wire.reject(-32603);
          return true;
        });
        // It is down from the start, or goes down right before the project is asked about the reopen.
        f.door.up = draw.late;
        f.door.lost = ({ action }) => {
          if (action === "reopen") f.door.up = false;
          return undefined;
        };
        yield* host.takeUp;
        yield* minute;
        expect(f.door.up).toBe(false);
        f.door.lost = undefined;
        expect(f.answers(reference)).toEqual([]);
        if (draw.no === "the project")
          f.door.people = (ask, usual) =>
            ask.action === "reopen" ? { ...usual, payer: f.other } : usual;
        f.door.up = true;
        yield* minute;
        yield* minute;
        expect(f.answers(reference)).toEqual(["refused"]);
        expect(f.prompts()).toBe(1);
        expect(opened(f)).toHaveLength(draw.no === "the harness" ? 2 : 1);
      }).pipe(Effect.provide(services)),
    few,
  );
}

for (const how of [
  "the agent is not up until the step is over",
  "the project is away once",
] as const)
  it.effect.prop(
    "A21 an agent's step that takes its answer keeps it: " + how,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const questions: Question[] = [];
        // Each run begins the trouble one question later, until there is none left.
        for (let nth = 0; nth <= questions.length; nth++) {
          yield* Effect.gen(function* () {
            const f = yield* apart(draw);
            const steps = () => f.calls.filter((call) => call._tag === "consume");
            questions.length = 0;
            f.door.lost = (question) => {
              if (!steps().length || questions.push(question) <= nth) return undefined;
              // A step that runs again after a restart is over before its agent is up, so waiting for that would never end.
              if (how !== "the project is away once") f.door.up = false;
              else if (questions.length === nth + 1) return "away";
              return undefined;
            };
            const reference = yield* f.send();
            yield* reach("the step", () => steps().length > 0);
            yield* rest;
            yield* minute;
            const why = `from ${nth}, ${JSON.stringify(questions[nth])}`;
            expect(JSON.stringify(yield* all(f.book)), why).toContain(
              JSON.stringify({ last: { reference, outcome: "ended" } }).slice(1, -1),
            );
            // Every question is answered again, but the agent stays as it is.
            f.door.lost = undefined;
            // It is no answer of this step under another delivery, or with another end.
            const [taken] = steps();
            if (taken?._tag !== "consume") return expect(taken, why).toBeDefined();
            const { result } = taken.answer;
            const other = { result: { ...result, value: { reference, outcome: "stuck" } } };
            for (const wrong of [
              { ...taken, delivery: Program.DeliveryId.make("another") },
              { ...taken, answer: { ...taken.answer, ...other } as typeof taken.answer },
            ])
              expect(yield* f.provider.call(wrong), why).toBe(false);
            expect(f.prompts(), why).toBe(1);
          }).pipe(Effect.scoped, Effect.provide(services));
        }
        expect(questions.length).toBeGreaterThan(4);
      }),
    { arbitrary: { runs: 1 } },
  );

it.effect.prop(
  "A22 a change of the settings that opened its session and was then refused leaves the job as it was, also after a restart",
  {
    ...inputs,
    twice: Schema.Literals([false, "at the first check", "at the last check"]),
    waits: Schema.Boolean,
    restart: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const h = harness(draw.n);
      const f = h.in(yield* apart(draw, h.script));
      const old = yield* f.life();
      const changes = [yield* change(f, h.model)];
      if (draw.twice) changes.push(yield* change(f, h.model));
      const waiting = yield* f.issue();
      // The first check of a change passes, the session opens, and the last check before the harness hears of it is a no.
      const checks = new Map<string | null, number>();
      f.door.people = ({ reference, action }, usual) => {
        if (action !== "set") return usual;
        const n = (checks.get(reference) ?? 0) + 1;
        checks.set(reference, n);
        const early = reference === changes[1]?.reference && draw.twice === "at the first check";
        return early || n > 1 ? { ...usual, payer: f.other } : usual;
      };
      for (const { deliver } of changes) {
        yield* deliver;
        yield* minute;
      }
      expect(opened(f)).toEqual(["session/new"]);
      if (draw.waits) {
        f.door.up = false;
        yield* f.deliver(waiting);
        yield* minute;
        expect(f.answers(waiting)).toEqual([]);
      }
      if (draw.restart) {
        old.end();
        const { host } = yield* f.life();
        f.door.up = true;
        yield* host.takeUp;
      }
      f.door.up = true;
      if (!draw.waits) yield* f.deliver(waiting);
      yield* minute;
      const next = yield* f.send();
      yield* minute;
      for (const { reference } of changes)
        expect(new Set(f.answers(reference))).toEqual(new Set(["refused"]));
      expect(sets(f)).toBe(0);
      expect(f.answers(waiting)).toEqual(["ended"]);
      expect(f.answers(next)).toEqual(["ended"]);
      expect(f.prompts()).toBe(2);
      expect(opened(f)).toEqual(Array(draw.restart ? 2 : 1).fill("session/new"));
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 24 } },
);

it.effect.prop(
  "A22 a change that the harness did hear of counts, also when its access goes right after: the job never gets a second new session",
  { ...inputs, restart: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const h = harness(draw.n);
      const f = h.in(yield* apart(draw, h.script));
      const old = yield* f.life();
      const { reference, deliver } = yield* change(f, h.model);
      f.door.people = (_, usual) => (sets(f) > 0 ? { ...usual, payer: f.other } : usual);
      yield* deliver;
      yield* minute;
      expect(sets(f)).toBe(1);
      expect(new Set(f.answers(reference))).toEqual(new Set(["refused"]));
      f.door.people = (_, usual) => usual;
      if (draw.restart) {
        old.end();
        yield* (yield* f.life()).host.takeUp;
      }
      const next = yield* f.send();
      yield* minute;
      expect(f.answers(next)).toHaveLength(1);
      expect(opened(f).filter((method) => method === "session/new")).toHaveLength(1);
      if (!draw.restart) expect(f.answers(next)).toEqual(["ended"]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 12 } },
);
