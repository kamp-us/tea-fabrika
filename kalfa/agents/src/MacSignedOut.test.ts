// A harness that says it is signed out before a turn was admitted: the project hears that of a mention once, under its own name, once
// the request is saved as over. Nothing else is told as that (ticket 4710). The harness is a script on the wire, with no login.
import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { Ledger } from "@kalfa/ledger";
import { Effect, Schema } from "effect";

import { NoSession, SignedOut } from "./index.ts";
import { minute } from "./MacApart.test-support.ts";
import { type Mentioned, mentions, speak } from "./MacMention.test-support.ts";
import type { Wire } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

/** What the project is told. The line under a post is written from it. */
const SIGNED_OUT = "The agent did not start: it is not signed in to Claude.";

/** How the harness answers one call. Without one it works, as a harness that is signed in does. */
type Answers = Partial<Record<string, (wire: Wire) => void>>;
const works = (remote: string): Required<Answers> => ({
  initialize: (wire) =>
    wire.respond({
      protocolVersion: 1,
      agentCapabilities: { auth: { status: {} }, sessionCapabilities: { resume: {} } },
    }),
  "auth/status": (wire) => wire.respond({ state: "authenticated" }),
  "session/new": (wire) => wire.respond({ sessionId: remote }),
  "session/resume": (wire) => wire.respond({}),
  "session/prompt": (wire) => speak(wire, "I heard you"),
});
/** The two ways a harness says it before any prompt: when it is asked, and by refusing the session. */
const signedOut = {
  "when asked": {
    "auth/status": (wire) => wire.respond({ state: "unauthenticated" }),
  },
  "by refusing the session": {
    "session/new": (wire) => wire.reject(-32000),
    "session/resume": (wire) => wire.reject(-32000),
  },
} as const satisfies Record<string, Answers>;
const How = Schema.Literals(["when asked", "by refusing the session"]);

/** A project with a mention, and a harness whose answers a law changes between two of them. */
const scene = Effect.fnUntraced(function* (draw: Parameters<typeof mentions>[0]) {
  const now: { answers: Answers; wire?: Wire } = { answers: {} };
  const f: Mentioned = yield* mentions(
    draw,
    Array.from({ length: 60 }, () => (wire: Wire) => {
      const { method } = f.p.calls.at(-1)!;
      now.wire = wire;
      (now.answers[method] ?? works(f.p.remote)[method]!)(wire);
    }),
  );
  return { f, now };
});
/** The next agents process. It takes up the book first, and then gets what the step still asks. */
const next = Effect.fnUntraced(function* (f: Mentioned) {
  const life = yield* f.life();
  yield* life.host.takeUp;
  yield* rest;
  yield* life.moved;
  yield* minute;
  return life;
});
/** What this computer's own log was told. */
const heard = (f: Mentioned) =>
  f.errors.flatMap((cause) =>
    cause.reasons.flatMap((reason) =>
      reason._tag === "Fail" ? [reason.error] : reason._tag === "Die" ? [reason.defect] : [],
    ),
  );
const SignedOutHeard = Schema.is(SignedOut);
const asked = (f: Mentioned, method: string) => f.p.calls.filter((c) => c.method === method).length;

it.effect.prop(
  "a mention of a signed-out agent at its first start tells the project once, under its own name, and runs once it is signed in",
  { ...inputs, how: How },
  (draw) =>
    Effect.gen(function* () {
      const { f, now } = yield* scene(draw);
      now.answers = signedOut[draw.how];
      const post = yield* f.mention("first");
      yield* minute;
      yield* minute;
      expect(f.door.told).toEqual([{ reference: f.turnOf(post), why: SIGNED_OUT }]);
      expect(new Set(f.answers(post))).toEqual(new Set(["refused"]));
      expect(f.prompts()).toBe(0);
      expect(heard(f).filter(SignedOutHeard)).toMatchObject([{ beforeTurn: true }]);
      now.answers = {};
      const again = yield* f.mention("again");
      yield* minute;
      expect(f.answers(again)).toEqual(["ended"]);
      // The first question is over, and never runs by itself.
      expect(f.texts()).toHaveLength(1);
      expect(f.door.told).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "a mention whose session is opened again by a signed-out agent tells the project once, and the talk goes on once signed in",
  { ...inputs, how: How, lost: Schema.Literals(["restarted", "the idle connection dropped"]) },
  (draw) =>
    Effect.gen(function* () {
      const { f, now } = yield* scene(draw);
      const old = yield* f.life();
      yield* f.mention("before");
      yield* minute;
      if (draw.lost === "restarted") {
        old.end();
        yield* next(f);
      } else {
        now.wire!.respond("eof");
        yield* rest;
      }
      now.answers = signedOut[draw.how];
      const post = yield* f.mention("signed out");
      yield* minute;
      yield* minute;
      expect(f.door.told).toEqual([{ reference: f.turnOf(post), why: SIGNED_OUT }]);
      expect(new Set(f.answers(post))).toEqual(new Set(["refused"]));
      expect(heard(f).filter(SignedOutHeard)).toMatchObject([{ beforeTurn: true }]);
      now.answers = {};
      const again = yield* f.mention("again");
      yield* minute;
      expect(f.answers(again)).toEqual(["ended"]);
      expect(asked(f, "session/new")).toBe(1);
      expect(f.texts()).toHaveLength(2);
      expect(f.door.told).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

/** Each other way a mention ends with no start or no answer. */
type Scene = Effect.Success<ReturnType<typeof scene>>;
const others: Readonly<Record<string, (made: Scene) => void>> = {
  ...Object.fromEntries(
    Refused.fields.reason.literals.map((reason) => [
      "the container is refused: " + reason,
      ({ f }: Scene) => {
        f.parts.at = (moment) =>
          moment === "before open" ? new Refused({ reason, detail: "private" }) : Effect.void;
      },
    ]),
  ),
  "no files": ({ f }) => {
    f.parts.fill = () => Effect.fail(new NoSession());
  },
  "access lost": ({ f }) => {
    f.door.people = (_, usual) => ({ ...usual, payer: f.other });
  },
  "the harness says nothing readable": ({ now }) => {
    now.answers = { initialize: (wire) => wire.respond({ protocolVersion: "none" }) };
  },
  "the harness ends at its start": ({ now }) => {
    now.answers = { initialize: (wire) => wire.respond("eof") };
  },
  "the harness ends at the session": ({ now }) => {
    now.answers = { "session/new": (wire) => wire.respond("eof") };
  },
  "the harness refuses the session for another reason": ({ now }) => {
    now.answers = { "session/new": (wire) => wire.reject(-32603) };
  },
  "the login ends in the middle of the turn": ({ now }) => {
    now.answers = { "session/prompt": (wire) => wire.reject(-32000) };
  },
  "the harness ends in the middle of the turn": ({ now }) => {
    now.answers = { "session/prompt": (wire) => wire.respond("eof") };
  },
};

for (const [name, breaks] of Object.entries(others))
  it.effect.prop(
    "nothing but a signed-out answer before a turn is told as one: " + name,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const made = yield* scene(draw);
        const { f } = made;
        breaks(made);
        yield* f.mention("asked");
        yield* minute;
        yield* minute;
        expect(f.door.told.filter(({ why }) => why === SIGNED_OUT)).toEqual([]);
        expect(heard(f).filter((e) => SignedOutHeard(e) && "beforeTurn" in e)).toEqual([]);
      }).pipe(Effect.provide(services)),
    { arbitrary: { runs: 2 } },
  );

it.effect.prop(
  "after a login that ended in the middle of a turn, the next mention is told as signed out",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, now } = yield* scene(draw);
      now.answers = { "session/prompt": (wire) => wire.reject(-32000) };
      const cut = yield* f.mention("cut");
      yield* reach("the prompt", () => asked(f, "session/prompt") > 0);
      yield* minute;
      expect(f.door.told).toEqual([]);
      now.answers = signedOut["when asked"];
      const later = yield* f.mention("later");
      yield* minute;
      expect(f.door.told).toEqual([{ reference: f.turnOf(later), why: SIGNED_OUT }]);
      expect(f.answers(cut)).not.toContain("refused");
      expect(new Set(f.answers(later))).toEqual(new Set(["refused"]));
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "a project that is gone between the two calls gets the refusal once it is back, and no harness is asked again",
  { ...inputs, how: How, sentence: Schema.Literals(["arrived", "did not arrive"]) },
  (draw) =>
    Effect.gen(function* () {
      const { f, now } = yield* scene(draw);
      now.answers = signedOut[draw.how];
      if (draw.sentence === "did not arrive") f.door.lose = 1;
      let away = true;
      f.door.lost = ({ what }) => (away && what === "send" ? "away" : undefined);
      const post = yield* f.mention("asked");
      yield* minute;
      expect(f.answers(post)).toEqual([]);
      const calls = f.p.calls.length;
      away = false;
      yield* minute;
      yield* minute;
      expect(f.answers(post)).toEqual(["refused"]);
      expect(f.p.calls).toHaveLength(calls);
      expect(f.door.told).toHaveLength(draw.sentence === "arrived" ? 1 : 0);
      // Plant: let a sentence that the project did not take end the step as a defect.
      const kinds = f.errors.flatMap((cause) => cause.reasons.map((reason) => reason._tag));
      expect(kinds).not.toContain("Die");
    }).pipe(Effect.provide(services)),
  runs,
);

type Life = Effect.Success<ReturnType<Mentioned["life"]>>;
/** The harness answers as `answers` say, and then `done` runs. */
const answering = (answers: Answers, done: () => void): Answers =>
  Object.fromEntries(
    Object.entries(answers).map(([method, answer]) => [
      method,
      (wire: Wire) => {
        answer!(wire);
        done();
      },
    ]),
  );
/** Where the first process stops, from the harness's answer to just after the request is saved as over. */
const cuts = [
  "the harness has answered",
  "the project has heard it",
  "the terminal line is said",
  "the closing cannot be written",
  "the closing is saved",
] as const;
/** No process can have saved the request as over at these, so it is tried again. */
const unsaved: readonly string[] = [
  "the harness has answered",
  "the terminal line is said",
  "the closing cannot be written",
];
/** What the harness is at the next try. */
const afters = ["signs in", "fails for another reason", "is still signed out"] as const;

for (const cut of cuts)
  for (const after of afters)
    it.effect.prop(
      "a reason the project holds stays true: the first try stops where " +
        cut +
        ", and the harness then " +
        after,
      { ...inputs, how: How, opened: Schema.Literals(["for the first time", "again"]) },
      (draw) =>
        Effect.gen(function* () {
          const { f, now } = yield* scene(draw);
          if (draw.opened === "again") {
            yield* f.mention("before");
            yield* minute;
          }
          let life: Life | undefined;
          let stopped = false;
          const turnOver = () => {
            stopped = true;
            now.answers = {
              "signs in": {},
              "fails for another reason": { initialize: (wire: Wire) => wire.respond("eof") },
              "is still signed out": signedOut[draw.how],
            }[after];
          };
          const end = () => {
            if (stopped) return;
            turnOver();
            life!.end();
          };
          // A process that ended says nothing more to the project.
          f.door.lost = ({ what }) => (what === "refuse" && life?.gone() ? "away" : undefined);
          const full = Ledger.of({
            ...f.local,
            transaction: (step) =>
              f.local.transaction((tx) =>
                step({
                  ...tx,
                  append: (name, id, row) => {
                    if (row.type === "closed" && !stopped) {
                      turnOver();
                      throw new Error("the disk is full");
                    }
                    return tx.append(name, id, row);
                  },
                }),
              ),
          });
          life = yield* f.life(
            cut === "the closing is saved" ? "after closed" : undefined,
            {},
            cut === "the closing cannot be written" ? full : f.local,
          );
          yield* life.host.takeUp;
          yield* rest;
          yield* life.moved;
          yield* minute;
          now.answers =
            cut === "the harness has answered"
              ? answering(signedOut[draw.how], end)
              : signedOut[draw.how];
          if (cut === "the project has heard it") f.door.arrived = end;
          if (cut === "the terminal line is said") {
            const push = f.errors.push.bind(f.errors);
            f.errors.push = (...causes) => {
              const size = push(...causes);
              if (heard(f).some(SignedOutHeard)) end();
              return size;
            };
          }
          const before = asked(f, "initialize");
          const post = yield* f.mention("asked");
          yield* minute;
          yield* minute;
          if (cut !== "the closing cannot be written") {
            expect(life.gone()).toBe(true);
            if (!stopped) turnOver();
            f.door.lost = undefined;
            f.door.arrived = undefined;
            yield* next(f);
          }
          yield* minute;
          yield* minute;
          expect(stopped).toBe(true);
          const tries = asked(f, "initialize") - before;
          const held = [...new Set(f.door.told.map(({ why }) => why))];
          for (const { reference } of f.door.told) expect(reference).toBe(f.turnOf(post));
          if (unsaved.includes(cut)) expect(tries).toBe(2);
          expect(new Set(f.answers(post))).toEqual(
            new Set([tries === 2 && after === "signs in" ? "ended" : "refused"]),
          );
          // What the second try said is what the project holds. With no second try the reason may be lost.
          if (tries === 2)
            expect(held).toEqual(after === "is still signed out" ? [SIGNED_OUT] : []);
          else {
            expect(tries).toBe(1);
            expect([[], [SIGNED_OUT]]).toContainEqual(held);
          }
        }).pipe(Effect.provide(services)),
      { arbitrary: { runs: 4 } },
    );

it.effect.prop(
  "a job of a signed-out agent tells the project nothing, since no post has a line to say it",
  { ...inputs, how: How },
  (draw) =>
    Effect.gen(function* () {
      const { f, now } = yield* scene(draw);
      now.answers = signedOut[draw.how];
      const reference = yield* f.send();
      yield* minute;
      expect(new Set(f.answers(reference))).toEqual(new Set(["refused"]));
      expect(heard(f).filter(SignedOutHeard)).toMatchObject([{ beforeTurn: true }]);
      expect(f.door.told).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: tell it although the request could not be saved as over.
it.effect.prop(
  "a process that a newer one has replaced tells the project nothing, since the question is the newer one's",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, now } = yield* scene(draw);
      let held: Wire | undefined;
      now.answers = { "auth/status": (wire) => void (held = wire) };
      yield* f.mention("asked");
      yield* reach("the question whether it is signed in", () => held !== undefined);
      // The newer process starts a turn of another job, so the older one can save no request as over.
      yield* f.life();
      now.answers = {};
      const other = yield* f.send({ ...f.work, job: f.work.job + "/other" });
      yield* minute;
      expect(f.answers(other)).toEqual(["ended"]);
      held!.respond({ state: "unauthenticated" });
      yield* minute;
      expect(heard(f).filter(SignedOutHeard)).toHaveLength(1);
      expect(f.door.told).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);
