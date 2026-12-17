// The fixture app the laws of `serve` run against, on both worlds (slice 2 of ticket 2067): three handlers on `serve` that do what a client
// tells them and report what they saw. It is its own file because the real Worker bundles it (`gateway-worker.test-support.ts`), and a
// Worker bundle holds no test tool. It imports packages, the product, and the wire words only.
//
// What the app does with a frame is in the frame's text: a command (`gateway-wire.test-support.ts`) is carried out, and any other text is
// only reported. What `open` and `closed` do is the script the world gives it, since neither is told anything by a client.
import { Cause, Effect, Exit, Latch, Layer, Option, Redacted, References, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Format } from "../index.ts";
import {
  Called,
  Command,
  CommandText,
  Note,
  NoteJson,
  NoteSeen,
  ReportText,
  Returned,
  SlotFailed,
} from "./gateway-wire.test-support.ts";
import type { ClosedMode, OpenScript, Report, Script } from "./gateway-wire.test-support.ts";
import { CloseCode, CloseReason, Gateway, serve } from "./index.ts";
import type { Connection, NoteError, Hibernation } from "./index.ts";

/** What a failing handler fails with: the app's own error, holding the text the command gave. */
class FixtureError extends Schema.TaggedError<FixtureError, { readonly brand: unique symbol }>()(
  "FixtureError",
  {
    secret: Schema.String,
  },
) {}

type Json = typeof Schema.Json.Type;

type Seen = typeof Called.Type;

type Held = typeof Note.Type;

/** What the fixture does after a closed note read: the note in its JSON form, and how a read ended. */
const encodeNote = Schema.encodeSync(NoteJson);

const decodeNote = Schema.decodeUnknownEffect(NoteJson);

const decodeCommand = Schema.decodeUnknownOption(CommandText);

const encodeReport = Schema.encodeSync(ReportText);

/** Where a law that runs in this process hears of a `NoteError` a handler was given. */
export interface NoteTap {
  readonly noted: (error: NoteError) => void;
}

/** Where a report goes: the world decides, because a slot cannot keep it in memory across a sleep. */
type Sink = (report: typeof Report.Type) => Effect.Effect<void>;

/** The fixture's own `open` and `closed`, for a world that has no say: real workerd runs this one. */
export const REAL_SCRIPT: typeof Script.Type = {
  open: {
    frames: 2,
    save: encodeNote({ text: "kept in open", n: 7, big: 9007199254740993n, items: ["a", "b"] }),
    ending: "ok",
  },
  closed: "ok",
};

/** The note `saveFunction` makes: a note whose `wild` is a function, which no JSON codec can write. */
const withFunction = (secret: string): Held => ({
  text: "t",
  n: 0,
  big: 0n,
  items: [],
  wild: () => secret,
});

/**
 * The fixture app on `serve`, as a Layer of the gateway. `report` is where it says what each handler saw, and `script` is what `open` and `closed`
 * do. A slot that ends with a failure or a defect is reported as `SlotFailed`, and still ends with it: the fixture only watches.
 */
export const fixtureGateway = (
  report: Sink,
  script: typeof Script.Type,
  tap?: NoteTap,
): Layer.Layer<Gateway, never, Hibernation | Format> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const wake = yield* SecureRandom.SecureRandom.use((random) => random.uuidV4());
      const latch = yield* Latch.make(false);
      // How many frame calls of each connection are running now: one connection's calls are one at a time, and another's are no business of it.
      const active = new Map<string, number>();
      let seq = 0;

      const seen = (
        event: Seen["event"],
        connection: Connection<Held>,
        detail: {
          readonly text?: string;
          readonly close?: Seen["close"];
          readonly outcome?: Json | null;
        },
      ) =>
        Effect.gen(function* () {
          const note = yield* connection.note.pipe(
            Effect.tapError((error) => Effect.sync(() => tap?.noted(error))),
            Effect.match({
              onSuccess: Option.match({
                onNone: () => NoteSeen.cases.none.make({}),
                onSome: (value) => NoteSeen.cases.some.make({ note: encodeNote(value) }),
              }),
              onFailure: (error) =>
                NoteSeen.cases.failed.make({
                  reason: error.reason,
                  hidden: Redacted.isRedacted(error.cause),
                }),
            }),
          );

          const span = yield* Effect.option(Effect.currentSpan);

          return Called.make({
            event,
            wake,
            id: connection.id,
            seq: (seq += 1),
            active: active.get(connection.id) ?? 0,
            note,
            tracer: yield* References.TracerEnabled,
            span: Option.match(span, {
              onNone: () => null,
              onSome: (current) => ({
                name: current.name,
                traceId: current.traceId,
                spanId: current.spanId,
                parentId: Option.match(current.parent, {
                  onNone: () => null,
                  onSome: (parent) => parent.spanId,
                }),
                attributes: Object.fromEntries(
                  [...current.attributes].map(([key, value]) => [key, String(value)]),
                ),
              }),
            }),
            text: detail.text ?? "",
            close: detail.close ?? null,
            outcome: detail.outcome ?? null,
          });
        });

      const say = (connection: Connection<Held>, called: Seen) =>
        connection.send(encodeReport(called));

      /** Carries out one command. Its outcome is what the reply says it did. */
      const carry = (
        connection: Connection<Held>,
        command: typeof Command.Type,
      ): Effect.Effect<Json, unknown> => {
        const kept = (note: Held) =>
          Effect.match(connection.save(note), {
            onSuccess: (): Json => ({ saved: true }),
            onFailure: (error): Json => {
              tap?.noted(error);

              return { refused: error.reason, hidden: Redacted.isRedacted(error.cause) };
            },
          });

        return Command.match(command, {
          save: ({ note }) => Effect.flatMap(Effect.orDie(decodeNote(note)), kept),
          saveBig: ({ size }) => kept({ text: "x".repeat(size), n: 0, big: 0n, items: [] }),
          saveFunction: ({ secret }) => kept(withFunction(secret)),
          saveTagged: ({ tag }) => kept({ text: "t", n: 0, big: 0n, items: [], tag }),
          saveLargest: () =>
            Effect.gen(function* () {
              // A search by halves for the largest text the attachment takes now, in one call so the frame count does not move under it.
              let low = 0;
              let high = 20_000;

              while (low < high) {
                const middle = Math.ceil((low + high) / 2);

                const fits = yield* connection
                  .save({ text: "x".repeat(middle), n: 0, big: 0n, items: [] })
                  .pipe(
                    Effect.as(true),
                    Effect.orElseSucceed(() => false),
                  );

                if (fits) {
                  low = middle;
                } else {
                  high = middle - 1;
                }
              }

              yield* Effect.orDie(
                connection.save({ text: "x".repeat(low), n: 0, big: 0n, items: [] }),
              );

              return { largest: low };
            }),
          hold: () => Effect.as(latch.await, { held: true }),
          holdClose: () => Effect.as(latch.await, { held: true }),
          release: () => Effect.as(latch.open, { released: true }),
          say: ({ text }) => Effect.as(connection.send(text), { said: true }),
          fail: ({ secret }) => Effect.fail(new FixtureError({ secret })),
          die: ({ secret }) => Effect.die(new Error(secret)),
          close: () => Effect.succeed({ closing: true }),
          closeTwice: () => Effect.succeed({ closing: true }),
          closeThenFail: ({ code, secret }) =>
            Effect.andThen(
              connection.close(CloseCode.make(code)),
              Effect.fail(new FixtureError({ secret })),
            ),
          closeThenDie: ({ code, secret }) =>
            Effect.andThen(connection.close(CloseCode.make(code)), Effect.die(new Error(secret))),
        });
      };

      // After the close, a send reaches no one and fails nothing.
      const closeThenSend = (
        connection: Connection<Held>,
        code: number | undefined,
        reason: string | undefined,
      ) =>
        Effect.andThen(
          connection.close(
            code === undefined ? undefined : CloseCode.make(code),
            reason === undefined ? undefined : CloseReason.make(reason),
          ),
          connection.send("sent after the close"),
        );

      const frame = (connection: Connection<Held>, text: string) =>
        Effect.gen(function* () {
          active.set(connection.id, (active.get(connection.id) ?? 0) + 1);

          const called = yield* seen("frame", connection, { text });

          yield* report(called);

          const command = decodeCommand(text);
          const outcome = Option.isSome(command) ? yield* carry(connection, command.value) : null;

          yield* say(connection, { ...called, outcome });

          if (Option.isSome(command)) {
            yield* Command.match(command.value, {
              holdClose: () => closeThenSend(connection, undefined, undefined),
              close: ({ code, reason }) => closeThenSend(connection, code, reason),
              closeTwice: ({ code }) =>
                Effect.andThen(
                  closeThenSend(connection, code, undefined),
                  connection.close(CloseCode.make(1000)),
                ),
              closeThenFail: () => Effect.void,
              closeThenDie: () => Effect.void,
              save: () => Effect.void,
              saveBig: () => Effect.void,
              saveFunction: () => Effect.void,
              saveTagged: () => Effect.void,
              saveLargest: () => Effect.void,
              hold: () => Effect.void,
              release: () => Effect.void,
              say: () => Effect.void,
              fail: () => Effect.void,
              die: () => Effect.void,
            });
          }
        }).pipe(
          Effect.onExit((exit) =>
            report(Returned.make({ event: "frame", id: connection.id, ok: Exit.isSuccess(exit) })),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              active.set(connection.id, Math.max(0, (active.get(connection.id) ?? 1) - 1));
            }),
          ),
        );

      const opening =
        (given: typeof OpenScript.Type, secret: string) => (connection: Connection<Held>) =>
          Effect.gen(function* () {
            if (given.save !== undefined) {
              yield* Effect.orDie(
                Effect.flatMap(decodeNote(given.save), (note) => connection.save(note)),
              );
            }

            yield* report(yield* seen("open", connection, {}));

            for (let index = 0; index < given.frames; index++) {
              yield* connection.send(`open-${index}`);
            }

            if (given.ending === "fail") {
              return yield* Effect.fail(new FixtureError({ secret }));
            }

            if (given.ending === "die") {
              return yield* Effect.die(new Error(secret));
            }

            if (given.ending !== "ok") {
              const { code, reason } = given.ending.close;

              yield* connection.close(
                code === undefined ? undefined : CloseCode.make(code),
                reason === undefined ? undefined : CloseReason.make(reason),
              );

              if (given.ending.afterClose === "fail") {
                return yield* Effect.fail(new FixtureError({ secret }));
              }

              if (given.ending.afterClose === "die") {
                return yield* Effect.die(new Error(secret));
              }
            }
          });

      const closing =
        (mode: typeof ClosedMode.Type, secret: string) =>
        (
          connection: Connection<Held>,
          event: { readonly code: number; readonly reason?: string | undefined },
        ) =>
          Effect.gen(function* () {
            yield* report(
              yield* seen("closed", connection, {
                close: { code: event.code, reason: event.reason ?? "" },
              }),
            );
            // The connection ended: this reaches no one and fails nothing.
            yield* connection.send("sent in closed");

            if (mode === "fail") {
              return yield* Effect.fail(new FixtureError({ secret }));
            }

            if (mode === "die") {
              return yield* Effect.die(new Error(secret));
            }

            // A `close` from `closed`: the connection is closing already, so it does nothing.
            if (mode === "close") {
              yield* connection.close(CloseCode.make(4001));
            }
          });

      const handlers = serve({
        note: Note,
        ...(script.open === undefined
          ? {}
          : { open: opening(script.open, script.secret ?? "open") }),
        frame,
        closed: closing(script.closed, script.secret ?? "closed"),
      });

      // Every slot is watched: one that ends with a failure or a defect is reported, and ends with it all the same.
      const watched = Layer.effect(
        Gateway,
        Effect.gen(function* () {
          const gateway = yield* Gateway;

          const watch =
            <A extends ReadonlyArray<unknown>>(
              slot: string,
              call: (...args: A) => Effect.Effect<never | void>,
            ) =>
            (...args: A) =>
              call(...args).pipe(
                Effect.onExit((exit) =>
                  Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
                    ? report(SlotFailed.make({ slot }))
                    : Effect.void,
                ),
              );

          return Gateway.of({
            upgrade: (options) =>
              gateway
                .upgrade(options)
                .pipe(
                  Effect.onExit((exit) =>
                    Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
                      ? report(SlotFailed.make({ slot: "upgrade" }))
                      : Effect.void,
                  ),
                ),
            // A push ends with its own typed outcome, which the law that pushed reads; the fixture only passes it on.
            push: gateway.push,
            webSocketMessage: watch("webSocketMessage", gateway.webSocketMessage),
            webSocketClose: watch("webSocketClose", gateway.webSocketClose),
            webSocketError: watch("webSocketError", gateway.webSocketError),
          });
        }),
      );

      return Layer.provide(watched, handlers);
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );
