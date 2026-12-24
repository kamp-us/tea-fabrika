// The line under a post whose agent's harness said that it is signed out (ticket 4710). The project keeps that in memory alone, so
// no row says it, and only a prompt that says it can read the word hears it.
import { expect, it } from "@effect/vitest";
import { SignIn } from "@kalfa/identity";
import { Format } from "@kalfa/transport";
import * as Memory from "@kalfa/transport/memory";
import { Duration, Effect, Option, Result, Schema } from "effect";

import { connect, gateway, Woken } from "./Connection.ts";
import type { ProjectHost } from "./Gateway.ts";
import { mentionRows } from "./MentionRows.ts";
import { talk, type Talk } from "./MentionTurns.test-support.ts";
import { mentionRules, ReadsSignedOut } from "./MentionTurns.ts";
import { uuid } from "./PaidTurns.test-support.ts";
import { PaidTurns } from "./PaidTurns.ts";
import { inputs } from "./Posts.test-support.ts";
import { room } from "./Project.test-support.ts";
import { draws, depth } from "./Tree.test-support.ts";

type Draw = Parameters<typeof talk>[0] & { readonly text: string };
type Turn = Effect.Success<ReturnType<Talk["ask"]>>;
type Chain = Parameters<Talk["reader"]>[0];
const slow = { ...depth, timeout: 60_000 };
const SIGNED_OUT = "@scout is not signed in, so it did not start. Nothing was paid.";
const TODAY = "@scout could not start. Nothing was paid.";
/** Every word for a turn that a prompt of main knows. It reads its replies strictly, so it knows no other. */
const KNOWN = Schema.Literals([
  "working",
  "queued",
  "away",
  "held",
  "unstarted",
  "cut",
  "withheld",
  "answered",
  "removed",
]);
/** The rows of a mention that never started, copied from main's `TurnRows.ts`. A project of main reads them strictly. */
const Uuid = Schema.String.check(Schema.isUUID(4));
const Before = Schema.TaggedStruct("told", {
  report: Schema.TaggedStruct("refused", {
    reference: Uuid,
    turn: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)),
    attempt: Uuid,
  }),
  at: Schema.Finite,
});
const before = Schema.decodeUnknownResult(Before, { onExcessProperty: "error" });

/** What the agents process's no leaves behind: the same report as for any turn that never started. */
const unstarted = (f: Talk, { held: { reference } }: Turn) =>
  f.end({ reference, turn: reference, attempt: reference }, "refused");
/** The page of the room as these people's prompt gets it. `knows` is a prompt that says it reads the new word. */
const page = (f: Talk, chain?: Chain, knows = true, states?: Talk["turns"]["states"]) =>
  Effect.gen(function* () {
    const reader = yield* f.reader(chain, undefined, states);
    return yield* reader
      .pull("history", f.shared.path)
      .pipe(Effect.provideService(ReadsSignedOut, knows));
  });
const lines = (...input: Parameters<typeof page>) =>
  Effect.map(page(...input), ({ rows }) => rows.flatMap(mentionRows).map(({ text }) => text));
const words = ({ rows }: Effect.Success<ReturnType<typeof page>>) =>
  rows.flatMap((row) =>
    row._tag === "posted" ? (row.mentions ?? []).flatMap(({ turn }) => (turn ? [turn] : [])) : [],
  );
/** The same project, opened again: the same rows, and nothing that was in memory. */
const opened = (f: Talk) =>
  PaidTurns.make(
    f.scope,
    { current: () => Result.fail("a mention has no ticket"), budget: () => Result.succeed(30) },
    mentionRules(f.place),
  );

it.effect.prop(
  "the line under a post says that the agent is not signed in, once, to the person who asked alone",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hello" + draw.text);
      yield* f.turns.signedOut(turn.held.reference);
      // Until the refusal is saved, the line says what it said before.
      expect(yield* lines(f)).toEqual(["@scout received"]);
      yield* unstarted(f, turn);
      for (let i = 0; i < 2; i++) expect(yield* lines(f)).toEqual([SIGNED_OUT]);
      // The project's owner reads the same room, and no line of it.
      expect(yield* lines(f, [f.host])).toEqual([]);
    }).pipe(Effect.scoped),
  slow,
);

/** Each other way a mention does not start, also with the mark of another cause beside it. */
const Way = Schema.Literals([
  "nothing was said of it",
  "another turn was said of",
  "the turn had its yes",
  "the project said no",
]);
it.effect.prop(
  "every other mention that did not start keeps the line of today",
  { ...inputs, way: Way },
  (draw: Draw & { readonly way: typeof Way.Type }) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hello" + draw.text);
      if (draw.way === "another turn was said of") yield* f.turns.signedOut(uuid());
      else if (draw.way !== "nothing was said of it") yield* f.turns.signedOut(turn.held.reference);
      if (draw.way === "the turn had its yes") {
        expect(yield* f.admit(turn.mine)).toEqual({ _tag: "yes" });
        yield* f.end(turn.mine, "refused");
      } else if (draw.way === "the project said no") {
        yield* f.grant(f.shared.room, "user", f.me, "Delete");
        expect(yield* f.admit(turn.mine)).toMatchObject({ _tag: "no" });
      } else yield* unstarted(f, turn);
      expect(yield* lines(f)).toEqual([TODAY]);
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "a post that was removed takes the line with it, as before",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hello" + draw.text);
      yield* f.turns.signedOut(turn.held.reference);
      yield* unstarted(f, turn);
      yield* turn.remove;
      expect(yield* lines(f)).toEqual([]);
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "a project that was opened again says the line of today, and asks nothing again",
  { ...inputs, killed: Schema.Literals(["between the two calls", "after both"]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hello" + draw.text);
      yield* f.turns.signedOut(turn.held.reference);
      if (draw.killed === "after both") yield* unstarted(f, turn);
      const { states, admit } = opened(f);
      // The report that did not arrive comes to the next project, and twice if its answer was lost.
      for (let i = 0; i < 2; i++) yield* unstarted(f, turn);
      const saved = yield* f.turnRows;
      expect(yield* lines(f, undefined, true, states)).toEqual([TODAY]);
      expect(yield* f.on(admit(f.host, turn.mine))).toMatchObject({ _tag: "no" });
      expect((yield* f.turnRows).filter(({ type }) => type === "told")).toEqual(
        saved.filter(({ type }) => type === "told"),
      );
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "what is kept of a signed-out agent writes no row, and the rows of the turn are the ones of main",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hello" + draw.text);
      const earlier = yield* f.everything;
      yield* f.turns.signedOut(turn.held.reference);
      expect(yield* f.everything).toEqual(earlier);
      yield* unstarted(f, turn);
      // Read before anybody looks at the room, since a reader saves rows of its own.
      const added = (yield* f.everything).filter(
        (row) => !earlier.some((old) => old.stream === row.stream && old.id === row.id),
      );
      expect(added.map(({ stream }) => stream)).toEqual(["os/turns"]);
      const { reference } = turn.held;
      expect(Result.getOrThrow(before(added[0]!.body))).toEqual({
        _tag: "told",
        report: { _tag: "refused", reference, turn: reference, attempt: reference },
        at: expect.any(Number),
      });
    }).pipe(Effect.scoped),
  slow,
);

it.effect.prop(
  "a prompt that does not say it reads the new word gets only words that a prompt of main reads",
  inputs,
  (draw: Draw) =>
    Effect.gen(function* () {
      const f = yield* talk(draw);
      const turn = yield* f.ask("hello" + draw.text);
      yield* f.turns.signedOut(turn.held.reference);
      yield* unstarted(f, turn);
      const reply = yield* page(f, undefined, false);
      expect(words(reply)).toEqual(["unstarted"]);
      expect(words(reply).every(Schema.is(KNOWN))).toBe(true);
      expect(reply.rows.flatMap(mentionRows).map(({ text }) => text)).toEqual([TODAY]);
      expect(yield* lines(f, undefined, false)).toEqual([TODAY]);
    }).pipe(Effect.scoped),
  slow,
);

/** A project that says of each question only whether whoever asks reads the new word. */
const asking = (host: ProjectHost): ProjectHost => ({
  ...host,
  exchange: () =>
    Effect.map(ReadsSignedOut, (knows) => ({
      _tag: "failed" as const,
      reason: knows ? ("denied" as const) : ("invalid" as const),
    })),
});
const ping = Duration.seconds(10);
const Challenge = Schema.Struct({ challenge: SignIn.Challenge });

it.effect.prop(
  "a prompt of this build says that it reads the new word, and one of main does not",
  // The installed prompt asks for wakes, so this build's hello is read with them and without.
  { ...draws, features: Schema.Literals(["none", "wakes"]), woken: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const { host, a, f, prepared } = yield* room(draw);
      yield* host.register(prepared);
      const signer = yield* a.home.signer(prepared);
      const pair = Effect.gen(function* () {
        const [client, server] = yield* Memory.pair;
        yield* Effect.forkScoped(
          Effect.scoped(gateway(asking(host), server, ping)).pipe(Effect.ignore),
        );
        return client;
      });
      const link = yield* connect(yield* pair, prepared, signer).pipe(
        Effect.provideService(Woken, draw.woken ? () => {} : undefined),
      );
      expect(yield* link.exchange({ _tag: "computers" })).toEqual({
        _tag: "failed",
        reason: "denied",
      });
      // Main's hello, frame by frame: it lists no word for this.
      const socket = yield* pair;
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;
      const format = yield* Format;
      const next = Effect.gen(function* () {
        const [frame] = yield* reader.pull;
        if (typeof frame !== "string") return yield* Effect.die("not a text frame");
        return yield* format.read(frame);
      });
      const send = (method: string, value: Schema.Json) =>
        Effect.flatMap(format.write({ method, value, trace: Option.none() }), writer.write);
      const { challenge } = yield* Schema.decodeUnknownEffect(Challenge)((yield* next).value);
      const proof = yield* SignIn.prove(f.project, challenge, signer);
      yield* send("hello", {
        versions: [1],
        features: draw.features === "wakes" ? ["wakes"] : [],
        proof: Schema.encodeSync(SignIn.Proof)(proof),
      });
      yield* next;
      yield* send("call", { ref: "1", op: { _tag: "computers" } });
      let reply = yield* next;
      while (reply.method !== "answerCall") reply = yield* next;
      expect(reply.value).toMatchObject({ outcome: { _tag: "failed", reason: "invalid" } });
    }).pipe(Effect.provide(Format.layerJsonRpc), Effect.scoped),
  depth,
);
