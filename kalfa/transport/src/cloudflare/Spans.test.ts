// S6 (the plan's S1, renumbered because the core's Spans.test.ts holds it): the spans of `serve`, read from the tracer the stand-in's world holds in memory. Each `open`, `frame`, `closed` and refusal makes exactly one span named
// `transport.serve`, ended when its handler returns, with the attributes the plan names and no more; `send` makes none; a send the platform drops
// leaves an event on the current span, and a close event that comes after the gateway closed leaves another.
import { expect, it } from "@effect/vitest";
import { Effect, Match, Predicate, Queue } from "effect";
import type { Tracer } from "effect";

import { SEED } from "../Transport.test-support.ts";
import { REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import { Command } from "./gateway-wire.test-support.ts";
import {
  ask,
  calls,
  connected,
  echo,
  sleepPlaces,
  sleeps,
  tell,
} from "./GatewayLaws.test-support.ts";
import { memoryWorld } from "./GatewayWorld.test-support.ts";

/** The names of the events a span holds. */
const spanEvents = (span: Tracer.Span): ReadonlyArray<string> =>
  Predicate.hasProperty(span, "events") && Array.isArray(span.events)
    ? span.events.flatMap((each) =>
        Array.isArray(each) && Predicate.isString(each[0]) ? [each[0]] : [],
      )
    : [];

const spanAttributes = (span: Tracer.Span) => Object.fromEntries(span.attributes);

// S6. Plant: name the span `transport.frame`: the names check is red; add the frame's length as an attribute: the attributes check is red; make a span
// for each `send`: the names check is red; drop the `transport.close.after` event: the close-after count is red; drop the `transport.send.dropped` event:
// the dropped count is red.
it.live.prop(
  "S6 property: each open, frame, closed and refusal makes exactly one span named transport.serve, ended when its handler returns, with exactly its event and connection and the frames on closed; send makes none; a dropped send and a close event after a gateway close each leave an event",
  { seed: sleeps },
  ({ seed }) =>
    Effect.gen(function* () {
      const world = yield* memoryWorld(REAL_SCRIPT);
      const stand = world.standIn;

      if (stand === undefined) {
        return;
      }

      yield* world.watch(
        Effect.gen(function* () {
          const byApp = yield* connected(world);
          const byClient = yield* connected(world);
          const stranger = yield* world.stranger;
          const failing = yield* connected(world);
          const broken = yield* connected(world);

          // The object sleeps before the frames of the drawn places, as it does between frames: the spans of a connection are the same across a sleep.
          const at = sleepPlaces(world, seed.frames, seed.sleepsAt);

          for (let index = 0; index < seed.frames; index++) {
            if (at.has(index)) {
              yield* world.sleep;
            }

            yield* echo(world, byApp, `a-${index}`);
            yield* echo(world, byClient, `b-${index}`);
          }

          // Reconnects: the drawn number of connections, one after another, each ended by its client.
          for (let index = 0; index < seed.connections; index++) {
            const again = yield* connected(world);

            yield* echo(world, again, `again-${index}`);
            yield* Effect.orDie(again.client.close(1000));
          }

          yield* ask(world, byApp, Command.cases.close.make({ code: 4000, reason: "done" }));
          yield* Effect.orDie(byClient.client.close(1000));
          yield* tell(failing, Command.cases.fail.make({ secret: "a failure" }));
          yield* stand.drop(broken);
          yield* Effect.orDie(stranger.client.send("hello"));
          yield* world.settle;
        }),
      );

      const reports = yield* Queue.clear(stand.reports);
      const spans = stand.spans;
      const serving = spans.filter(({ name }) => name === "transport.serve");

      expect(
        [...new Set(spans.map(({ name }) => name))].sort(),
        "the spans are transport.serve, the upgrade's own and the test's own: send makes none",
      ).toEqual(["test.slot", "transport.serve", "transport.upgrade"].sort());

      for (const span of serving) {
        expect(span.status._tag, "each span ended when its handler returned").toBe("Ended");

        const attributes = spanAttributes(span);
        const event = attributes["kalfa.transport.event"];

        expect(
          Object.keys(attributes).sort(),
          `a ${String(event)} span has its event and connection, and on closed the frames, the code and who started the close`,
        ).toEqual(
          Match.value(event).pipe(
            Match.when("refused", () => ["kalfa.transport.event"]),
            Match.when("closed", () => [
              "kalfa.transport.close.code",
              "kalfa.transport.close.origin",
              "kalfa.transport.connection",
              "kalfa.transport.event",
              "kalfa.transport.frames",
            ]),
            Match.orElse(() => ["kalfa.transport.connection", "kalfa.transport.event"]),
          ),
        );
      }

      const counted = (event: string) =>
        serving.filter((span) => spanAttributes(span)["kalfa.transport.event"] === event).length;

      expect(counted("open"), "one open span for each open call").toBe(
        calls(reports, "open").length,
      );
      expect(counted("frame"), "one frame span for each frame call").toBe(
        calls(reports, "frame").length,
      );
      expect(counted("closed"), "one closed span for each closed call").toBe(
        calls(reports, "closed").length,
      );
      // The stranger's message, and the close event the platform gives for the close the gateway sent it.
      expect(
        counted("refused"),
        "one refused span for each event of a socket the gateway did not accept",
      ).toBe(2);

      for (const closed of calls(reports, "closed")) {
        const span = serving.find(
          (each) =>
            spanAttributes(each)["kalfa.transport.event"] === "closed" &&
            spanAttributes(each)["kalfa.transport.connection"] === closed.id,
        );

        expect(
          spanAttributes(span ?? serving[0]!)["kalfa.transport.frames"],
          "the closed span counts the frames of its connection",
        ).toBe(calls(reports, "frame", closed.id).length);
      }

      // The closed span says how the connection ended and who started it: the app, the client, a handler that failed, and the platform's error event.
      const [appOpened, clientOpened, failingOpened, brokenOpened] = calls(reports, "open").map(
        ({ id }) => id,
      );

      for (const [id, code, origin] of [
        [appOpened, 4000, "app"],
        [clientOpened, 1000, "client"],
        [failingOpened, 1011, "failure"],
        [brokenOpened, 1006, "error"],
      ] as const) {
        const span = serving.find(
          (each) =>
            spanAttributes(each)["kalfa.transport.event"] === "closed" &&
            spanAttributes(each)["kalfa.transport.connection"] === id,
        );

        expect(
          [
            spanAttributes(span ?? serving[0]!)["kalfa.transport.close.code"],
            spanAttributes(span ?? serving[0]!)["kalfa.transport.close.origin"],
          ],
          `the closed span of the connection ended by ${origin} holds its code and origin`,
        ).toEqual([code, origin]);
      }

      // The connection the app closed: its frame handler and its `closed` handler each sent once more, and the platform threw both times.
      const appId = calls(reports, "open")[0]?.id;

      const dropped = spans
        .filter((span) => spanAttributes(span)["kalfa.transport.connection"] === appId)
        .flatMap(spanEvents)
        .filter((name) => name === "transport.send.dropped");

      expect(
        dropped.length,
        "a send the platform drops leaves one event, on the span of the handler that sent it",
      ).toBe(2);
      expect(
        spans.flatMap(spanEvents).filter((name) => name === "transport.close.after").length,
        "the close event that comes after a gateway close leaves one event, for the app's close and for the failure's",
      ).toBe(2);
    }),
  { arbitrary: { seed: SEED, runs: 200 } },
);
