// D1, D3, D4a, D9, D10 and D11 (D9 and D10 are the plan's D2 and D5, renumbered because the core's and the hello's types tests hold the ids): the types of the gateway. The compile-time laws need tsc (the lead runs it after the build); each is written as a function
// the test never calls, so no value is declared and the file also runs under vitest, as `../Transport.types.test.ts` does.
import type * as cf from "@cloudflare/workers-types";
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect";
import type { Option, Redacted } from "effect";

import type { Format, FormatError } from "../index.ts";
import {
  CloseCode,
  CloseReason,
  ConnectionId,
  Gateway,
  Hibernation,
  NoteError,
  serve,
  Tag,
  Target,
} from "./index.ts";
import type { Connection, HeldSocket } from "./index.ts";

class Needs extends Context.Service<Needs, string>()("@kalfa/transport/cloudflare/test/Needs") {}

class Other extends Context.Service<Other, string>()("@kalfa/transport/cloudflare/test/Other") {}

/** Uses effects a type law builds and never runs. */
const keep = (..._effects: ReadonlyArray<unknown>): void => undefined;

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

// D4a. Plant: type a slot's socket as `Attached`: the class's call with its own `ws` fails; give `upgrade` `HttpServerResponse`: the
// class's `fetch` return fails; widen `HeldSocket` to the whole `cf.WebSocket`: the plain-object line fails.
const mounts = (
  Base: typeof cf.CloudflareWorkersModule.DurableObject,
  handlers: Layer.Layer<Gateway, never, Hibernation>,
  raw: cf.WebSocket,
  state: cf.DurableObjectState,
) => {
  // An app's own class: it extends the platform's class, holds one runtime, and each of its four methods passes its own arguments to a slot.
  class Chat extends Base<Record<never, never>> {
    readonly gateway = ManagedRuntime.make(
      handlers.pipe(Layer.provide(Hibernation.layer(this.ctx))),
    );

    override fetch(_request: cf.Request): Promise<cf.Response> {
      return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade()));
    }

    override webSocketMessage(ws: cf.WebSocket, message: string | ArrayBuffer): Promise<void> {
      return this.gateway.runPromise(
        Gateway.use((gateway) => gateway.webSocketMessage(ws, message)),
      );
    }

    override webSocketClose(
      ws: cf.WebSocket,
      code: number,
      reason: string,
      wasClean: boolean,
    ): Promise<void> {
      return this.gateway.runPromise(
        Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)),
      );
    }

    override webSocketError(ws: cf.WebSocket, error: unknown): Promise<void> {
      return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
    }
  }

  // The platform's socket fits a slot as it is, and what a Gateway needs of a socket is four of its calls.
  expectTypeOf(raw).toExtend<HeldSocket>();
  expectTypeOf<HeldSocket>().toEqualTypeOf<
    Pick<cf.WebSocket, "send" | "close" | "serializeAttachment" | "deserializeAttachment">
  >();

  // The Cloudflare Layer is made from the object's own `ctx`, which gives the two calls it needs, and `upgrade` gives the platform's own response.
  expectTypeOf(Hibernation.layer(state)).toEqualTypeOf<Layer.Layer<Hibernation>>();
  // D13 (ticket 2069), with `find` (ticket 3223): the Layer asks the object for exactly the three calls it makes, and `autoRespond` sets the
  // pair. Plant: ask for the whole `DurableObjectState` (this line red).
  expectTypeOf(Hibernation.layer)
    .parameter(0)
    .toEqualTypeOf<
      Pick<cf.DurableObjectState, "acceptWebSocket" | "getWebSockets" | "setWebSocketAutoResponse">
    >();
  expectTypeOf<Hibernation["Service"]["autoRespond"]>().toEqualTypeOf<
    (request: string, response: string) => Effect.Effect<void>
  >();
  expectTypeOf<ReturnType<Gateway["Service"]["upgrade"]>>().toEqualTypeOf<
    Effect.Effect<cf.Response>
  >();

  return [Chat, raw satisfies HeldSocket];
};

/** A socket that is not the platform's: a plain object with the same four synchronous calls, as the stand-in's socket is. */
const standIn = (): HeldSocket => ({
  send: () => undefined,
  close: () => undefined,
  serializeAttachment: () => undefined,
  deserializeAttachment: () => null,
});

it("D4a and D13 type: a plain class extending the platform's DurableObject passes its own ws to the four slots, the platform's socket and a plain object fit a slot, Hibernation.layer takes ctx as Pick<DurableObjectState, acceptWebSocket | setWebSocketAutoResponse>, and upgrade gives the platform's Response", () => {
  expectTypeOf(mounts).toBeFunction();
  expectTypeOf(standIn).toBeFunction();
});

// D1. Plant: make `frame` optional: the `@ts-expect-error` line compiles, red; put `E` in the Layer's error: the Layer's error check is red; drop `R`
// from the Layer's needs: the joined needs line is red.
const handlerTypes = () => {
  // `frame` is required: leaving it out is a type error, and `open` and `closed` alone are not enough.
  // @ts-expect-error frame is required
  serve({});
  // @ts-expect-error open and closed alone give no frame
  serve({ open: () => Effect.void, closed: () => Effect.void });

  // `open` and `closed` may each be left out.
  const only = serve({ frame: () => Effect.void });
  const opened = serve({ open: () => Effect.void, frame: () => Effect.void });
  const closed = serve({ frame: () => Effect.void, closed: () => Effect.void });

  expectTypeOf(only).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format>>();
  expectTypeOf(opened).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format>>();
  expectTypeOf(closed).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format>>();

  // With all three given, their needs are what any of them needs, and the Layer's own error is `never` whatever the handlers fail with. Handlers
  // whose errors and needs lie one inside another are inferred: the one type that holds them all.
  const all = serve({
    open: () => Effect.fail(new Refused()),
    frame: () => Effect.asVoid(Needs),
    closed: () => Effect.asVoid(Needs),
  });

  expectTypeOf(all).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format | Needs>>();

  // Handlers whose errors and needs differ are joined by naming the union: the plan's `E` and `R` are one type each.
  const joined = serve<typeof Schema.Never, Refused | string, Needs | Other>({
    open: () => Effect.fail(new Refused()),
    frame: () => Effect.asVoid(Needs),
    closed: () => Effect.asVoid(Effect.andThen(Other, Effect.fail("closed"))),
  });

  expectTypeOf(joined).toEqualTypeOf<
    Layer.Layer<Gateway, never, Hibernation | Format | Needs | Other>
  >();

  // Explicit type arguments: the schema, the handlers' error and their needs.
  const explicit = serve<typeof Schema.Never, Refused, Needs>({
    frame: () => Effect.asVoid(Needs),
  });

  expectTypeOf(explicit).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format | Needs>>();

  return [only, opened, closed, all, joined, explicit];
};

it("D1 type: serve takes frame always and open and closed when given, joins the handlers' needs, and its Layer's error is never", () => {
  expectTypeOf(handlerTypes).toBeFunction();
});

// D9. Plant: default `S` to `Schema.Unknown`: `save(1)` with no note compiles, red; drop `S["EncodingServices"]`: the encoding-service line is red; drop
// `S["DecodingServices"]`: the decoding-service line is red.
const noteTypes = (
  needsDecoding: Schema.Codec<string, string, Needs, never>,
  needsEncoding: Schema.Codec<string, string, never, Other>,
  top: Schema.Top,
) => {
  const Challenge = Schema.Struct({ nonce: Schema.String });

  const Event = Schema.TaggedUnion({
    seen: { count: Schema.Int },
    gone: { reason: Schema.String },
  });

  // No `note` key: `Connection<never>`, whose note is always `None` and into which nothing can be saved.
  const none = serve({
    frame: (connection) => {
      expectTypeOf(connection).toEqualTypeOf<Connection<never>>();
      expectTypeOf(connection.note).toEqualTypeOf<Effect.Effect<Option.Option<never>, NoteError>>();
      // @ts-expect-error nothing can be saved without a note schema: a number
      keep(connection.save(1));
      // @ts-expect-error a text
      keep(connection.save("a"));
      // @ts-expect-error nothing at all
      keep(connection.save(undefined));

      return Effect.void;
    },
  });

  // A struct schema: the note is its type.
  const struct = serve({
    note: Challenge,
    frame: (connection) => {
      expectTypeOf(connection).toEqualTypeOf<Connection<{ readonly nonce: string }>>();
      expectTypeOf(connection.note).toEqualTypeOf<
        Effect.Effect<Option.Option<{ readonly nonce: string }>, NoteError>
      >();
      expectTypeOf(connection.save({ nonce: "n-1" })).toEqualTypeOf<
        Effect.Effect<void, NoteError>
      >();
      // @ts-expect-error a number is no nonce
      keep(connection.save({ nonce: 1 }));

      return Effect.void;
    },
  });

  // A tagged union.
  const union = serve({
    note: Event,
    frame: (connection) => {
      expectTypeOf(connection).toEqualTypeOf<Connection<typeof Event.Type>>();
      keep(connection.save(Event.cases.seen.make({ count: 1 })));
      // @ts-expect-error a tag the union does not have
      keep(connection.save(Event.cases.other.make({})));

      return Effect.void;
    },
  });

  // A schema that needs a service to decode, one that needs a service to encode: each shows in the Layer's needs.
  const decoding = serve({ note: needsDecoding, frame: () => Effect.void });
  const encoding = serve({ note: needsEncoding, frame: () => Effect.void });

  expectTypeOf(decoding).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format | Needs>>();
  expectTypeOf(encoding).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format | Other>>();

  // Explicit type arguments.
  const explicit = serve<typeof Challenge, never, never>({
    note: Challenge,
    frame: () => Effect.void,
  });

  expectTypeOf(explicit).toEqualTypeOf<Layer.Layer<Gateway, never, Hibernation | Format>>();

  // A schema typed `Schema.Top`: the note is `unknown`, and so are the needs.
  const loose = serve({
    note: top,
    frame: (connection) => {
      expectTypeOf(connection).toEqualTypeOf<Connection<unknown>>();

      return Effect.void;
    },
  });

  expectTypeOf(loose).toEqualTypeOf<Layer.Layer<Gateway, never, unknown>>();

  // `note: undefined` is no schema.
  // @ts-expect-error note: undefined is a type error under exactOptionalPropertyTypes
  serve({ note: undefined, frame: () => Effect.void });

  return [none, struct, union, decoding, encoding, explicit, loose];
};

it("D9 type: the note's type is its schema's for every way the options are typed, and a Connection with no note schema can save nothing", () => {
  expectTypeOf(noteTypes).toBeFunction();
});

// D3. Plant: widen `traceFrames` to `boolean | undefined`: the `undefined` line compiles, red.
const optionTypes = (gateway: Gateway["Service"]) => {
  keep(gateway.upgrade());
  keep(gateway.upgrade({}));
  keep(gateway.upgrade({ traceFrames: true }));
  keep(gateway.upgrade({ traceFrames: false }));
  // @ts-expect-error undefined is no setting
  keep(gateway.upgrade({ traceFrames: undefined }));
  // @ts-expect-error a word is no setting
  keep(gateway.upgrade({ traceFrames: "no" }));
  // @ts-expect-error a key the gateway does not know
  keep(gateway.upgrade({ other: 1 }));

  return gateway;
};

it("D3 type: upgrade takes no options, an empty record, or traceFrames as a boolean, and nothing else", () => {
  expectTypeOf(optionTypes).toBeFunction();
});

// D10. Plant: type `ConnectionId` as `string`: the `@ts-expect-error` line compiles, red; write `cause` as `Schema.Defect()`: the plain-`Error` line
// compiles, red; make `CloseCode` a plain `number`: red.
const brandTypes = (text: string, n: number, connection: Connection<never>) => {
  // @ts-expect-error a plain string is no ConnectionId
  const id: ConnectionId = text;
  // @ts-expect-error a plain number is no CloseCode
  const code: CloseCode = n;
  // @ts-expect-error a plain string is no CloseReason
  const reason: CloseReason = text;

  expectTypeOf<ConnectionId>().toExtend<string>();
  expectTypeOf<CloseCode>().toExtend<number>();
  expectTypeOf(ConnectionId.make).returns.toEqualTypeOf<ConnectionId>();

  // `close()` and `close(code)` compile, and a plain number does not.
  keep(connection.close());
  keep(connection.close(CloseCode.make(1000)));
  keep(connection.close(CloseCode.make(4000), CloseReason.make("done")));
  // @ts-expect-error a plain number is no CloseCode
  keep(connection.close(1000));

  // The cause is hidden, and a plain Error is no hidden cause.
  expectTypeOf<NoteError["cause"]>().toEqualTypeOf<Redacted.Redacted<unknown>>();
  // @ts-expect-error a plain Error is no hidden cause
  keep(new NoteError({ reason: "write", cause: new Error("clone failed") }));

  return [id, code, reason];
};

it("D10 type: a plain string is no ConnectionId or CloseReason, a plain number no CloseCode, close takes none or a code, and NoteError's cause is a hidden cause", () => {
  expectTypeOf(brandTypes).toBeFunction();
});

// D11. Plant: type `push`'s value as `unknown`: the wrong-value line compiles, red; take `string` tags in `upgrade`: the `string[]` line compiles,
// red; ask `Hibernation.layer` for the whole `DurableObjectState`: D4a's `Pick` line fails, red.
const pushTypes = (
  gateway: Gateway["Service"],
  needsEncoding: Schema.Codec<string, string, never, Other>,
  text: string,
  texts: Array<string>,
  tag: Tag,
  id: ConnectionId,
) => {
  const Value = Schema.Struct({ n: Schema.Int });
  const toTag = Target.cases.tag.make({ tag });
  const toId = Target.cases.connection.make({ id });

  // A push gives nothing back, fails only with a FormatError, and needs what its schema needs to encode.
  expectTypeOf(gateway.push(toTag, Value, { n: 1 })).toEqualTypeOf<
    Effect.Effect<void, FormatError>
  >();
  expectTypeOf(gateway.push(toId, Value, { n: 1 })).toEqualTypeOf<
    Effect.Effect<void, FormatError>
  >();
  expectTypeOf(gateway.push(toTag, needsEncoding, "a")).toEqualTypeOf<
    Effect.Effect<void, FormatError, Other>
  >();
  // @ts-expect-error the value is the schema's type
  keep(gateway.push(toTag, Value, { n: "1" }));
  // @ts-expect-error a plain string is no Target
  keep(gateway.push(text, Value, { n: 1 }));
  // @ts-expect-error a tag case takes a Tag, and a plain string is none
  keep(Target.cases.tag.make({ tag: text }));
  // @ts-expect-error a plain string is no Tag
  const plain: Tag = text;

  // `upgrade` takes tags as Tags, and a list of plain strings is none.
  keep(gateway.upgrade({ tags: [tag] }));
  keep(gateway.upgrade({ traceFrames: false, tags: [] }));
  // @ts-expect-error plain strings are no tags
  keep(gateway.upgrade({ tags: texts }));

  return plain;
};

it("D11 type: push takes a Target, a schema and that schema's value and gives void, failing with FormatError and needing the schema's encoding services; a plain string is no Target and no Tag; upgrade takes tags as Tags", () => {
  expectTypeOf(pushTypes).toBeFunction();
});
