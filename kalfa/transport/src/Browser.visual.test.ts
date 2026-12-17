// V1 (ticket 2069): a real browser's `WebSocket` speaks Transport's protocol, pings included (decision 0040). Headless Chromium loads a page
// rolldown bundles from `@kalfa/transport` and `@effect/platform-browser` (`browser-page.test-support.ts`). The page connects to a Node
// WebSocket server from `NodeSocketServer.layerWebSocket` on 127.0.0.1, whose each connection is bridged to a stand-in gateway object holding
// a hello-and-echo app on `serve` that names a ping of 200 ms. It starts Chromium and binds a port, so it runs only in the `visual` leg of
// the scheduled run, never on a laptop step; every other class is reached in memory by N1 to N7, so it holds two fixed cases.
import { fileURLToPath } from "node:url";

import { NodeSocketServer } from "@effect/platform-node";
import { assert, expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Predicate, Schema } from "effect";
import { Socket, SocketServer } from "effect/socket";
import { chromium } from "playwright";
import { rolldown } from "rolldown";

import { Answer, Challenge, PageReport, Proof, signed } from "./browser-wire.test-support.ts";
import { serve } from "./cloudflare/index.ts";
import * as MemoryGateway from "./cloudflare/MemoryGateway.ts";
import { Format, Transport } from "./index.ts";
import type { Frame } from "./index.ts";

const HOST = "127.0.0.1";

/** The ping the gateway names: short, so five intervals pass in a second. */
const PING = Duration.millis(200);

/** format: the ping and the pong, as JSON-RPC writes them. */
const PING_TEXT = '{"jsonrpc":"2.0","method":"ping","params":{"value":null}}';
const PONG_TEXT = '{"jsonrpc":"2.0","method":"pong","params":{"value":null}}';

const NONCE = "v1-nonce";

/** What the hello app keeps with a connection: whether it has answered the hello. */
const Note = Schema.Struct({ answered: Schema.Boolean });

/** The hello-and-echo app: `open` sends the challenge, the first frame is answered as the hello, and each later frame is echoed. */
const echoApp = (frames: Array<Frame>) =>
  serve({
    note: Note,
    open: (connection) =>
      Effect.gen(function* () {
        yield* connection.save({ answered: false });
        yield* connection.send(yield* Transport.challenge(Challenge)({ nonce: NONCE }));
      }),
    frame: (connection, frame) =>
      Effect.gen(function* () {
        frames.push(frame);

        if (Option.exists(yield* connection.note, ({ answered }) => answered)) {
          return yield* connection.send(frame);
        }

        const hello = yield* Transport.accept({ versions: [1], hello: Proof })(frame);
        yield* connection.save({ answered: true });
        yield* connection.send(
          yield* Transport.answer(Answer)({
            version: hello.version,
            ping: PING,
            answer: {
              name: hello.proof.signature === signed(NONCE).signature ? "admitted" : "refused",
            },
          }),
        );
      }),
  }).pipe(Layer.provide(Format.layerJsonRpc));

/** What the bridge counted: the pings the browser sent and the pongs the object answered. */
interface Counts {
  pings: number;
  pongs: number;
}

const decoder = new TextDecoder();

const textOf = (chunk: string | Uint8Array | Socket.CloseEvent): string =>
  Predicate.isString(chunk) ? chunk : chunk instanceof Uint8Array ? decoder.decode(chunk) : "";

/** Copies each frame one socket reads to another's writer, counting with `seen`, and drops a frame `drop` says to; ends with the reader. */
const copy = (
  from: Socket.Socket,
  to: Socket.Writer,
  seen: (text: string) => void,
  drop: (text: string) => boolean,
): Effect.Effect<void> =>
  Effect.scoped(
    Effect.flatMap(from.reader, ({ pull }) =>
      Effect.forever(
        Effect.flatMap(pull, (chunks) =>
          Effect.forEach(
            chunks,
            (chunk) => {
              const text = textOf(chunk);
              seen(text);

              return drop(text) ? Effect.void : to.write(chunk);
            },
            { discard: true },
          ),
        ),
      ),
    ),
  ).pipe(Effect.ignore, Effect.andThen(Effect.ignore(to.write(new Socket.CloseEvent(1000)))));

/** Bridges one browser socket to a client of the stand-in object, both ways, until either end closes. */
const bridge = (
  browser: Socket.Socket,
  object: MemoryGateway.MemoryGateway,
  counts: Counts,
  dropPongs: boolean,
) =>
  Effect.gen(function* () {
    const inner = yield* object.connect();
    const toBrowser = yield* browser.writer;
    const toObject = yield* inner.writer;

    yield* Effect.forkScoped(
      copy(
        inner,
        toBrowser,
        (text) => {
          counts.pongs += text === PONG_TEXT ? 1 : 0;
        },
        (text) => dropPongs && text === PONG_TEXT,
      ),
    );

    yield* copy(
      browser,
      toObject,
      (text) => {
        counts.pings += text === PING_TEXT ? 1 : 0;
      },
      () => false,
    );
  }).pipe(Effect.scoped);

/** The page's bundle: rolldown builds it from the page entry, for the browser. */
const bundle = Effect.promise(async () => {
  const built = await rolldown({
    input: fileURLToPath(new URL("./browser-page.test-support.ts", import.meta.url)),
    platform: "browser",
  });
  const { output } = await built.generate({ format: "iife" });
  await built.close();

  return output[0].code;
});

/** Headless Chromium with one page that holds the bundle, released with the scope. */
const page = (code: string) =>
  Effect.gen(function* () {
    const browser = yield* Effect.acquireRelease(
      Effect.promise(() => chromium.launch({ headless: true })),
      (launched) => Effect.promise(() => launched.close()),
    );
    const opened = yield* Effect.promise(() => browser.newPage());

    yield* Effect.promise(() => opened.setContent("<!doctype html><title>V1</title>"));
    yield* Effect.promise(() => opened.addScriptTag({ content: code }));

    return opened;
  });

/** One case: a fresh object and server, the bridge dropping pongs or not, and what the page reports after `wait`. */
const runCase = (
  code: string,
  options: { readonly dropPongs: boolean; readonly values: ReadonlyArray<string> },
) =>
  Effect.gen(function* () {
    const frames: Array<Frame> = [];
    const counts: Counts = { pings: 0, pongs: 0 };
    const object = yield* MemoryGateway.make(echoApp(frames));
    const server = yield* SocketServer.SocketServer;

    const { address } = server;

    if (!Predicate.isTagged(address, "InetAddressV4")) {
      return assert.fail("the server is bound to an IPv4 address");
    }

    const url = `ws://${HOST}:${address.port}`;

    yield* Effect.forkScoped(
      server.run((socket) => bridge(socket, object, counts, options.dropPongs)),
    );

    const shown = yield* page(code);
    const every = Duration.toMillis(PING);
    const wait = every * 5 + every / 2;

    const reported = yield* Effect.promise(() =>
      shown.evaluate(
        `transportCase(${JSON.stringify(url)}, ${JSON.stringify(options.values)}, ${every}, ${wait})`,
      ),
    );

    return { report: Schema.decodeUnknownSync(PageReport)(reported), frames, counts };
  }).pipe(Effect.provide(NodeSocketServer.layerWebSocket({ host: HOST, port: 0 })));

// V1. Plant: write the ping as a WebSocket-level ping (a browser has none: the page cannot build); take a pong out only when it comes as
// bytes (a browser gives text: the page stalls: red). Not run here: the visual leg of the scheduled run checks it.
it.live(
  "V1 scenario, visual: in headless Chromium, the page connects through the browser's WebSocket to a served gateway, gets the app's answer whole, sends values and reads their echoes in order, and runs five intervals with no stall, the bridge counting at least four pings and as many pongs and frame seeing no ping; when the bridge drops the pongs, the page's chain fails with Stalled waiting for the pong",
  () =>
    Effect.gen(function* () {
      const code = yield* bundle;
      const values = ["one", "two", "three"];

      const kept = yield* Effect.scoped(runCase(code, { dropPongs: false, values }));

      expect(kept.report.answer, "the app's answer, whole").toEqual({ name: "admitted" });
      expect(kept.report.read, "every value echoed back, in order").toEqual(values);
      expect(kept.report.ended, "no stall in five intervals").toBe("running");
      expect(kept.counts.pings, "at least four pings").toBeGreaterThanOrEqual(4);
      expect(kept.counts.pongs, "and a pong for each").toBe(kept.counts.pings);
      expect(
        kept.frames.filter((frame) => frame === PING_TEXT),
        "frame never sees a ping",
      ).toEqual([]);

      const dropped = yield* Effect.scoped(runCase(code, { dropPongs: true, values: [] }));

      expect(dropped.report.ended, "the chain fails with Stalled waiting for the pong").toEqual({
        tag: "Stalled",
        waiting: "pong",
      });
    }),
  { timeout: 120_000 },
);
