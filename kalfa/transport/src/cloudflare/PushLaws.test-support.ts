// The laws of the gateway's push (U1 to U8 of ticket 3223): the generators and the suite. One suite runs on two worlds, the stand-in
// (`Push.test.ts`) on every pull request and real workerd (`GatewayLaws.integration.test.ts`) in the proof run, on the worlds of
// `GatewayLaws.test-support.ts` and its fixture app. What only the stand-in can make (a closing mark that cannot be written, a `send` that
// throws, a socket whose attachment another part of the class wrote, options a cast lets through) and what only it can see (the spans) is
// asked of `world.standIn`. Every generator is an Effect Arbitrary, built on `../Transport.test-support.ts`, which this file imports and never
// edits. Each law makes, from each draw, one input for every class it names, so every class is reached in every run.
import { expect } from "@effect/vitest";
import type { Vitest } from "@effect/vitest";
import { Arbitrary, Cause, Deferred, Effect, Exit, Fiber, Option, Predicate, Stream } from "effect";
import type { Scope, Tracer } from "effect";

import { Format, Transport } from "../index.ts";
import {
  between,
  SEED,
  secretForms,
  spanText,
  wellFormedText,
  word,
} from "../Transport.test-support.ts";
import { REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import { Command } from "./gateway-wire.test-support.ts";
import type { Script } from "./gateway-wire.test-support.ts";
import {
  afterwards,
  begun,
  calls,
  connected,
  echo,
  endedWith,
  inboxed,
  nextFrame,
  nextReport,
  reply,
  tell,
} from "./GatewayLaws.test-support.ts";
import type { Session, World } from "./GatewayWorld.test-support.ts";
import { ConnectionId, Tag, Target } from "./index.ts";
import { Pushed } from "./push-wire.test-support.ts";

type Value = typeof Pushed.Type;

// ---- the generators

/** The characters whose UTF-8 width is 1, 2, 3 and 4 bytes. */
const WIDTHS = ["a", "é", "€", "😀"] as const;

const utf8 = new TextEncoder();

/** How many bytes of UTF-8 a text is. */
export const bytesOf = (text: string): number => utf8.encode(text).length;

/**
 * A text of exactly `bytes` bytes of UTF-8, built from characters of one, two, three and four bytes in turn, starting at width number
 * `start`; a character too wide for what is left is an `a`.
 */
export const ofBytes = (bytes: number, start: number): string => {
  let text = "";
  let left = bytes;

  for (let index = start; left > 0; index++) {
    const unit = WIDTHS[index % WIDTHS.length] ?? "a";
    const width = bytesOf(unit);
    const next = width <= left ? unit : "a";

    text += next;
    left -= bytesOf(next);
  }

  return text;
};

/** What one draw of (t) holds: a word, where the widths start, a byte length a tag may have, and one it may not. */
interface TagSeed {
  readonly word: string;
  readonly start: number;
  readonly bytes: number;
  readonly over: number;
}

/** The generator (t): the parts every tag class is built from. */
export const tagSeeds: Arbitrary.Arbitrary<TagSeed> = Arbitrary.all({
  word,
  start: between(0, 3),
  bytes: between(1, 254),
  over: between(255, 400),
});

/** The tags of (t) a gateway takes: a word, 254 bytes of mixed widths, 127 characters of two bytes (254 bytes), and a drawn length. */
export const takenTags = (
  seed: TagSeed,
): ReadonlyArray<{ readonly id: string; readonly tag: string }> => [
  { id: "a word", tag: seed.word },
  { id: "254 bytes of characters of one to four bytes", tag: ofBytes(254, seed.start) },
  { id: "127 characters of two bytes (254 bytes)", tag: "é".repeat(127) },
  { id: `${seed.bytes} bytes`, tag: ofBytes(seed.bytes, seed.start) },
];

/** The tags of (t) a gateway refuses: 255 bytes, 128 characters of two bytes (256 bytes), the empty text, and a drawn length past 254. */
export const refusedTags = (
  seed: TagSeed,
): ReadonlyArray<{ readonly id: string; readonly tag: string }> => [
  { id: "255 bytes of characters of one to four bytes", tag: ofBytes(255, seed.start) },
  { id: "128 characters of two bytes (256 bytes)", tag: "é".repeat(128) },
  { id: "the empty text", tag: "" },
  { id: `${seed.over} bytes`, tag: ofBytes(seed.over, seed.start) },
];

/** The generator (a): a value to push, a whole number and a text with marks, letters past ASCII and an emoji in it. */
const values: Arbitrary.Arbitrary<Value> = Arbitrary.all({
  n: between(-1_000_000, 1_000_000),
  text: wellFormedText,
});

/** What one draw of (p1) to (p4) holds: the target tag's word, how many connections carry it and which lists it twice, the others, the value. */
interface CrowdSeed {
  readonly word: string;
  readonly on: number;
  readonly twice: number;
  readonly others: number;
  readonly off: number;
  readonly value: Value;
}

const crowds: Arbitrary.Arbitrary<CrowdSeed> = Arbitrary.all({
  word,
  on: between(1, 4),
  twice: between(0, 3),
  others: between(1, 3),
  off: between(1, 3),
  value: values,
});

/** What one draw of (c) holds: a value, and the last 12 hex digits of an id no connection has. */
const ids: Arbitrary.Arbitrary<{
  readonly value: Value;
  readonly fresh: number;
  readonly third: number;
}> = Arbitrary.all({ value: values, fresh: between(0, 2 ** 40), third: between(0, 2 ** 40) });

/** What one draw of U6 holds: the tag parts, how many distinct tags, how many repeats, and the value. */
const tagLists = Arbitrary.all({
  tags: tagSeeds,
  distinct: between(0, 9),
  repeats: between(0, 3),
  value: values,
});

/** An id of the UUID form, made from a number: no connection the gateway made has it. */
const madeUpId = (n: number): ConnectionId =>
  ConnectionId.make(`00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`);

// ---- what a law reads

/** The tag every law pushes to, from a word: its `:` keeps it apart from any word a span attribute holds. */
const paneTag = (text: string): Tag => Tag.make(`pane:${text}`);

/** The tags of connection `index` other than the target. */
const otherTags = (text: string, index: number, count: number): ReadonlyArray<Tag> =>
  Array.from({ length: count }, (_, each) => Tag.make(`other:${text}:${index}:${each}`));

const toTag = (tag: Tag): Target => Target.cases.tag.make({ tag });

/** A frame read as the value it carries and the trace it carried. */
const readPushed = (frame: string) =>
  Stream.make(frame).pipe(
    Transport.decodeTraced(Pushed),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.provide(Format.layerJsonRpc),
    Effect.orDie,
  );

/** The next frame a session gets, read as a pushed value. */
const nextPushed = (world: World, session: Session) =>
  Effect.flatMap(nextFrame(world, session.client), (frame) =>
    Effect.map(readPushed(frame), ({ value }) => value),
  );

/** Every frame waiting for each session after every event has come, taken. */
const leftOver = (world: World, sessions: ReadonlyArray<Session>) =>
  Effect.andThen(world.settle, Effect.forEach(sessions, inboxed));

/** Whether a session's socket has ended. */
const isEnded = (session: Session): boolean => Deferred.isDoneUnsafe(session.client.ended);

/** The `transport.push` spans the stand-in recorded. */
const pushSpans = (world: World): ReadonlyArray<Tracer.Span> =>
  world.standIn?.spans.filter(({ name }) => name === "transport.push") ?? [];

/** The counts a push span holds, by name. */
const countsOf = (span: Tracer.Span | undefined) =>
  span === undefined
    ? undefined
    : Object.fromEntries(
        ["to", "found", "sent", "skipped", "dropped"].map((name) => [
          name,
          span.attributes.get(`kalfa.transport.push.${name}`),
        ]),
      );

/** Waits until the fixture says its `closed` handler of connection `id` was called. */
const closedRan = (world: World, session: Session, id: string) =>
  Effect.gen(function* () {
    let done = false;

    while (!done) {
      done = calls([yield* nextReport(world, session)], "closed", id).length > 0;
    }
  });

/** The connection a fixture session is, from its reply to a frame. */
const idOf = (world: World, session: Session) =>
  Effect.map(echo(world, session, "id"), ({ id }) => id);

// ---- the suite

/** How a suite runs: how many runs a law gets, how many draws each run holds, and whether the draws run side by side. */
interface SuiteOptions {
  readonly runs: number;
  readonly draws: number;
  readonly concurrency: 1 | "unbounded";
}

/** The laws U1 to U8, registered on `tester`, each run on a world that `make` builds fresh for each draw. */
export const pushLaws = <R>(
  tester: Vitest.Tester<Scope.Scope | R>,
  make: (script: typeof Script.Type) => Effect.Effect<World, never, Scope.Scope | R>,
  options: SuiteOptions,
): void => {
  const upTo = (runs: number) => ({
    arbitrary: { seed: SEED, runs: Math.min(options.runs, runs) },
  });

  const draws = <A>(arbitrary: Arbitrary.Arbitrary<A>) =>
    Arbitrary.array(arbitrary, { minLength: options.draws, maxLength: options.draws });

  /** Runs `body` for each draw, on a world of its own, with the world's tracer and logger in place. */
  const each = <A>(
    drawn: ReadonlyArray<A>,
    body: (world: World, seed: A) => Effect.Effect<void, never, Scope.Scope | R>,
  ) =>
    Effect.forEach(
      drawn,
      (seed) => Effect.flatMap(make(REAL_SCRIPT), (world) => world.watch(body(world, seed))),
      {
        concurrency: options.concurrency,
        discard: true,
      },
    );

  /**
   * (p1) to (p4): connections that carry the target tag (one lists it twice, each has other tags too), connections without it, and a socket the
   * class accepted itself with the target's platform tag; then, after a sleep when `sleep` says so, one push to the tag.
   */
  const crowd = (world: World, seed: CrowdSeed, sleep: boolean) =>
    Effect.gen(function* () {
      const target = paneTag(seed.word);
      const on: Array<Session> = [];
      const off: Array<Session> = [];

      for (let index = 0; index < seed.on; index++) {
        const others = otherTags(seed.word, index, seed.others);
        const tags =
          index === seed.twice % seed.on ? [target, ...others, target] : [target, ...others];

        on.push(yield* connected(world, { tags }));
      }

      for (let index = 0; index < seed.off; index++) {
        off.push(
          yield* connected(
            world,
            index % 2 === 0 ? undefined : { tags: otherTags(`off-${seed.word}`, index, 2) },
          ),
        );
      }

      const stranger = yield* world.accept([`t:${target}`]);

      yield* leftOver(world, [...on, ...off, stranger]);

      if (sleep) {
        yield* world.sleep;
      }

      const closesBefore =
        world.standIn === undefined ? undefined : yield* world.standIn.closeCalls;

      expect(yield* world.push(toTag(target), seed.value), "the push succeeds").toBe("ok");

      for (const [index, session] of on.entries()) {
        expect(
          yield* nextPushed(world, session),
          `connection ${index} with the tag gets the value, read back equal`,
        ).toEqual(seed.value);
      }

      const [onLeft, offLeft, strangerLeft] = [
        yield* leftOver(world, on),
        yield* leftOver(world, off),
        yield* leftOver(world, [stranger]),
      ];

      expect(
        onLeft.flat(),
        "each connection with the tag gets it exactly once, as one frame",
      ).toEqual([]);
      expect(offLeft.flat(), "a connection without the tag gets nothing").toEqual([]);
      expect(
        strangerLeft.flat(),
        "a socket the class accepted itself with the same platform tag gets nothing",
      ).toEqual([]);
      expect([...on, ...off, stranger].filter(isEnded).length, "no socket is closed").toBe(0);

      if (closesBefore !== undefined && world.standIn !== undefined) {
        expect(yield* world.standIn.closeCalls, "the gateway closed nothing").toBe(closesBefore);
      }
    });

  // U1. Plant: find the bare tag, without `t:`: no connection is found, the first value check is red; send to every listed socket without reading
  // its state: the stranger of (p3) gets the frame, red; close a socket whose state cannot be read, as a refused frame does: the stranger is
  // closed, red; list a socket once for each tag entry (no dedupe at upgrade, the stand-in keeps entries): the connection of (p1) that lists the
  // tag twice gets two frames, red.
  tester.prop(
    "U1 property: from outside any event, a push to a tag reaches every open gateway connection carrying it exactly once, as one frame that decode reads back equal; connections without it and a socket the class accepted itself with the same platform tag get nothing; no socket is closed; nothing is refused",
    { seeds: draws(crowds) },
    ({ seeds }) => each(seeds, (world, seed) => crowd(world, seed, false)),
    upTo(150),
  );

  // U2. Plant: keep the sockets `upgrade` accepted in a `Map` in `serve`'s memory and push to those, never calling `find`: after the sleep none is
  // found, the first value check is red.
  tester.prop(
    "U2 property: a push after the object slept reaches every tagged connection opened before the sleep, and nothing else",
    { seeds: draws(crowds) },
    ({ seeds }) => each(seeds, (world, seed) => crowd(world, seed, true)),
    upTo(100),
  );

  // U3. Plant: run each send under the connection's lock: the frame comes after the held handler's reply, or never before the law's wait runs out,
  // red.
  tester.prop(
    "U3 property: a push while a frame handler of the same connection is held reaches the client before that handler's reply, and the handler then runs to its end",
    { seeds: draws(Arbitrary.all({ word, value: values })) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const target = paneTag(seed.word);
          const held = yield* connected(world, { tags: [target] });
          const releaser = yield* connected(world);
          const heldId = yield* idOf(world, held);

          yield* tell(held, Command.cases.hold.make({}));
          yield* begun(world, held, '"hold"');

          const pushing = yield* Effect.forkScoped(world.push(toTag(target), seed.value));

          expect(
            yield* nextPushed(world, held),
            "the pushed value reaches the client while its handler is held, before the handler's reply",
          ).toEqual(seed.value);

          yield* tell(releaser, Command.cases.release.make({}));

          expect((yield* reply(world, held)).outcome, "the held handler then replies").toEqual({
            held: true,
          });
          expect(yield* Fiber.join(pushing), "the push succeeds").toBe("ok");

          const reports = yield* afterwards(world, held);

          expect(
            reports.filter(
              (report) =>
                Predicate.isTagged(report, "Returned") &&
                report.id === heldId &&
                report.event === "frame" &&
                report.ok,
            ).length,
            "and the held handler runs to its end",
          ).toBe(1);
        }),
      ),
    upTo(100),
  );

  // U4. Plant: drop the closing check: the socket closed by its handler (p6) and the one whose mark could not be written (p7) are no longer
  // skipped, the span's skipped count is short, red; call `send` without catching its defect: the push dies at (p8), and the connections
  // after it get nothing, red.
  tester.prop(
    "U4 property: a connection closed by its handler, a connection whose closing mark could not be written, and a socket whose send throws never fail or kill the push; every other tagged connection still gets the frame; the span counts the first two as skipped and the third as dropped",
    { seeds: draws(Arbitrary.all({ word, on: between(1, 3), value: values })) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const target = paneTag(seed.word);
          const stand = world.standIn;

          // (p8) is accepted first, so the platform lists it before the connections that must still get the frame.
          const throwing =
            stand === undefined ? undefined : yield* connected(world, { tags: [target] });
          const throwingId = throwing === undefined ? undefined : yield* idOf(world, throwing);

          // (p6): its handler closes it. On the stand-in its close event is held, so it stays listed, as a busy object keeps it.
          if (stand !== undefined) {
            yield* stand.holdCloseEvents(true);
          }

          const closedByApp = yield* connected(world, { tags: [target] });

          yield* tell(closedByApp, Command.cases.close.make({ code: 1000 }));
          yield* endedWith(world, closedByApp);

          // (p7): the same, with the closing mark unwritable, so only the gateway's memory says it is closing.
          const unmarked =
            stand === undefined ? undefined : yield* connected(world, { tags: [target] });

          if (stand !== undefined && unmarked !== undefined) {
            yield* stand.fault("closing mark");
            yield* tell(unmarked, Command.cases.close.make({ code: 1000 }));
            yield* endedWith(world, unmarked);
            yield* stand.fault("none");
          }

          const on: Array<Session> = [];

          for (let index = 0; index < seed.on; index++) {
            on.push(yield* connected(world, { tags: [target] }));
          }

          yield* leftOver(world, [...on, ...(throwing === undefined ? [] : [throwing])]);

          if (stand !== undefined && throwingId !== undefined) {
            yield* stand.failSend(throwingId);
          }

          expect(yield* world.push(toTag(target), seed.value), "the push succeeds").toBe("ok");

          for (const [index, session] of on.entries()) {
            expect(
              yield* nextPushed(world, session),
              `connection ${index} still gets the value`,
            ).toEqual(seed.value);
          }

          expect((yield* leftOver(world, on)).flat(), "and gets it once").toEqual([]);

          if (stand !== undefined && throwing !== undefined) {
            expect(
              (yield* leftOver(world, [throwing])).flat(),
              "the socket whose send threw got nothing",
            ).toEqual([]);
            expect(countsOf(pushSpans(world).at(-1)), "the span counts what the push did").toEqual({
              to: "tag",
              found: seed.on + 3,
              sent: seed.on,
              skipped: 2,
              dropped: 1,
            });
            yield* stand.holdCloseEvents(false);
            yield* world.settle;
          }
        }),
      ),
    upTo(100),
  );

  // U5. Plant: swallow the refusal and succeed with nothing sent: the outcome check is red; map the refusal to a defect: the push dies, red; on a
  // refusal send the value through `JSON.stringify` instead: a client gets a frame, red; skip the target's check: the empty tag is pushed to
  // the platform's `t:` and succeeds, red.
  tester.prop(
    "U5 property: a value the schema refuses fails push with a FormatError of value, and no client gets a frame; on the stand-in, a target a cast lets through (an empty tag, a kind the gateway does not know, no target) makes push die, and no client gets a frame",
    { seeds: draws(crowds) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const target = paneTag(seed.word);
          const on: Array<Session> = [];

          for (let index = 0; index < seed.on; index++) {
            on.push(yield* connected(world, { tags: [target] }));
          }

          yield* leftOver(world, on);

          expect(
            yield* world.push(toTag(target), { n: seed.value.n + 0.5, text: seed.value.text }),
            "a number that is not whole fails the push with a FormatError of value",
          ).toBe("value");
          expect((yield* leftOver(world, on)).flat(), "and no client gets a frame").toEqual([]);

          const stand = world.standIn;

          if (stand === undefined) {
            return;
          }

          for (const [id, to] of [
            ["an empty tag", { _tag: "tag", tag: "" }],
            ["a kind the gateway does not know", { _tag: "room", tag: target }],
            ["no target", null],
          ] as const) {
            const exit = yield* stand.pushUnchecked(to, seed.value);

            expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), `${id}: push dies`).toBe(
              true,
            );
          }

          expect((yield* leftOver(world, on)).flat(), "and no client gets a frame").toEqual([]);
        }),
      ),
    upTo(100),
  );

  // U6. Plant: allow 10 app tags: the 10-tag list reaches the platform as 11 and dies there, after the platform was called, red; count raw entries,
  // not distinct ones: 9 distinct tags with repeats die, red; drop the prefix's two bytes from the limit: a 255-byte tag reaches the platform as
  // 257 bytes and dies there, after the platform was called, red.
  tester.prop(
    "U6 property: upgrade takes 0 to 9 distinct tags of up to 254 bytes, duplicates counted once, and each is reachable by a push; options a cast lets through with 10 distinct tags, a tag over 254 bytes, an empty tag or a tag that is no text die at upgrade before the platform is called",
    { seeds: draws(tagLists) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const candidates = takenTags(seed.tags).map(({ tag }) => tag);

          for (let index = 0; candidates.length < 9 + takenTags(seed.tags).length; index++) {
            candidates.push(`k${index}:${seed.tags.word}`);
          }

          const distinct = [...new Set(candidates)]
            .slice(0, seed.distinct)
            .map((tag) => Tag.make(tag));
          const repeated =
            distinct.length === 0
              ? []
              : Array.from(
                  { length: seed.repeats },
                  (_, index) => distinct[index % distinct.length],
                );
          const tags = [...distinct, ...repeated.filter(Predicate.isNotUndefined)];

          const tagged = yield* connected(world, { tags });
          const bystander = yield* connected(world);

          yield* leftOver(world, [tagged, bystander]);

          for (const [index, tag] of distinct.entries()) {
            const value = { n: index, text: seed.value.text };

            expect(yield* world.push(toTag(tag), value), `tag ${index}: the push succeeds`).toBe(
              "ok",
            );
            expect(
              yield* nextPushed(world, tagged),
              `tag ${index} of ${bytesOf(tag)} bytes reaches the connection`,
            ).toEqual(value);
          }

          expect(
            (yield* leftOver(world, [tagged, bystander])).flat(),
            "each push reaches the connection once, and nothing reaches a connection without the tags",
          ).toEqual([]);

          const stand = world.standIn;

          if (stand === undefined) {
            return;
          }

          const ten = Array.from({ length: 10 }, (_, index) => `k${index}:${seed.tags.word}`);
          const cast: ReadonlyArray<{
            readonly id: string;
            readonly tags: ReadonlyArray<string | number>;
          }> = [
            { id: "10 distinct tags", tags: ten },
            ...refusedTags(seed.tags).map(({ id, tag }) => ({ id, tags: [tag] })),
            { id: "a number", tags: [seed.distinct] },
          ];

          for (const { id, tags: given } of cast) {
            const [calls, accepted] = [yield* stand.upgradeCalls, yield* stand.accepted];
            const exit = yield* Effect.exit(stand.openUnchecked({ tags: [...given] }));

            yield* world.settle;

            expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), `${id}: upgrade dies`).toBe(
              true,
            );
            expect(yield* stand.upgradeCalls, `${id}: before the platform is called`).toBe(calls);
            expect(yield* stand.accepted, `${id}: and no socket is accepted`).toBe(accepted);
          }
        }),
      ),
    upTo(100),
  );

  // U7. Plant: put the tag in an attribute: the leak check is red; write the caller's trace into the frame, not the push span's: the trace check
  // is red; count a skipped socket as sent: the counts check is red.
  tester.prop(
    "U7 property: one transport.push span for each push, a child of the caller's span, counting what the push found, sent, skipped and dropped, failed for a refused value, holding no tag, id or text of the value; the pushed frame's trace is that span",
    { seeds: draws(Arbitrary.all({ word, on: between(1, 3), value: values })) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const stand = world.standIn;

          if (stand === undefined) {
            return;
          }

          const target = paneTag(seed.word);
          const throwing = yield* connected(world, { tags: [target] });
          const throwingId = yield* idOf(world, throwing);

          yield* stand.holdCloseEvents(true);

          const closedByApp = yield* connected(world, { tags: [target] });

          yield* tell(closedByApp, Command.cases.close.make({ code: 1000 }));
          yield* endedWith(world, closedByApp);

          const unmarked = yield* connected(world, { tags: [target] });

          yield* stand.fault("closing mark");
          yield* tell(unmarked, Command.cases.close.make({ code: 1000 }));
          yield* endedWith(world, unmarked);
          yield* stand.fault("none");

          yield* world.accept([`t:${target}`]);

          const on: Array<Session> = [];

          for (let index = 0; index < seed.on; index++) {
            on.push(yield* connected(world, { tags: [target] }));
          }

          const firstId = yield* idOf(world, on[0] ?? throwing);

          yield* leftOver(world, [...on, throwing]);
          yield* stand.failSend(throwingId);

          const pushed = yield* Effect.withSpan(
            Effect.zip(Effect.orDie(Effect.currentSpan), world.push(toTag(target), seed.value)),
            "test.caller",
          );
          const caller = pushed[0];

          expect(pushed[1], "the push succeeds").toBe("ok");

          const traced = yield* Effect.flatMap(
            nextFrame(world, (on[0] ?? throwing).client),
            readPushed,
          );
          const [span] = pushSpans(world);

          expect(pushSpans(world).length, "one span for the push").toBe(1);
          expect(
            span === undefined ? undefined : Option.getOrUndefined(span.parent)?.spanId,
            "a child of the caller's span",
          ).toBe(caller.spanId);
          expect(
            countsOf(span),
            "counting the tagged connections, the stranger, the closing two and the throwing one",
          ).toEqual({
            to: "tag",
            found: seed.on + 4,
            sent: seed.on,
            skipped: 3,
            dropped: 1,
          });
          expect(
            Option.map(traced.trace, ({ traceId, spanId }) => ({ traceId, spanId })),
            "the frame carries the push span's trace",
          ).toEqual(Option.some({ traceId: span?.traceId, spanId: span?.spanId }));

          const refused = yield* world.push(toTag(target), {
            n: seed.value.n + 0.5,
            text: seed.value.text,
          });

          expect(refused, "a refused value fails the push").toBe("value");

          const failed = pushSpans(world)
            .slice(1, 2)
            .some(
              ({ status }) => Predicate.isTagged(status, "Ended") && Exit.isFailure(status.exit),
            );

          expect(failed, "its span ends with a failure").toBe(true);

          expect(
            yield* world.push(
              Target.cases.connection.make({ id: ConnectionId.make(firstId) }),
              seed.value,
            ),
            "a push to an id succeeds",
          ).toBe("ok");
          expect(
            countsOf(pushSpans(world)[2]),
            "a push to an id says so, and counts the one it found",
          ).toEqual({
            to: "connection",
            found: 1,
            sent: 1,
            skipped: 0,
            dropped: 0,
          });
          expect(pushSpans(world).length, "one span for each push").toBe(3);

          const secrets = [target, firstId, throwingId, seed.value.text].flatMap(secretForms);
          const texts = [...pushSpans(world).map(spanText), ...stand.lines];

          for (const secret of secrets) {
            expect(
              texts.filter((text) => text.includes(secret)),
              "no attribute, event or log line holds the tag, an id or the value's text",
            ).toEqual([]);
          }

          yield* stand.holdCloseEvents(false);
          yield* world.settle;
        }),
      ),
    upTo(100),
  );

  // U8. Plant: one prefix for app tags and ids (or none): the app tag equal to B's id reaches B too, red; drop the id check: the socket holding a
  // state with another id gets the frame, red.
  tester.prop(
    "U8 property: a push to a connection's id reaches that connection only; an app tag equal to another connection's id never reaches that other connection; an id that is closed or never existed reaches no one and succeeds; a socket the class accepted itself with the id's platform tag gets nothing",
    { seeds: draws(ids) },
    ({ seeds }) =>
      each(seeds, (world, seed) =>
        Effect.gen(function* () {
          const b = yield* connected(world);
          const bId = ConnectionId.make(yield* idOf(world, b));
          const a = yield* connected(world, { tags: [Tag.make(bId)] });
          const closed = yield* connected(world);
          const closedId = ConnectionId.make(yield* idOf(world, closed));

          // The law waits for the server's side of the close, as every law on workerd does: a real client's own end stays open until the
          // server answers its Close frame, which the gateway never does. The settle in `leftOver` below lets the close event end.
          yield* Effect.orDie(closed.client.close(1000));
          yield* closedRan(world, closed, closedId);

          const bare = yield* world.accept([`c:${bId}`]);
          const forged =
            world.standIn === undefined ? undefined : yield* world.accept([`c:${bId}`]);

          if (world.standIn !== undefined && forged !== undefined) {
            yield* world.standIn.tamper(forged, {
              id: madeUpId(seed.third),
              traceFrames: true,
              closing: false,
              frames: 0,
            });
          }

          const watched = [a, b, bare, ...(forged === undefined ? [] : [forged])];

          yield* leftOver(world, watched);

          const toB = { n: 1, text: seed.value.text };
          const toTagged = { n: 2, text: seed.value.text };

          expect(
            yield* world.push(Target.cases.connection.make({ id: bId }), toB),
            "a push to B's id succeeds",
          ).toBe("ok");
          expect(yield* nextPushed(world, b), "and reaches B").toEqual(toB);

          expect(
            yield* world.push(toTag(Tag.make(bId)), toTagged),
            "a push to the tag equal to B's id succeeds",
          ).toBe("ok");
          expect(
            yield* nextPushed(world, a),
            "and reaches the connection carrying that tag",
          ).toEqual(toTagged);

          for (const [id, gone] of [
            ["closed", closedId],
            ["never existed", madeUpId(seed.fresh)],
          ] as const) {
            expect(
              yield* world.push(Target.cases.connection.make({ id: gone }), seed.value),
              `an id that ${id}: ok`,
            ).toBe("ok");
          }

          const left = yield* leftOver(world, watched);

          expect(left[0], "the connection carrying the tag gets nothing pushed to B's id").toEqual(
            [],
          );
          expect(left[1], "B gets nothing pushed to the tag equal to its id").toEqual([]);
          expect(
            left[2],
            "a socket the class accepted with B's platform id tag gets nothing",
          ).toEqual([]);
          expect(left[3] ?? [], "nor one holding a state with another id").toEqual([]);
        }),
      ),
    upTo(100),
  );
};
