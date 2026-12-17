// The stand-in for an object call (tickets 2088 and 3221), so the stub's laws and the class's run in Node on every pull request. A call goes as Workers RPC
// carries it between two objects, with nothing of Alchemy's: the record through `structuredClone`, the Ledger object's method run with it, and its answer
// sent back. A value goes through `structuredClone` too, so one that cannot be cloned rejects the call. A `ReadableStream` crosses only when it is a byte
// stream, as the platform's RPC says ("only byte-oriented streams ... are supported"): the channel takes a BYOB reader of it, which only a byte stream
// gives, lets it go, and hands the stream on; any other stream rejects the call. A method that throws rejects the call, as the platform's does.
//
// A law can put an answer of its own in place of the object's (`answer`), make the next call reject before it reaches the object (`reject`), hold the
// object's answer to the next call back until it lets it go (`hold`), and count the calls that reached the object and the ones still running there.
//
// The wakes go the other way (ticket 2089): `readers` is the app's Waker of the stand-in, which reaches each reader that joined it by its name, its call
// through `structuredClone`, as another object's `woken` method gets it.
import { Effect, Layer, Schema } from "effect";

import type { Calls } from "./LedgerObject.ts";
import * as Reader from "./Reader.ts";
import * as Waker from "./Waker.ts";

/** The names of the four calls. */
type Method = keyof Calls;

/** What a law puts in place of the object's answer to the next call of a method. */
type Override =
  /** The call rejects before it reaches the object, as a call to an object that is gone or refused to start. */
  | { readonly kind: "reject" }
  /** The call answers this value, as the object's answer would be. */
  | { readonly kind: "value"; readonly value: unknown }
  /** A read or a list answers a byte stream of these lines, as JSON, one line a pull, then ends, breaks, or sends a line that is no JSON. */
  | {
      readonly kind: "lines";
      readonly lines: ReadonlyArray<unknown>;
      readonly ending: "end" | "break" | "garbage";
    }
  /** A read or a list answers a byte stream of exactly these chunks, one a pull, then ends. */
  | { readonly kind: "chunks"; readonly chunks: ReadonlyArray<Uint8Array> };

/** What the stub reaches of one object: its four calls, each taking the record and answering a promise. */
type Reached = { readonly [K in Method]: (call: Parameters<Calls[K]>[0]) => Promise<unknown> };

/** One channel: the namespace the stub is handed, and what a law reads and sets. */
export interface Channel {
  readonly namespace: { readonly getByName: (name: string) => Reached };
  /** The names each `getByName` was asked for, in order. */
  readonly names: Array<string>;
  /** Every record the stub sent, as it sent it, by method, in order: what a law reads the trace context off. */
  readonly sent: Array<{ readonly method: Method; readonly record: unknown }>;
  /** The calls that reached the object (or its stand-in answer), by method. */
  readonly reached: Record<Method, number>;
  /** The calls running in the object now: sent, and not yet answered. */
  readonly running: () => number;
  /** Puts `override` in place of the object's answer to the next call of `method`. */
  readonly answer: (method: Method, override: Override) => void;
  /** Holds the object's answer to the next call of `method` back until `release`; `ready` says the object has answered it. */
  readonly hold: (method: Method) => Held;
  /** The readers the Ledger object's Waker reaches, for a stub's `Reader`. */
  readonly readers: Readers;
}

/** An answer held back. */
interface Held {
  readonly ready: () => boolean;
  readonly release: () => void;
}

const encoder = new TextEncoder();

/** A byte stream (`type: "bytes"`) that gives one chunk a pull, then closes, or errors when `breaks`. Each chunk is copied, since a byte stream takes it. */
const byteBody = (
  chunks: ReadonlyArray<Uint8Array>,
  breaks = false,
): ReadableStream<Uint8Array> => {
  let at = 0;

  return new ReadableStream({
    type: "bytes",
    pull: (controller) => {
      const chunk = chunks[at];

      at += 1;

      if (chunk !== undefined) {
        controller.enqueue(chunk.slice());
      } else if (breaks) {
        controller.error(new Error("the object call broke"));
      } else {
        controller.close();
      }
    },
  });
};

/** A body of JSON lines, one line a chunk, that ends as a law says: a break comes after every line was read. */
const linesBody = (override: Extract<Override, { readonly kind: "lines" }>) =>
  byteBody(
    [
      ...override.lines.map((line) => `${JSON.stringify(line)}\n`),
      ...(override.ending === "garbage" ? ["{ no json\n"] : []),
    ].map((line) => encoder.encode(line)),
    override.ending === "break",
  );

/**
 * A value as Workers RPC sends it back: a byte stream as it is, after the check only a byte stream passes; any other stream refused; anything else cloned.
 * A refusal throws, so the call rejects.
 */
export const carried = (value: unknown): unknown => {
  if (value instanceof ReadableStream) {
    // Throws a TypeError for a stream that is no byte stream: the platform refuses to send one.
    value.getReader({ mode: "byob" }).releaseLock();

    return value;
  }

  return structuredClone(value);
};

/** A channel to the Ledger object whose calls are `calls`, each run as the platform runs an object's method. */
export const channel = (calls: Calls, world: Readers = readers()): Effect.Effect<Channel> =>
  Effect.sync(() => {
    const reached: Record<Method, number> = { append: 0, read: 0, wait: 0, streams: 0 };
    const names: Array<string> = [];
    const sent: Array<{ readonly method: Method; readonly record: unknown }> = [];
    const overrides: Partial<Record<Method, Array<Override>>> = {};
    const holds: Partial<
      Record<Method, Array<{ readonly gate: Promise<void>; readonly answered: () => void }>>
    > = {};
    let running = 0;

    /** The object's side of one call: a stand-in answer, or the method run on a clone of the record, its answer carried back. */
    const objectSide = async (method: Method, call: unknown): Promise<unknown> => {
      sent.push({ method, record: call });

      const override = overrides[method]?.shift();

      if (override?.kind === "reject") {
        throw new Error("the object is gone");
      }

      reached[method] += 1;

      switch (override?.kind) {
        case "value":
          return carried(override.value);
        case "lines":
          return linesBody(override);
        case "chunks":
          return byteBody(override.chunks);
        default:
          break;
      }

      const held = holds[method]?.shift();
      const record = structuredClone(call);

      running += 1;

      const value = await (async () => {
        try {
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the record as the platform hands it on, which the object decodes
          return carried(await calls[method](record as never));
        } finally {
          running -= 1;
        }
      })();

      if (held === undefined) {
        return value;
      }

      held.answered();
      await held.gate;

      return value;
    };

    return {
      namespace: {
        getByName: (name) => {
          names.push(name);

          return {
            append: (call) => objectSide("append", call),
            read: (call) => objectSide("read", call),
            wait: (call) => objectSide("wait", call),
            streams: (call) => objectSide("streams", call),
          };
        },
      },
      names,
      sent,
      reached,
      running: () => running,
      answer: (method, override) => {
        (overrides[method] ??= []).push(override);
      },
      hold: (method) => {
        let release = () => {};
        let ready = false;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });

        (holds[method] ??= []).push({
          gate,
          answered: () => {
            ready = true;
          },
        });

        return { ready: () => ready, release: () => release() };
      },
      readers: world,
    };
  });

/** The readers of one world, and the app's Waker that reaches them. */
interface Readers {
  /** The app's Waker: each wake's call, through `structuredClone`, to the reader of its name, when one joined; to nobody when `drop` was asked. */
  readonly waker: Layer.Layer<Waker.Waker>;
  /** The reader named `name`, joined to the Waker, as one object's `Reader.layer` with a `woken` method. */
  readonly reader: (name: string) => Layer.Layer<Reader.Reader>;
  /** Every wake the Waker was handed, in order. */
  readonly handed: ReadonlyArray<Waker.Wake>;
}

const decodeWake = Schema.decodeUnknownSync(Waker.Wake);

/** New readers, and their Waker. With `drop`, the Waker reaches no reader: every wake is lost on its way. */
export const readers = (options?: { readonly drop?: boolean }): Readers => {
  const joined = new Map<string, Reader.Reader["Service"]>();
  const handed: Array<Waker.Wake> = [];

  return {
    waker: Waker.layer((name, call) => {
      handed.push(decodeWake({ reader: name, stream: call.stream, revision: call.revision }));

      const reader = joined.get(name);

      return reader === undefined || options?.drop === true
        ? Effect.void
        : reader.woken(structuredClone(call));
    }),
    reader: (name) =>
      Layer.effect(
        Reader.Reader,
        Effect.tap(Effect.service(Reader.Reader), (reader) =>
          Effect.sync(() => {
            joined.set(name, reader);
          }),
        ),
      ).pipe(Layer.provide(Reader.layer(name))),
    handed,
  };
};

/** The whole text of a byte body a read or a list answered, or a defect when the answer is no stream or the stream broke. */
export const bodyText = (body: unknown): Effect.Effect<string> =>
  Effect.promise(() => {
    if (!(body instanceof ReadableStream)) {
      throw new Error(`the answer is no stream: ${String(body)}`);
    }

    return new Response(body).text();
  });

/** Every JSON line of a byte body, parsed, in order: how the laws read what a read or a list sent. */
export const bodyLines = (body: unknown): Effect.Effect<ReadonlyArray<unknown>> =>
  Effect.map(bodyText(body), (text) =>
    text
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line): unknown => JSON.parse(line)),
  );
