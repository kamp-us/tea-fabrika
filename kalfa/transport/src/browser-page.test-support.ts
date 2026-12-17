// The page V1 (ticket 2069) loads in headless Chromium, bundled by rolldown: `@kalfa/transport` on `@effect/platform-browser`'s
// `BrowserSocket.layerWebSocket`, the browser's own `WebSocket`. It sets one global, `transportCase`, which connects to the URL it is given,
// sends the values, waits, and reports the answer, the values read back and how the chain stood. It imports no test tool.
import { BrowserSocket } from "@effect/platform-browser";
import { Cause, Duration, Effect, Exit, Option, Predicate, Schema, Stream, Layer } from "effect";
import { Socket } from "effect/socket";

import {
  Answer,
  Challenge,
  PageReport,
  Proof,
  signed,
  Value,
} from "./browser-wire.test-support.ts";
import { Format, Transport } from "./index.ts";

/** How the chain stood: still running, or the tag of its failure and what a stall waited for. */
const standing = (
  exit: Exit.Exit<void, unknown> | undefined,
): (typeof PageReport.Type)["ended"] => {
  if (exit === undefined) {
    return "running";
  }

  if (Exit.isSuccess(exit)) {
    return { tag: "ended" };
  }

  const error = Cause.findErrorOption(exit.cause);

  return Option.match(error, {
    onNone: () => ({ tag: "defect" }),
    onSome: (failed) => ({
      tag: Predicate.isTagged(failed, "Stalled")
        ? "Stalled"
        : Predicate.hasProperty(failed, "_tag")
          ? String(failed._tag)
          : "unknown",
      ...(Predicate.hasProperty(failed, "waiting") ? { waiting: String(failed.waiting) } : {}),
    }),
  });
};

/** One case: connect to `url`, send `values` one each `every` ms, and report after `wait` ms. */
const transportCase = (url: string, values: ReadonlyArray<string>, every: number, wait: number) =>
  Effect.gen(function* () {
    const connected = yield* Transport.connect({
      versions: [1],
      features: [],
      challenge: Challenge,
      hello: { schema: Proof, make: ({ nonce }) => Effect.succeed(signed(nonce)) },
      answer: Answer,
    });

    const read: Array<string> = [];

    const chain = yield* Stream.fromIterable(values).pipe(
      Stream.mapEffect((text) => Effect.as(Effect.sleep(Duration.millis(every)), { text })),
      Transport.encode(Value),
      Transport.socket,
      Transport.decode(Value),
      Stream.runForEach(({ text }) => Effect.sync(() => void read.push(text))),
      Effect.provideService(Socket.Socket, connected.socket),
      Effect.forkChild,
    );

    yield* Effect.sleep(Duration.millis(wait));

    return Schema.encodeSync(PageReport)({
      answer: connected.answer,
      read,
      ended: standing(chain.pollUnsafe()),
    });
  }).pipe(
    Effect.scoped,
    Effect.provide(BrowserSocket.layerWebSocket(url).pipe(Layer.provideMerge(Format.layerJsonRpc))),
  );

Object.assign(globalThis, {
  transportCase: (url: string, values: ReadonlyArray<string>, every: number, wait: number) =>
    Effect.runPromise(transportCase(url, values, every, wait)),
});
