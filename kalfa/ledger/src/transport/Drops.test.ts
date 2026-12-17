// F5 and F7, a connection that drops and calls that stop (ticket 2090): every call the drop meets fails plain `Unreachable` and none hangs, and a call the
// command stops is stopped in the app too. They run in Node on every pull request, on the live clock, since a hang is what they look for.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import { Arbitrary, Context, Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { Socket } from "effect/socket";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { upTo } from "../laws/common.test-support.ts";
import { answerKind, between, NAME_CHARS, textBetween } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import {
  answerValue,
  CLOSE_CODES,
  commandOver,
  DROP_POINTS,
  entriesOf,
  answerTexture,
  halves,
  nextCall,
  rawEnd,
  servedOn,
  counting,
  reaches,
  settles,
} from "./Wire.test-support.ts";

/** The runs of the drawn laws here. */
/** How long a law waits for a call that must end: one that hangs runs past it and fails the law. */
const NO_HANG = "2 seconds";

/** A call's exit within `NO_HANG`, or `hung`. */
const within = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.exit(Effect.timeoutOption(effect, NO_HANG)), (exit) =>
    Exit.isSuccess(exit) && exit.value._tag === "None"
      ? "hung"
      : answerKind(Exit.map(exit, () => undefined)),
  );

/** What a read gave before it ended, and how it ended, within `NO_HANG`. */
const readWithin = (stream: Stream.Stream<unknown, unknown>) =>
  Effect.gen(function* () {
    let seen = 0;
    const kind = yield* within(Stream.runForEach(stream, () => Effect.sync(() => (seen += 1))));

    return { seen, kind };
  });

const appendOne = (ledger: RemoteLedger["Service"], n: number) =>
  ledger.append("ci/requests", EntryId.make(`x-${n}`), { type: "T", body: {} });

// F5. Plant: map a clean close (1000) to the read's normal end (a read cut short looks whole); leave the calls waiting when the connection ends.
it.live.prop(
  "F5 wherever the connection drops, with a clean close, an app's code or an error, the call in flight fails plain Unreachable, a read after the lines it got, every later call fails Unreachable at once, and no call hangs; a layer built over a socket its own end closed fails Unreachable",
  { texture: answerTexture, lines: between(0, 5) },
  ({ texture, lines }) =>
    Effect.gen(function* () {
      for (const code of CLOSE_CODES) {
        for (const point of DROP_POINTS) {
          const label = `${point}, closed with ${code}`;

          yield* Effect.scoped(
            Effect.gen(function* () {
              const [client, gateway] = yield* MemorySocket.pair;
              const app = yield* rawEnd(gateway);
              const ledger = yield* commandOver(client, "app");

              switch (point) {
                case "before the call is written": {
                  yield* app.close(code);
                  expect(yield* within(appendOne(ledger, 0)), label).toBe("Unreachable");
                  break;
                }
                case "after the call, before any answer": {
                  const appending = yield* Effect.forkChild(within(appendOne(ledger, 0)));

                  yield* nextCall(app);
                  yield* app.close(code);
                  expect(yield* Fiber.join(appending), label).toBe("Unreachable");
                  break;
                }
                case "after some lines": {
                  const reading = yield* Effect.forkChild(
                    readWithin(ledger.read("ci/requests", Revision.make(0))),
                  );
                  const { call } = yield* nextCall(app);

                  for (const entry of entriesOf(texture, lines)) {
                    yield* app.send(answerValue({ _tag: "Line", ref: call.ref, entry }));
                  }

                  yield* app.close(code);
                  expect(yield* Fiber.join(reading), label).toEqual({
                    seen: lines,
                    kind: "Unreachable",
                  });
                  break;
                }
                case "during a wait": {
                  const waiting = yield* Effect.forkChild(
                    within(ledger.wait("ci/requests", Revision.make(0))),
                  );

                  yield* nextCall(app);
                  yield* app.close(code);
                  expect(yield* Fiber.join(waiting), label).toBe("Unreachable");
                  break;
                }
              }

              for (const n of upTo(3)) {
                expect(yield* within(appendOne(ledger, n)), `${label}: a later call`).toBe(
                  "Unreachable",
                );
                expect(yield* readWithin(ledger.streams("")), `${label}: a later list`).toEqual({
                  seen: 0,
                  kind: "Unreachable",
                });
              }
            }),
          );
        }
      }

      // A socket its own end closed before the layer is built.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const [client] = yield* MemorySocket.pair;
          const writer = yield* client.writer;

          yield* writer.write(new Socket.CloseEvent(1000));
          expect(
            yield* within(Effect.scoped(commandOver(client, "app"))),
            "a layer over a closed socket",
          ).toBe("Unreachable");
        }),
      );

      // A socket the far end closed before the layer is built: the build or the first call fails Unreachable, and none hangs.
      for (const code of CLOSE_CODES) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [client, gateway] = yield* MemorySocket.pair;
            const app = yield* rawEnd(gateway);

            yield* app.close(code);

            const built = yield* Effect.exit(
              Effect.timeoutOption(commandOver(client, "app"), NO_HANG),
            );

            if (Exit.isSuccess(built)) {
              expect(built.value._tag, `closed with ${code}: the build ended`).toBe("Some");

              if (built.value._tag === "Some") {
                expect(
                  yield* within(appendOne(built.value.value, 0)),
                  `closed with ${code}: the first call`,
                ).toBe("Unreachable");
              }
            } else {
              expect(answerKind(built), `closed with ${code}: the build`).toBe("Unreachable");
            }
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

/** What F7 draws: how many entries the read stream holds, and a word for names. */
const stopTexture = Arbitrary.all({ entries: between(1, 5), word: textBetween(NAME_CHARS, 1, 10) });

// F7. Plant: drop the release that sends Interrupt (the app keeps a wait fiber running).
it.live.prop(
  "F7 interrupting a far wait, or stopping a read after one line, stops the call in the app, whose running calls go back to 0; and closing the connection, by the command's scope or by a close code, stops every call still running in the app",
  { texture: stopTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const watched = counting(Context.get(yield* Layer.build(MemoryLedger.layer()), RemoteLedger));
      const logs = { app: watched.ledger, spans: watched.ledger };
      const stream = `r/${texture.word}`;

      for (const n of upTo(texture.entries)) {
        yield* watched.ledger.append(stream, EntryId.make(`e-${n}`), { type: "T", body: { n } });
      }

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { ledger } = yield* halves(logs);
          const waiting = yield* Effect.forkChild(
            ledger.wait(stream, Revision.make(texture.entries)),
          );

          expect(yield* reaches(watched.running, 1), "the wait runs in the app").toBe(1);
          yield* Fiber.interrupt(waiting);
          expect(yield* settles(watched.running), "an interrupted wait is stopped in the app").toBe(
            0,
          );

          const first = yield* Stream.runCollect(
            ledger.read(stream, Revision.make(0)).pipe(Stream.take(1)),
          );

          expect(first.length, "the read gave its first line").toBe(1);
          expect(
            yield* settles(watched.running),
            "a read stopped after one line is stopped in the app",
          ).toBe(0);
        }),
      );

      // Closing the connection: by the command's own scope, and by each close code the command's end may send.
      for (const close of ["the command's scope", 1000, 4000] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [client, gateway] = yield* MemorySocket.pair;

            yield* servedOn(gateway, logs);

            const inner = yield* Scope.make();
            const ledger = yield* commandOver(client, "app").pipe(Scope.provide(inner));

            yield* Effect.forkChild(ledger.wait(stream, Revision.make(texture.entries)));
            yield* Effect.forkChild(Stream.runDrain(ledger.read(stream, Revision.make(0))));
            expect(
              yield* reaches(watched.running, 2),
              `${close}: a wait and a read run in the app`,
            ).toBe(2);

            if (close === "the command's scope") {
              yield* Scope.close(inner, Exit.void);
            } else {
              yield* Effect.flatMap(client.writer, (writer) =>
                writer.write(new Socket.CloseEvent(close)),
              );
            }

            expect(
              yield* settles(watched.running),
              `${close}: every call is stopped in the app`,
            ).toBe(0);
          }),
        );
      }
    }).pipe(Effect.scoped),
  draw({ fast: 3, full: 50 }, 120_000),
);
