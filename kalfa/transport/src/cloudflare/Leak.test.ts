import { expect, it } from "@effect/vitest";
import * as Hidden from "@kalfa/diagnostics/Hidden";
// X7 to X10 [secrets] (the plan's X1 to X4, renumbered because the core's Leak.test.ts holds those ids): a connection can hold a person's secret in a note, a frame, a close reason or an attachment, so the gateway shows none of it in a
// span, a log line, a `NoteError` or the attachment beyond the note itself. Each law draws made-up secrets and runs flows that put each of them somewhere
// (a saved note, a frame's value and its `_meta`, bytes, the client's close reason, the app's close reason, a handler's own error, a note that fails to
// save and to read, and a socket the gateway did not accept), then reads everything the run handed out, in every form a secret is written in.
import { Arbitrary, Cause, Effect, Exit, Inspectable, Predicate, Redacted, Schema } from "effect";
import type { Scope, Tracer } from "effect";

import {
  between,
  notification,
  reachable,
  secretForms,
  secretFrom,
  SEED,
  spanText,
  word,
} from "../Transport.test-support.ts";
import { Command } from "./gateway-wire.test-support.ts";
import type { Script } from "./gateway-wire.test-support.ts";
import {
  ask,
  connected,
  echo,
  encodeNote,
  endedWith,
  NO_OPEN,
  send,
  tell,
} from "./GatewayLaws.test-support.ts";
import { memoryWorld } from "./GatewayWorld.test-support.ts";
import type { World } from "./GatewayWorld.test-support.ts";
import { NoteError } from "./index.ts";

/** The generator `secretFlows`, class (l): nine made-up secrets, one for each place a flow puts one, and a number to tell them apart. */
const secretFlows = Arbitrary.all({
  words: Arbitrary.array(word, { minLength: 9, maxLength: 9 }),
  n: between(0, 100_000),
});

/** The nine secrets of one draw, each a name for what it is put in. */
const drawSecrets = ({
  words,
  n,
}: {
  readonly words: ReadonlyArray<string>;
  readonly n: number;
}) => {
  const made = (index: number) => secretFrom({ secret: words[index] ?? "", n: n + index });

  return {
    note: made(0),
    frame: made(1),
    meta: made(2),
    client: made(3),
    app: made(4),
    error: made(5),
    big: made(6),
    stale: made(7),
    stranger: made(8),
  };
};

type Secrets = ReturnType<typeof drawSecrets>;

/** What a run handed out: every span, every log line, every `NoteError`, and the attachments the flows left. */
interface Observed {
  readonly spans: ReadonlyArray<{ readonly text: string; readonly own: boolean }>;
  readonly lines: ReadonlyArray<string>;
  readonly noteErrors: ReadonlyArray<NoteError>;
  readonly noted: ReadonlyArray<unknown>;
  readonly framed: unknown;
}

const record = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

/** The handlers of the app that a flow makes fail, each with its own event. */
type Handler = "open" | "frame" | "closed";

/**
 * A span of the failing handler's own event that ended with a failure: the one place the app's own error may show. Every other span of the run,
 * the `closed` span of a connection whose `open` failed included, shows none of it.
 */
const own = (handler: Handler) => (span: Tracer.Span) =>
  span.attributes.get("kalfa.transport.event") === handler &&
  Predicate.isTagged(span.status, "Ended") &&
  Exit.isFailure(span.status.exit);

/** A fresh stand-in whose fixture does what `script` says, with `handler` the one that fails: one connection made and ended, and what it handed out. */
const failingWorld = (
  handler: Handler,
  script: typeof Script.Type,
): Effect.Effect<{ readonly handler: Handler; readonly seen: StandInSeen }, never, Scope.Scope> =>
  Effect.gen(function* () {
    const world = yield* memoryWorld(script);
    const stand = world.standIn;

    if (stand === undefined) {
      return yield* Effect.die(new Error("the leak laws run on the stand-in"));
    }

    yield* world.watch(
      Effect.gen(function* () {
        const session = yield* connected(world);

        // A failing `open` ends the connection with 1011 itself; a failing `closed` runs when the client closes.
        if (script.open === undefined) {
          yield* Effect.orDie(session.client.close(1000));
        } else {
          yield* endedWith(world, session);
        }

        yield* world.settle;
      }),
    );

    return { handler, seen: { spans: stand.spans, lines: stand.lines } };
  });

/** The spans and the log lines a world handed out. */
interface StandInSeen {
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly lines: ReadonlyArray<string>;
}

/** Runs every flow on a fresh stand-in, and gives what it handed out. */
const observe = (secrets: Secrets): Effect.Effect<Observed, never, Scope.Scope> =>
  Effect.gen(function* () {
    const world: World = yield* memoryWorld(NO_OPEN);
    const stand = world.standIn;

    if (stand === undefined) {
      return yield* Effect.die(new Error("the leak laws run on the stand-in"));
    }

    const left: { noted?: unknown; framed?: unknown } = {};

    yield* world.watch(
      Effect.gen(function* () {
        // A secret in a saved note, and read back after a sleep.
        const noted = yield* connected(world);

        yield* ask(
          world,
          noted,
          Command.cases.save.make({
            note: encodeNote({ text: secrets.note, n: 1, big: 1n, items: [secrets.note] }),
          }),
        );
        yield* world.sleep;
        yield* echo(world, noted, "read");
        left.noted = yield* stand.peek(noted);

        // A secret in a frame: its value, its `_meta` (a trace that is valid, and one that is broken), the text of a frame no format reads, and bytes.
        const framed = yield* connected(world);
        const parent = "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01";

        for (const frame of [
          notification("value", secrets.frame),
          notification("value", 1, {}, { traceparent: parent, tracestate: secrets.meta }),
          notification("value", 1, {}, { traceparent: secrets.meta }),
          `~${secrets.frame}`,
        ]) {
          yield* echo(world, framed, frame);
        }

        yield* framed.bytes(new TextEncoder().encode(notification("value", secrets.frame)));
        yield* world.sleep;
        yield* echo(world, framed, "read");
        left.framed = yield* stand.peek(framed);

        // A secret in the reason of a close: the client's, and the app's.
        const byClient = yield* connected(world);

        yield* Effect.orDie(byClient.client.close(4000, secrets.client));
        yield* world.settle;

        const byApp = yield* connected(world);

        yield* ask(world, byApp, Command.cases.close.make({ code: 4001, reason: secrets.app }));
        yield* endedWith(world, byApp);

        // A secret in a handler's own error: one that fails and one that dies.
        for (const kind of ["fail", "die"] as const) {
          const failing = yield* connected(world);

          yield* tell(failing, Command.cases[kind].make({ secret: secrets.error }));
          yield* endedWith(world, failing);
        }

        // A note that fails to save: too big (the secret in it), and one that encodes to a function (the secret in it); and one that fails to read.
        const saving = yield* connected(world);

        yield* ask(
          world,
          saving,
          Command.cases.save.make({
            note: encodeNote({
              text: `${secrets.big}${"x".repeat(20_000)}`,
              n: 1,
              big: 1n,
              items: [],
            }),
          }),
        );
        yield* ask(world, saving, Command.cases.saveFunction.make({ secret: secrets.big }));
        yield* ask(world, saving, Command.cases.saveTagged.make({ tag: secrets.big }));

        const attachment = record(yield* stand.peek(saving));

        yield* stand.tamper(saving, {
          ...attachment,
          note: { text: "t", n: 0, big: "0", items: [], tag: secrets.stale },
        });
        yield* echo(world, saving, "read");

        // A socket the gateway did not accept, with a secret in its attachment.
        const stranger = yield* world.stranger;

        yield* stand.tamper(stranger, { id: secrets.stranger });
        yield* send(stranger, "hello");
        yield* endedWith(world, stranger);
        yield* world.settle;
      }),
    );

    // A secret in the error of a handler of `open` and of `closed`, that fails and that dies: each on a world of its own, whose fixture fails with it.
    const others = [
      yield* failingWorld("open", {
        open: { frames: 0, ending: "fail" },
        closed: "ok",
        secret: secrets.error,
      }),
      yield* failingWorld("open", {
        open: { frames: 0, ending: "die" },
        closed: "ok",
        secret: secrets.error,
      }),
      yield* failingWorld("closed", { closed: "fail", secret: secrets.error }),
      yield* failingWorld("closed", { closed: "die", secret: secrets.error }),
    ];

    // The flows of the first world fail in `frame`; each other world fails in the handler it is named for.
    const worlds: ReadonlyArray<{ readonly handler: Handler; readonly seen: StandInSeen }> = [
      { handler: "frame", seen: stand },
      ...others,
    ];

    return {
      spans: worlds.flatMap(({ handler, seen }) =>
        seen.spans.map((span) => ({ text: spanText(span), own: own(handler)(span) })),
      ),
      lines: worlds.flatMap(({ seen }) => seen.lines),
      noteErrors: stand.noteErrors,
      noted: [left.noted],
      framed: left.framed,
    };
  });

const shows = (text: string, secret: string) =>
  secretForms(secret).some((form) => text.includes(form));

const everySecret = (secrets: Secrets): ReadonlyArray<readonly [string, string]> =>
  Object.entries(secrets);

// X7. Plant: annotate the span with the frame: the frame secrets show, red; add an event naming the close reason: the close secrets show, red; put the
// held attachment's text in the refusal's failure: the stranger's secret shows, red; fail the `closed` span of a connection that a failed handler ended
// with that handler's cause: the error secret shows on a span that is not its own handler's, red.
it.live.prop(
  "X7 property: [secrets] no span name, attribute, event or failure text holds a secret in any form, but the app's own error on its own handler's span",
  { drawn: secretFlows },
  ({ drawn }) =>
    Effect.gen(function* () {
      const secrets = drawSecrets(drawn);
      const seen = yield* observe(secrets);

      expect(seen.spans.length > 0, "the run made spans").toBe(true);

      for (const span of seen.spans) {
        for (const [name, secret] of everySecret(secrets)) {
          if (span.own && name === "error") {
            continue;
          }

          expect(
            shows(span.text, secret),
            `the ${name} secret is in no span, but the app's own error on its own handler's span`,
          ).toBe(false);
        }
      }

      expect(
        seen.spans.some((span) => span.own && shows(span.text, secrets.error)),
        "the app's own error is on its own handler's span, so the law is no empty promise",
      ).toBe(true);
    }),
  { arbitrary: { seed: SEED, runs: 150 } },
);

// X8. Plant: `Effect.logDebug` the refused attachment: the stranger's secret shows in a line, red.
it.live.prop(
  "X8 property: [secrets] no line of a logger at any level holds a secret in any form",
  { drawn: secretFlows },
  ({ drawn }) =>
    Effect.gen(function* () {
      const secrets = drawSecrets(drawn);
      const seen = yield* observe(secrets);

      for (const line of seen.lines) {
        for (const [name, secret] of everySecret(secrets)) {
          expect(shows(line, secret), `the ${name} secret is in no log line`).toBe(false);
        }
      }
    }),
  { arbitrary: { seed: SEED, runs: 150 } },
);

// X9. Plant: write `cause` as `Schema.Defect()`: the JSON text holds the decode error's message, which quotes the stale note, red; keep kalfa's error
// unwrapped as `cause`: `String` shows it, red; put the note's text in a `message` field: red; put the raw thrown error in the cause: the
// "kalfa's own error" check is red.
it.live.prop(
  "X9 property: [secrets] a NoteError holds no secret in any form, writes its cause as the placeholder, and holds kalfa's own AttachmentError as a hidden cause",
  { drawn: secretFlows },
  ({ drawn }) =>
    Effect.gen(function* () {
      const secrets = drawSecrets(drawn);
      const seen = yield* observe(secrets);

      expect(
        [...new Set(seen.noteErrors.map(({ reason }) => reason))].sort(),
        "a failed save too big, a failed save that cannot be cloned and a failed read each made one",
      ).toEqual(["decode", "encode", "write"]);

      const written = Schema.encodeUnknownExit(Schema.toCodecJson(NoteError));

      for (const error of seen.noteErrors) {
        const coded = written(error);

        expect(coded._tag, `${error.reason}: it is written as JSON`).toBe("Success");

        const shown = [
          Cause.pretty(Cause.fail(error)),
          ...Cause.prettyErrors(Cause.fail(error)).map(
            (each) => `${each.message}\n${each.stack ?? ""}`,
          ),
          String(error),
          JSON.stringify(error),
          Inspectable.toStringUnknown(error),
          ...reachable(error),
          Exit.isSuccess(coded) ? JSON.stringify(coded.value) : "",
        ];

        for (const text of shown) {
          for (const [name, secret] of everySecret(secrets)) {
            expect(
              shows(text, secret),
              `${error.reason}: the ${name} secret is in no rendering of the error`,
            ).toBe(false);
          }
        }

        expect(
          Exit.isSuccess(coded) ? record(coded.value).cause : undefined,
          `${error.reason}: its cause is written as the placeholder`,
        ).toBe(Hidden.placeholder);
        expect(Redacted.isRedacted(error.cause), `${error.reason}: its cause is hidden`).toBe(true);
        expect(
          Redacted.isRedacted(error.cause) &&
            Predicate.isTagged(Redacted.value(error.cause), "AttachmentError"),
          `${error.reason}: and is kalfa's own AttachmentError`,
        ).toBe(true);
      }

      // The hidden cause is where a secret would show: the schema's message quotes the refused tag, so the law is no empty promise.
      const quoted = (reason: NoteError["reason"], secret: string) =>
        seen.noteErrors.some(
          (error) =>
            error.reason === reason &&
            Redacted.isRedacted(error.cause) &&
            shows(Cause.pretty(Cause.fail(Redacted.value(error.cause))), secret),
        );

      expect(
        quoted("decode", secrets.stale),
        "the cause a reader asks for on purpose holds the stale note's tag",
      ).toBe(true);
      expect(
        quoted("encode", secrets.big),
        "and the refused tag of a note that cannot be written",
      ).toBe(true);
    }),
  { arbitrary: { seed: SEED, runs: 150 } },
);

// X10. Plant: keep the last frame in the attachment for a replay: the frame secret shows in it, red; add a `trace` key: the keys check is red.
it.live.prop(
  "X10 property: [secrets] the attachment holds exactly the id, traceFrames, closing, frames and, after a save, the note, and no frame text or trace text in any form",
  { drawn: secretFlows },
  ({ drawn }) =>
    Effect.gen(function* () {
      const secrets = drawSecrets(drawn);
      const seen = yield* observe(secrets);

      const framed = record(seen.framed);
      const noted = record(seen.noted[0]);

      expect(Object.keys(framed).sort(), "the attachment of a connection with no save").toEqual([
        "closing",
        "frames",
        "id",
        "traceFrames",
      ]);
      expect(Object.keys(noted).sort(), "the attachment of a connection after a save").toEqual([
        "closing",
        "frames",
        "id",
        "note",
        "traceFrames",
      ]);

      const text = JSON.stringify(framed);

      for (const name of ["frame", "meta", "client", "app", "error"] as const) {
        expect(shows(text, secrets[name]), `the ${name} secret is not in the attachment`).toBe(
          false,
        );
      }
    }),
  { arbitrary: { seed: SEED, runs: 150 } },
);
