// When a script goes on with what a step says on its own timer: while the person who asked for that timer may use the room, as the installed
// guard and the access rows tell it.
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Clock, Deferred, Duration, Effect, Equal, Fiber, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { blank, world } from "./Bindings.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { native } from "./Pack.test-support.ts";
import { byFile, read, reasked } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
/** A look of the host, and a moment of real time for what it signs. */
const round = TestClock.adjust(recheck).pipe(
  Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 300 })),
  Effect.andThen(Effect.promise(() => new Promise<void>((done) => setTimeout(done, 5)))),
);
/** Let time pass until nothing was saved for three looks. */
const still = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  let last: Record<string, number> = {};
  for (let tries = 0, same = 0; tries < 80; tries++) {
    yield* round;
    const now: Record<string, number> = {};
    for (const name of yield* Stream.runCollect(ledger.streams("")))
      now[name] = (yield* read(ledger, name)).length;
    same = Equal.equals(now, last) ? same + 1 : 0;
    if (same === 3) return;
    last = now;
  }
  return yield* Effect.die(new Error("the ledger never came to rest"));
});

/** Whoever asks for a chain of timers. Only the guest can lose the room, and an agent of the guest with them. */
type Asker = "owner" | "guest" | "agent" | "file";
/** `by`: which chain, `left`: how many of its timers still follow. */
const Word = Schema.Struct({ by: Schema.String, left: Schema.Int });
type Word = typeof Word.Type;
const Chain = Schema.Struct({ by: Schema.String, waits: Schema.Array(Schema.Int) });
const clock = Program.make("clock", {
  ...blank,
  inputs: { go: Chain.annotate({ actions: [] }) },
  events: { said: Word },
});
const keeper = Program.make("keeper", {
  ...blank,
  inputs: { keep: Word.annotate({ actions: [] }) },
});
const Chains = State.make("chains", {
  schema: Schema.Record(Schema.String, Chain),
  defaultValue: () => ({}),
});
const isChains = Schema.is(Schema.Struct({ chains: Schema.Record(Schema.String, Chain) }));
/** What a journal keeps of a step that said a word. */
const isSaid = Schema.is(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        value: Schema.Struct({ events: Schema.NonEmptyArray(Schema.Struct({ data: Word })) }),
      }),
    }),
  }),
);
const Identity = Schema.Struct({ senders: Schema.Array(Schema.Json) });

/** A script whose first step says a word on each of its timers, and whose second keeps what the script sends it. */
const talk = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  /** The waits of the timers that the step sets when it starts. */
  first: readonly number[],
  /** Runs once the step's word is saved, before anybody can read it. */
  spoken: () => Effect.Effect<void>,
) {
  /** Each word that reached the last step, and in whose name. */
  const kept: { readonly word: Word; readonly senders: unknown }[] = [];
  /** When each timer that is set and has not fired is due. */
  const due = new Map<string, { readonly word: Word; readonly at: number }>();
  const arm = Effect.fnUntraced(function* ({ by, waits }: typeof Chain.Type) {
    const [wait, ...rest] = waits;
    if (wait === undefined) return;
    const word = { by, left: rest.length };
    due.set(JSON.stringify(word), { word, at: (yield* Clock.currentTimeMillis) + wait });
    const ref = yield* Process.startTimer(wait);
    yield* Chains.set({ ...(yield* Chains), [ref]: { by, waits: rest } });
  });
  /** The world below, once it is made. No script writes before that. */
  let made: { readonly project: string; readonly ledger: Ledger["Service"] } | undefined;
  const f = yield* world(draw, {
    guarded: true,
    writing: Effect.fnUntraced(function* (stream, type) {
      if (type !== "applied" || !stream.startsWith("journal/flow/")) return;
      const last = (yield* read(made!.ledger, stream).pipe(Effect.orDie)).findLast(
        (row) => row.type === "message",
      );
      if (isSaid(last?.body)) yield* spoken();
    }),
    // A person starts the script here, and no start file does. So the host reads that chain's timers as asked for by the project.
    change: (tx) => ({
      ...tx,
      read: (stream, ...rest) => {
        const page = tx.read(stream, ...rest);
        if (!stream.startsWith("journal/flow/")) return page;
        const entries = page.entries.map((row) =>
          reasked(row, ({ id, states }) =>
            isChains(states) && states.chains[id.slice("timer:".length)]?.by === "file"
              ? byFile(made!.project)
              : undefined,
          ),
        );
        return { ...page, entries };
      },
    }),
    scripts: {
      root: "talk",
      files: {
        talk: [
          "from . use clock, keeper",
          "inputs go a.go",
          "clock as a",
          "keeper as k",
          "@a: said -> @k.keep { by: by, left: left }",
        ].join("\n"),
      },
    },
    natives: [
      native("clock", {
        declaration: clock,
        implementation: Program.implement(clock, {
          init: () => arm({ by: "start", waits: first }),
          inputs: { go: arm },
          timeout: ({ ref }) =>
            Effect.gen(function* () {
              const { by, waits } = (yield* Chains)[ref]!;
              yield* Program.emit(clock, "said", { by, left: waits.length });
              yield* arm({ by, waits });
            }),
        }),
      }),
      native("keeper", {
        declaration: keeper,
        implementation: Program.implement(keeper, {
          inputs: {
            keep: (word) =>
              Effect.gen(function* () {
                const { identity } = (yield* Program.Step).metadata;
                kept.push({ word, senders: Schema.decodeUnknownSync(Identity)(identity).senders });
              }),
          },
        }),
      }),
    ],
  });
  made = f;
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  const grant = (type: "Write" | "Delete") =>
    Effect.orDie(Effect.asVoid(f.grant(f.room, "user", f.them, type)));
  yield* grant("Write");
  const agent = yield* f.summon;
  // An agent needs a grant of its own beside its person's.
  yield* f.grant(f.room, "agentUser", "agent:" + encodeURIComponent(agent.id));
  const senders = { owner: f.host, guest: f.guest, agent, file: f.host };
  const job = yield* f.register([], f.room);
  let sent = 0;
  const send = Effect.fnUntraced(function* (who: Asker, message: Schema.Json) {
    const { p, run } = yield* f.install([senders[who]]);
    const answer = yield* run(p.submit(job.to, delivery("talk" + sent++), message));
    expect(answer).toMatchObject({ _tag: "accepted" });
  });
  return {
    ...f,
    kept,
    due,
    senders,
    send,
    /** How many words the script ever sent on. */
    sends: Effect.gen(function* () {
      const rows = yield* read(f.ledger, "inbox/" + job.step(1));
      return rows.filter(({ type }) => type === "addressed").length;
    }),
    lose: grant("Delete"),
    regain: grant("Write"),
  };
});

/** How far apart two timers of one chain are: time for a hundred looks, so what one timer brings is over before the next one. */
const span = Duration.toMillis(recheck) * 96;
const Length = Schema.Literals([1, 2]);
const cases = {
  ...draws,
  starter: Arbitrary.schema(Schema.Literals(["owner", "guest", "agent"])),
  loser: Arbitrary.schema(Schema.Literals(["guest", "agent"])),
  other: Arbitrary.schema(Schema.Literals(["owner", "owner", "file"])),
  lengths: Arbitrary.schema(Schema.Tuple([Length, Length, Length])),
  /** Whose first timer comes first, and so on. */
  turn: Arbitrary.schema(Schema.Literals([0, 1, 2])),
  /** Which timer of those who can lose the room the loss and the restart meet. */
  hit: Arbitrary.schema(Schema.Literals([0, 1, 2, 3])),
  back: Arbitrary.schema(Schema.Literals(["at once", "after the next timer", "at the end"])),
};
const reached = new Set<string>();
/** Each pair below has draws of its own. */
let seed = 4470;

// S1. Plants: give a timer's event no asker; or let the script go on with a timer's event without asking about its asker's access.
// `restart`: the host stops once the timer is set, while it falls due, or once its word is saved and before anybody reads it.
for (const loss of ["never", "after the word", "before the timer"] as const)
  for (const restart of ["no", "set", "due", "saved"] as const) {
    // A timer that the guard refuses says no word, so nothing can stop the host after it.
    if (loss === "before the timer" && restart === "saved") continue;
    it.effect.prop(
      `S1 property: a script goes on with a timer's event once, and only while whoever asked for the timer may use the room (access lost: ${loss}, restart: ${restart})`,
      cases,
      ({ starter, loser, other, lengths, turn, hit, back, ...draw }) =>
        Effect.gen(function* () {
          let spoken = Effect.void;
          const chains = (
            [
              ["start", starter],
              ["loser", loser],
              [other === "file" ? "file" : "other", other],
            ] as const
          ).map(([by, asker], i) => {
            // Each chain has a part of the span of its own, so its timers come between the others'.
            const at = (span * (1 + ((i + turn) % 3))) / 4;
            const waits = lengths[i] === 1 ? [at] : [at, span];
            return { by, asker, waits };
          });
          const askerOf = new Map(chains.map(({ by, asker }) => [by as string, asker]));
          const weak = (who: Asker) => who === "guest" || who === "agent";
          const f = yield* talk(draw, chains[0]!.waits, () =>
            Effect.suspend(() => {
              const now = spoken;
              spoken = Effect.void;
              return now;
            }),
          );
          yield* f.send(starter, { _tag: "@wake" });
          for (const { by, asker, waits } of chains.slice(1))
            yield* f.send(asker, { _tag: "go", data: { by, waits } });
          yield* still(f.ledger);
          expect(f.due.size, "every chain's first timer is set").toBe(3);

          let lost = false;
          /** The words said and not sent on yet, in order, and all that were. */
          const open: Word[] = [];
          const done: Word[] = [];
          const may = (who: Asker) => who === "owner" || (weak(who) && !lost);
          const check = Effect.fnUntraced(function* (when: string) {
            while (open[0] && may(starter) && may(askerOf.get(open[0].by)!))
              done.push(open.shift()!);
            for (let tries = 0; f.kept.length < done.length && tries < 60; tries++) yield* round;
            yield* still(f.ledger);
            expect(
              f.kept.map(({ word }) => word),
              when,
            ).toEqual(done);
            expect(yield* f.sends, when).toBe(done.length);
            if (!open[0]) return;
            const head = askerOf.get(open[0].by)!;
            if (head === "file") reached.add("a word of the start file waits");
            else if (may(starter)) reached.add("a word waits for its asker alone");
            else reached.add("a word waits for whoever started the script");
            if (open.some(({ by }) => askerOf.get(by) === "owner"))
              reached.add("a later word of another person waits behind it");
          });
          const regain = Effect.suspend(() => {
            if (open.some(({ by }) => weak(askerOf.get(by)!))) reached.add("a held word goes on");
            lost = false;
            return f.regain;
          });

          const targets = chains
            .filter(({ asker }) => weak(asker))
            .reduce((count, { waits }) => count + waits.length, 0);
          let seen = 0;
          let struck = -1;
          for (let count = 0; f.due.size; count++) {
            const [key, { word, at }] = [...f.due].reduce((a, b) => (b[1].at < a[1].at ? b : a));
            const who = askerOf.get(word.by)!;
            const now = weak(who) && struck < 0 && seen++ === hit % targets;
            if (now) {
              struck = count;
              reached.add(
                (word.by === "start" ? "of a start, " : "of a message, ") +
                  (chains.some(({ by, waits }) => by === word.by && waits.length - 1 === word.left)
                    ? "first timer"
                    : "second timer"),
              );
              reached.add("asked by " + (who === "agent" ? "an agent" : "a person"));
            }
            const leaves = now && loss === "after the word";
            if (now && loss === "before the timer") {
              yield* f.lose;
              lost = true;
            }
            if (now && restart === "set") yield* f.restart;
            if (now && restart === "due") yield* f.down;
            const saved = yield* Deferred.make<void>();
            const gate = yield* Deferred.make<void>();
            if (now && restart === "saved")
              spoken = Effect.andThen(Deferred.succeed(saved, undefined), Deferred.await(gate));
            else if (leaves) spoken = f.lose;
            f.due.delete(key);
            const left = at - (yield* Clock.currentTimeMillis);
            expect(left, "the timer is still to come").toBeGreaterThan(0);
            yield* TestClock.adjust(left);
            if (now && restart === "due") yield* f.up;
            if (now && restart === "saved") {
              yield* Deferred.await(saved);
              // The write that waits breaks off once the host closes. Else the host gives it five real seconds to end first.
              const closing = yield* Effect.forkChild(f.down);
              yield* Effect.repeat(Effect.yieldNow, { times: 200 });
              yield* Deferred.interrupt(gate);
              yield* Fiber.join(closing);
              if (leaves) yield* f.lose;
              yield* f.up;
            }
            if (leaves) lost = true;
            // The guard refuses the timer of somebody who may not use the room, and it never comes again.
            if (weak(who) && lost && !leaves) reached.add("a refused timer");
            else open.push(word);
            yield* check("timer " + count);
            const over = back === "at once" ? 0 : back === "after the next timer" ? 1 : Infinity;
            if (lost && count === struck + over) {
              if (done.length && lost) reached.add("access back while timers are left");
              yield* regain;
              yield* check("access back after timer " + count);
            }
          }
          expect(struck, "the drawn timer came").toBeGreaterThanOrEqual(0);
          if (lost) yield* regain;
          yield* check("access back at the end");
          yield* f.restart;
          yield* check("after one more restart");
          expect(f.kept.map(({ senders }) => senders)).toEqual(
            done.map(({ by }) => [
              Schema.encodeUnknownSync(Schema.Json)({ ...f.senders[askerOf.get(by)!] }),
            ]),
          );
        }).pipe(Effect.scoped),
      { arbitrary: { ...depth.arbitrary, seed: seed++ } },
    );
  }
it("S1 the draws reach every class", () => {
  expect([...reached].toSorted()).toEqual(
    [
      "a held word goes on",
      "a later word of another person waits behind it",
      "a refused timer",
      "a word of the start file waits",
      "a word waits for its asker alone",
      "a word waits for whoever started the script",
      "access back while timers are left",
      "asked by a person",
      "asked by an agent",
      "of a message, first timer",
      "of a message, second timer",
      "of a start, first timer",
      "of a start, second timer",
    ].toSorted(),
  );
});
