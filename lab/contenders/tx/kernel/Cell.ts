/**
 * A Cell is a durable state: a name, a schema and a first value. Inside a process it resolves to an upstream `TxRef`.
 */
import { Effect, Schema, TxRef } from "effect";
import { Current, type Hot, type Registry } from "./internal.ts";

const TypeId = "~kalfa/Cell";

export interface ReadOnly<out A> {
  readonly [TypeId]: { readonly _A: (_: never) => A };
  readonly name: string;
}

export interface Cell<in out A> extends ReadOnly<A> {
  readonly schema: Schema.Codec<A, any>;
  readonly initial: A;
  readonly from: ReadonlyArray<Source<A>>;
  readonly writable: true;
}

/** An older cell this one takes its first value from: a new name, a new shape, or both. */
export interface Source<A> {
  readonly cell: Cell<any>;
  readonly migrate: (old: any) => A;
}

export const make = <A, I>(
  name: string,
  options: { readonly schema: Schema.Codec<A, I>; readonly initial: A; readonly from?: ReadonlyArray<Source<A>> },
): Cell<A> => ({
  [TypeId]: { _A: (_) => _ },
  name,
  schema: options.schema,
  initial: options.initial,
  from: options.from ?? [],
  writable: true,
});

export const source = <B, A>(cell: Cell<B>, migrate: (old: B) => A): Source<A> => ({ cell, migrate });

/** One cell per key: `Cell.at(told, path)` is the cell named `<told's name>/<path>`. */
export const at = <A>(self: Cell<A>, key: string): Cell<A> => ({ ...self, name: `${self.name}/${key}`, from: [] });

export const readonly = <A>(self: Cell<A>): ReadOnly<A> => self;

const hotOf = (registry: Registry, cell: Cell<any>, value: unknown): Hot => {
  const codec = Schema.toCodecJson(cell.schema);
  const hot: Hot = {
    name: cell.name,
    schema: cell.schema,
    initial: cell.initial,
    ref: TxRef.makeUnsafe(value),
    encode: Schema.encodeUnknownSync(codec) as (value: unknown) => Schema.Json,
    decode: Schema.decodeUnknownSync(codec),
  };
  registry.hot.set(cell.name, hot);
  registry.byRef.set(hot.ref, hot);
  return hot;
};

const decodeWith = (cell: Cell<any>, json: unknown) => Schema.decodeUnknownSync(Schema.toCodecJson(cell.schema))(json);

/**
 * The live `TxRef` of a cell in the current process. The first call in a process life loads the stored value through
 * the schema. A stored value the schema cannot read is a defect.
 */
export const ref = <A>(self: ReadOnly<A>): Effect.Effect<TxRef.TxRef<A>, never, Current> =>
  Effect.flatMap(Effect.service(Current), (registry) => {
    const cell = self as Cell<A>;
    const known = registry.hot.get(cell.name);
    if (known !== undefined) {
      return known.schema === cell.schema
        ? Effect.succeed(known.ref)
        : Effect.die(new Error(`Two cells with different schemas are both named "${cell.name}"`));
    }
    // Build the ref from the committed value, so a rolled back step leaves nothing uncommitted in it.
    const committed = registry.cold.value;
    return Effect.gen(function* () {
      if (committed.has(cell.name)) {
        const hot = hotOf(registry, cell, decodeWith(cell, committed.get(cell.name)));
        const now = yield* TxRef.get(registry.cold);
        if (now.get(cell.name) !== committed.get(cell.name)) {
          yield* TxRef.set(hot.ref, now.has(cell.name) ? hot.decode(now.get(cell.name)) : cell.initial);
        }
        return hot.ref;
      }
      for (const { cell: old, migrate } of cell.from) {
        if (!committed.has(old.name)) continue;
        const moved = migrate(decodeWith(old, committed.get(old.name)));
        const hot = hotOf(registry, cell, cell.initial);
        yield* TxRef.set(hot.ref, moved); // a write, so this step stores it under the new name
        yield* TxRef.update(registry.cold, (map) => new Map([...map].filter(([name]) => name !== old.name)));
        return hot.ref;
      }
      const hot = hotOf(registry, cell, cell.initial);
      const now = yield* TxRef.get(registry.cold);
      if (now.has(cell.name)) yield* TxRef.set(hot.ref, hot.decode(now.get(cell.name)));
      return hot.ref;
    }).pipe(Effect.tx);
  });

export const get = <A>(self: ReadOnly<A>): Effect.Effect<A, never, Current> => Effect.flatMap(ref(self), TxRef.get);

export const set = <A>(self: Cell<A>, value: A): Effect.Effect<void, never, Current> =>
  Effect.flatMap(ref(self), TxRef.set(value));

export const update = <A>(self: Cell<A>, f: (current: A) => A): Effect.Effect<void, never, Current> =>
  Effect.flatMap(ref(self), TxRef.update(f));

export const modify = <A, B>(self: Cell<A>, f: (current: A) => [B, A]): Effect.Effect<B, never, Current> =>
  Effect.flatMap(ref(self), TxRef.modify(f));

/** One durable cell the current transaction has changed so far. `undefined` means the cell holds nothing stored. */
export interface Change {
  readonly name: string;
  readonly before: Schema.Json | undefined;
  readonly after: Schema.Json | undefined;
}

/** What the current transaction has changed so far in durable cells, read from `Effect.Transaction`'s journal. */
export const changes: Effect.Effect<ReadonlyArray<Change>, never, Current> = Effect.gen(function* () {
  const registry = yield* Current;
  const tx = yield* Effect.Transaction;
  const out = new Map<string, Change>();
  const cold = tx.journal.get(registry.cold);
  if (cold?.written === true) {
    const before = registry.cold.value;
    const after = cold.value as ReadonlyMap<string, Schema.Json>;
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      if (registry.hot.has(name) || before.get(name) === after.get(name)) continue;
      out.set(name, { name, before: before.get(name), after: after.get(name) });
    }
  }
  for (const [txRef, entry] of tx.journal) {
    const hot = registry.byRef.get(txRef);
    if (hot === undefined || !entry.written) continue;
    out.set(hot.name, { name: hot.name, before: hot.encode(txRef.value), after: hot.encode(entry.value) });
  }
  return [...out.values()];
}).pipe(Effect.tx);

/** Puts a stored value back by name, with no need to know the cell's schema. For libraries such as undo. */
export const restore = (name: string, value: Schema.Json | undefined): Effect.Effect<void, never, Current> =>
  Effect.flatMap(Effect.service(Current), (registry) => {
    const hot = registry.hot.get(name);
    if (hot !== undefined) return TxRef.set(hot.ref, value === undefined ? hot.initial : hot.decode(value));
    return TxRef.update(registry.cold, (map) => {
      const next = new Map(map);
      if (value === undefined) next.delete(name);
      else next.set(name, value);
      return next;
    });
  });
