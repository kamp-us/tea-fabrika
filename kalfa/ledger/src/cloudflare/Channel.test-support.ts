// The stand-in for an object call (ticket 2088), so the stub's laws run in Node on every pull request. A call goes as it does between two objects of
// one Worker: Alchemy's own `makeRpcStub` on the caller's side, with the trace context it appends; each argument through `structuredClone`; on the Ledger
// object's side, the call run in a fiber of its own under the caller's span, as Alchemy's bridge runs it; a Stream answer sent through Alchemy's own
// `toRpcStream`, and a failure through Alchemy's error envelope, as `handleRpcExit` writes them; a defect as a rejected call.
//
// A law can put an answer of its own in place of the object's (`answer`), make the next call reject before it reaches the object (`reject`), hold the
// object's answer to the next call back until it lets it go (`hold`), and count the calls that reached the object and the ones still running there.
//
// The wakes go the other way (ticket 2089): `readers` is the app's Waker of the stand-in, which reaches each reader that joined it by its name, its call
// through `structuredClone`, as another object's `woken` method gets it.
import { encodeRpcError, ErrorTag, makeRpcStub, toRpcStream } from "@alchemy.run/cloudflare";
import { Cause, Effect, Exit, Layer, Option, Predicate, Schema, Stream } from "effect";
import { Headers, HttpTraceContext } from "effect/http";
import type { Calls } from "./LedgerObject.ts";
import * as Reader from "./Reader.ts";
import * as Waker from "./Waker.ts";

/** The key Alchemy's stub writes the caller's `traceparent` under, as the last argument of a call. */
const TRACEPARENT_KEY = "~alchemy/traceparent";

/** The parent span a call carries, taken off its arguments, as Alchemy's bridge takes it. */
const traceOf = (args: ReadonlyArray<unknown>) => {
  const last = args.at(-1);

  if (Predicate.hasProperty(last, TRACEPARENT_KEY) && Predicate.isString(last[TRACEPARENT_KEY])) {
    return {
      args: args.slice(0, -1),
      parent: HttpTraceContext.w3c(Headers.fromRecordUnsafe({ traceparent: last[TRACEPARENT_KEY] })),
    };
  }

  return { args, parent: Option.none() };
};

/** The names of the four calls. */
type Method = keyof Calls;

/** What a law puts in place of the object's answer to the next call of a method. */
type Override =
  /** The call rejects before it reaches the object, as a call to an object that is gone or refused to start. */
  | { readonly kind: "reject" }
  /** The call answers this value, as the object's answer would be. */
  | { readonly kind: "value"; readonly value: unknown }
  /** A read or a list answers these lines, as JSON, then ends, breaks, sends a line that is no JSON, or Alchemy's stream error marker. */
  | {
      readonly kind: "lines";
      readonly lines: ReadonlyArray<unknown>;
      readonly ending: "end" | "break" | "garbage" | "marker";
    };

/** One channel: the namespace the stub is handed, and what a law reads and sets. */
export interface Channel {
  readonly namespace: { readonly getByName: (name: string) => Calls };
  /** The names each `getByName` was asked for, in order. */
  readonly names: Array<string>;
  /** The calls that reached the object (or its stand-in answer), by method. */
  readonly reached: Record<Method, number>;
  /** The calls running in the object now. */
  readonly running: () => number;
  /** Puts `override` in place of the object's answer to the next call of `method`. */
  readonly answer: (method: Method, override: Override) => void;
  /** Holds the object's answer to the next call of `method` back until `release`; `ready` says the object has answered it. */
  readonly hold: (method: Method) => Held;
  /** The readers the Ledger object's Waker reaches, for a stub's `Reader`. */
  readonly readers: Readers;
}

/** An answer held back. */
export interface Held {
  readonly ready: () => boolean;
  readonly release: () => void;
}

const encoder = new TextEncoder();

/** A Stream answer as Alchemy's bridge sends it. Alchemy types `toRpcStream`'s context as `any`; it needs none. */
const envelope = (stream: Stream.Stream<unknown, unknown, unknown>): Effect.Effect<unknown> =>
  // oxlint-disable-next-line fabrika/no-type-assertions -- edge: Alchemy's own toRpcStream is typed with an `any` context, and needs none
  toRpcStream(stream) as Effect.Effect<unknown>;

/** The last part of a body: nothing, a line that is no JSON, or Alchemy's marker of a failed stream, as `toRpcStream` writes it. */
const tail = (ending: Extract<Override, { readonly kind: "lines" }>["ending"]): ReadonlyArray<string> => {
  switch (ending) {
    case "garbage":
      return ["{ no json\n"];
    case "marker":
      return [`${JSON.stringify({ _tag: "~alchemy/rpc/stream-error", error: { _tag: "StreamFailed" } })}\n`];
    default:
      return [];
  }
};

/** A body of JSON lines, as `toRpcStream` writes one, given one line per read, that ends as a law says: a break comes after every line was read. */
const linesBody = (override: Extract<Override, { readonly kind: "lines" }>) => {
  const chunks = [...override.lines.map((line) => `${JSON.stringify(line)}\n`), ...tail(override.ending)];
  let at = 0;

  return new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[at];

      at += 1;

      if (chunk !== undefined) {
        controller.enqueue(encoder.encode(chunk));
      } else if (override.ending === "break") {
        controller.error(new Error("the object call broke"));
      } else {
        controller.close();
      }
    },
  });
};

/**
 * A channel to the Ledger object whose calls are `calls`, run in the context this is made in (its tracer included), so the object's spans are seen by the
 * same tracer as the caller's.
 */
export const channel = (calls: Calls, world: Readers = readers()): Effect.Effect<Channel> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    const reached: Record<Method, number> = { append: 0, read: 0, wait: 0, streams: 0 };
    const names: Array<string> = [];
    const overrides: Partial<Record<Method, Array<Override>>> = {};
    const holds: Partial<Record<Method, Array<{ readonly gate: Promise<void>; readonly answered: () => void }>>> = {};
    let running = 0;

    /** The object's side of one call, as Alchemy's bridge answers it: a value, an error envelope, a stream envelope, or a rejection. */
    const objectSide = (method: Method, sent: ReadonlyArray<unknown>): Promise<unknown> => {
      const override = overrides[method]?.shift();

      if (override?.kind === "reject") {
        return Promise.reject(new Error("the object is gone"));
      }

      reached[method] += 1;

      if (override?.kind === "value") {
        return Promise.resolve(structuredClone(override.value));
      }

      if (override?.kind === "lines") {
        return Promise.resolve({ _tag: "~alchemy/rpc/stream", encoding: "jsonl", body: linesBody(override) });
      }

      const held = holds[method]?.shift();
      const { args, parent } = traceOf(structuredClone(sent));
      const [call] = args;
      const ran: Effect.Effect<unknown, unknown> = Effect.suspend(() => {
        const answer =
          method === "append" || method === "wait" ? calls[method](call as never) : calls[method](call as never);

        return Effect.isEffect(answer) ? answer : Effect.succeed(answer);
      });

      running += 1;

      // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the object's side of a call runs in a fiber of its own, as the platform runs it
      const answered = Effect.runPromiseExitWith(context)(
        (Option.isSome(parent) ? Effect.withParentSpan(ran, parent.value) : ran).pipe(
          Effect.flatMap((value) => (Stream.isStream(value) ? envelope(value) : Effect.succeed(value))),
          Effect.ensuring(
            Effect.sync(() => {
              running -= 1;
            }),
          ),
        ),
      ).then((exit) => {
        if (Exit.isSuccess(exit)) {
          return Predicate.hasProperty(exit.value, "body") ? exit.value : structuredClone(exit.value);
        }

        const failure = exit.cause.reasons.find(Cause.isFailReason);

        if (failure !== undefined) {
          return { _tag: ErrorTag, error: encodeRpcError(failure.error) };
        }

        throw Cause.squash(exit.cause);
      });

      return held === undefined
        ? answered
        : answered.then((value) => {
            held.answered();

            return held.gate.then(() => value);
          });
    };

    const target: Record<Method, (...args: ReadonlyArray<unknown>) => Promise<unknown>> = {
      append: (...args) => objectSide("append", args),
      read: (...args) => objectSide("read", args),
      wait: (...args) => objectSide("wait", args),
      streams: (...args) => objectSide("streams", args),
    };

    return {
      namespace: {
        getByName: (name) => {
          names.push(name);

          return makeRpcStub<Calls>(target, { traceContext: true });
        },
      },
      names,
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
export interface Readers {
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

      return reader === undefined || options?.drop === true ? Effect.void : reader.woken(structuredClone(call));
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
