// Everything Kalfa owns in this model. The rest is effect/cluster, effect/rpc, effect/persistence and effect/sql.
import { NodeCrypto } from "@effect/platform-node";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Context, Effect, Layer, Schema } from "effect";
import { Entity, type Sharding, type ShardingConfig, SingleRunner } from "effect/cluster";
import { KeyValueStore } from "effect/persistence";
import type { Rpc } from "effect/rpc";

/** The right to read durable state. Provided by `layer`. */
export class Reads extends Context.Service<Reads, KeyValueStore.KeyValueStore>()("kalfa/Reads") {}
/** The right to write durable state. Provided by `layer`. Code whose requirements leave it out cannot write. */
export class Writes extends Context.Service<Writes, KeyValueStore.KeyValueStore>()("kalfa/Writes") {}

/** One write, as a library may see it: the state's name and its stored text before and after. */
export interface Write {
  readonly name: string;
  readonly before: string | undefined;
  readonly after: string | undefined;
}
const Journal = Context.Reference<Array<Write> | undefined>("kalfa/Journal", { defaultValue: () => undefined });

const keyOf = (name: string) =>
  Effect.map(Effect.service(Entity.CurrentAddress), (a) => `${a.entityType}/${a.entityId}/${name}`);

const writeRaw = Effect.fnUntraced(function* (name: string, after: string | undefined, quiet?: boolean) {
  const store = yield* Writes;
  const key = yield* keyOf(name);
  const journal = yield* Journal;
  if (journal !== undefined && quiet !== true) journal.push({ name, before: yield* Effect.orDie(store.get(key)), after });
  yield* Effect.orDie(after === undefined ? store.remove(key) : store.set(key, after));
});

export interface State<S extends Schema.Top> {
  readonly name: string;
  readonly get: Effect.Effect<S["Type"], never, Reads | Entity.CurrentAddress | S["DecodingServices"]>;
  readonly set: (
    value: S["Type"],
  ) => Effect.Effect<void, never, Writes | Entity.CurrentAddress | S["EncodingServices"]>;
  readonly update: (
    f: (value: S["Type"]) => S["Type"],
  ) => Effect.Effect<
    S["Type"],
    never,
    Reads | Writes | Entity.CurrentAddress | S["DecodingServices"] | S["EncodingServices"]
  >;
}

/** A durable state of the current process. Its identity is `name`, nothing else. */
export const state = <S extends Schema.Top>(
  name: string,
  options: { readonly schema: S; readonly defaultValue: () => S["Type"] },
): State<S> => {
  const json = Schema.fromJsonString(Schema.toCodecJson(options.schema));
  const decode = Schema.decodeEffect(json);
  const encode = Schema.encodeEffect(json);
  const get = Effect.gen(function* () {
    const text = yield* Effect.orDie((yield* Reads).get(yield* keyOf(name)));
    return text === undefined ? options.defaultValue() : yield* Effect.orDie(decode(text));
  });
  const set = (value: S["Type"]) => Effect.flatMap(Effect.orDie(encode(value)), (text) => writeRaw(name, text));
  const update = (f: (value: S["Type"]) => S["Type"]) =>
    Effect.flatMap(get, (old) => {
      const next = f(old);
      return Effect.as(set(next), next);
    });
  return { name, get, set, update };
};

/** Runs `effect` and also returns every state write made inside it, by any library, in order. */
export const observe = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<readonly [A, ReadonlyArray<Write>], E, R> =>
  Effect.suspend(() => {
    const journal: Array<Write> = [];
    return Effect.map(Effect.provideService(effect, Journal, journal), (a) => [a, journal] as const);
  });

/** Puts one observed stored text back (`undefined` removes it). The write is itself observable. */
export const restore: (
  name: string,
  text: string | undefined,
) => Effect.Effect<void, never, Writes | Entity.CurrentAddress> = (name, text) => writeRaw(name, text);

// ---- events and connections ----

type Deliver = (key: string, value: unknown) => Effect.Effect<void>;
const Connections = Context.Reference<ReadonlyArray<{ readonly from: string; readonly event: string; readonly deliver: Deliver }>>(
  "kalfa/Connections",
  { defaultValue: () => [] },
);
// The event counter is written past the journal: an undo that took it back would reuse an event key, and the
// receiver would drop the new event as a duplicate.
const nextSaid = Effect.gen(function* () {
  const store = yield* Reads;
  const n = Number((yield* Effect.orDie(store.get(yield* keyOf("kalfa/said")))) ?? "0") + 1;
  yield* writeRaw("kalfa/said", String(n), true);
  return n;
});

export interface Event<Name extends string, S extends Schema.Top> {
  readonly name: Name;
  readonly schema: S;
  /** Says the event. Each connected input gets one persisted message, in the same transaction as the step. */
  readonly say: (value: S["Type"]) => Effect.Effect<void, never, Reads | Writes | Entity.CurrentAddress>;
}

export const event = <const Name extends string, S extends Schema.Top>(name: Name, schema: S): Event<Name, S> => ({
  name,
  schema,
  say: Effect.fnUntraced(function* (value: S["Type"]) {
    const address = yield* Entity.CurrentAddress;
    const from = `${address.entityType}/${address.entityId}`;
    const wired = (yield* Connections).filter((c) => c.from === from && c.event === name);
    if (wired.length === 0) return;
    const n = yield* nextSaid;
    yield* Effect.forEach(wired, (c) => c.deliver(`${from}/${name}/${n}`, value), { discard: true });
  }),
});

type PayloadOf<R> = R extends Rpc.Rpc<infer _Tag, infer P, infer _S, infer _E, infer _M, infer _Q> ? P : never;
type InputsFor<Rpcs extends Rpc.Any, V> = {
  [R in Rpcs as { readonly key: string } & V extends Schema.Schema.Type<PayloadOf<R>> ? R["_tag"] : never]: true;
};

export interface Connection {
  readonly from: string;
  readonly event: string;
  readonly client: Effect.Effect<(id: string) => unknown, never, any>;
  readonly to: string;
  readonly input: string;
}

/** A connection: `from` process's event becomes `to` process's input. The input's payload is the event plus `key`. */
export const connect = <FromType extends string, FromRpcs extends Rpc.Any, Name extends string, S extends Schema.Top, ToType extends string, ToRpcs extends Rpc.Any>(
  options: {
    readonly from: readonly [Entity.Entity<FromType, FromRpcs>, id: string];
    readonly event: Event<Name, S>;
    readonly to: readonly [Entity.Entity<ToType, ToRpcs>, id: string];
    readonly input: keyof InputsFor<ToRpcs, S["Type"]> & string;
  },
): Connection => ({
  from: `${options.from[0].type}/${options.from[1]}`,
  event: options.event.name,
  client: options.to[0].client,
  to: options.to[1],
  input: options.input,
});

/** The wiring of an app, as a Layer. Put it under the entity layers. */
export const connections = (...all: ReadonlyArray<Connection>): Layer.Layer<never, never, Sharding.Sharding> =>
  Layer.effect(
    Connections,
    Effect.forEach(all, (c) =>
      Effect.map(c.client as Effect.Effect<(id: string) => any, never, Sharding.Sharding>, (makeClient) => {
        const send = makeClient(c.to)[c.input] as (p: unknown, o: { readonly discard: true }) => Effect.Effect<void, unknown>;
        const deliver: Deliver = (key, value) => Effect.orDie(send({ ...(value as object), key }, { discard: true }));
        return { from: c.from, event: c.event, deliver };
      }),
    ),
  ) as Layer.Layer<never, never, Sharding.Sharding>;

// ---- one line for a laptop ----

/** SQLite file + one runner + the state store. Entity layers and connections go on top. */
export const layer = (options: {
  readonly filename: string;
  readonly shardingConfig?: Partial<ShardingConfig.ShardingConfig["Service"]>;
}) => {
  const store = KeyValueStore.layerSql({ table: "kalfa_state" });
  const rights = Layer.effect(Reads, Effect.service(KeyValueStore.KeyValueStore)).pipe(
    Layer.merge(Layer.effect(Writes, Effect.service(KeyValueStore.KeyValueStore))),
    Layer.provide(store),
  );
  return rights.pipe(
    Layer.merge(SingleRunner.layer({ runnerStorage: "memory", ...options })),
    Layer.provideMerge(SqliteClient.layer({ filename: options.filename })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.orDie,
  );
};

/**
 * Upstream puts `Entity.CurrentAddress` in every handler's context at run time (internal/entityManager.ts:369) but
 * `toLayer` only removes it from the build effect's requirements, not the handlers'. This removes it from the type.
 */
export const inProcess = <A, E, R>(self: Layer.Layer<A, E, R>): Layer.Layer<A, E, Exclude<R, Entity.CurrentAddress>> =>
  self as any;
