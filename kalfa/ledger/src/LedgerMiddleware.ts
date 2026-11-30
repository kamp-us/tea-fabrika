/**
 * Stamps: each package fills its own slot of every entry's metadata, on the caller's side, before the Ledger sees the entry.
 *
 * **Details**
 *
 * A package declares a tag with `Service`, naming its slot and what its Layer needs, and gives that Layer with `layer`. An app wraps its Ledger with `wrap`
 * and the tags it wants, in its order. Every append, plain or inside a transaction, then carries each tag's slot, read once per call in the caller's context.
 * A slot belongs to its stamp: what a writer sent under it is replaced, or removed when the stamp has nothing to say. The Ledger itself reads no slot.
 */
import { Context, Effect, Layer, Option, Result, Schema } from "effect";
import { Metadata, type NewEntry } from "./Entry.ts";
import * as Checks from "./internal/checks.ts";
import { Ledger, type Step, type Transaction } from "./Ledger.ts";

/**
 * What a stamp does to an entry on its way in: fills one slot, or each slot of a wrap, and changes nothing else. Made by `stamp` and `wrap`, never by hand.
 *
 * @category models
 */
export type Stamp = (entry: NewEntry) => NewEntry;

/**
 * A slot's value for one entry: some JSON, or none to leave the slot out.
 *
 * @category models
 */
export type Fill = (entry: NewEntry) => Option.Option<Schema.Json>;

/**
 * What a middleware's tag gives: read once per call, in the caller's context, the value of its slot for each entry of that call.
 *
 * @category models
 */
export interface LedgerMiddleware {
  readonly fill: Effect.Effect<Fill>;
}

const TypeId = "~@kalfa/ledger/LedgerMiddleware";

/**
 * The tag class a package declares. `slot` is static, as `RpcMiddleware`'s `error` is; what its Layer requires is in the type only, and no value holds it.
 *
 * @category models
 */
export interface ServiceClass<Self, Name extends string, Slot extends string, Requires> extends Context.ServiceClass<
  Self,
  Name,
  LedgerMiddleware
> {
  readonly slot: Slot;
  readonly [TypeId]?: { readonly requires: Requires };
}

/**
 * Any tag `wrap` takes.
 *
 * @category models
 */
export interface AnyService extends Context.Key<unknown, LedgerMiddleware> {
  readonly slot: string;
}

/** What a tag's config says its Layer requires: nothing when it says nothing. */
type Requires<Config> = Config extends { readonly requires: infer R } ? R : never;

/**
 * Declares a middleware's tag: `class AskerStamp extends LedgerMiddleware.Service<AskerStamp, { requires: Asker }>()("app/AskerStamp", { slot: "asker" }) {}`.
 *
 * @category constructors
 */
export const Service =
  <Self, Config extends { readonly requires?: unknown } = { readonly requires: never }>() =>
  <const Name extends string, const Slot extends string>(
    id: Name,
    options: { readonly slot: Slot },
  ): ServiceClass<Self, Name, Slot, Requires<Config>> =>
    Object.assign(Context.Service<Self, LedgerMiddleware>()(id), { slot: options.slot });

/**
 * A middleware's Layer. `fill` may need only what the tag declares, and the layer needs exactly that. Each call runs `fill` in the caller's context merged over
 * the layer's, so a service the caller provides wins, and `Effect.currentSpan` is the caller's span.
 *
 * @category layers
 */
export const layer = <Self, Name extends string, Slot extends string, R>(
  tag: ServiceClass<Self, Name, Slot, R>,
  fill: Effect.Effect<Fill, never, NoInfer<R>>,
): Layer.Layer<Self, never, R> =>
  Layer.effect(
    tag,
    Effect.map(Effect.context<R>(), (captured) =>
      tag.of({ fill: Effect.updateContext(fill, (caller: Context.Context<never>) => Context.merge(captured, caller)) }),
    ),
  );

/** One tag's slot and what its fill answered for this call. */
interface Filled {
  readonly slot: string;
  readonly value: Fill;
}

const isMetadata = Schema.is(Metadata);

/** The metadata a writer sent, when it is a record of JSON; none when it is not, or when reading it throws. */
const record = (slots: Checks.Parts["slots"]): Option.Option<Metadata> =>
  Result.getOrElse(
    Result.try(() => (isMetadata(slots) ? Option.some(slots) : Option.none())),
    () => Option.none(),
  );

/** The entry with `slot` set to `value`, or with no `slot` when the value is none. Nothing else changes. */
const withSlot = (entry: NewEntry, slot: string, value: Option.Option<Schema.Json>): NewEntry => ({
  type: entry.type,
  body: entry.body,
  metadata: Object.fromEntries([
    ...Object.entries(entry.metadata ?? {}).filter(([key]) => key !== slot),
    ...Option.match(value, { onNone: () => [], onSome: (each) => [[slot, each] as const] }),
  ]),
});

/**
 * What the Ledger is handed when nothing can be stamped: the entry as step 3 read it, so the Ledger never reads the caller's entry a second time. Metadata sent
 * as `undefined` has no such copy, and that entry goes on as it came.
 */
const asRead = (entry: NewEntry, read: Checks.Parts): NewEntry =>
  read.slots === undefined ? entry : { type: read.type, body: read.body, metadata: read.slots };

/**
 * The stamp of these fills: the caller's entry read once, as the checks read it, then each slot set in order on the entry stamped so far. An entry that is no
 * plain object of `type`, `body` and maybe `metadata` is handed on as it came, and one whose metadata is no record of JSON as it was read, so the Ledger
 * refuses it naming its part.
 */
const stampAll =
  (fills: ReadonlyArray<Filled>): Stamp =>
  (entry) =>
    Option.match(Checks.parts(entry), {
      onNone: () => entry,
      onSome: (read) =>
        Option.match(record(read.slots), {
          onNone: () => asRead(entry, read),
          onSome: (slots) =>
            fills.reduce<NewEntry>((stamped, each) => withSlot(stamped, each.slot, each.value(stamped)), {
              type: read.type,
              body: read.body,
              metadata: slots,
            }),
        }),
    });

/**
 * One tag's stamp, read now: for a package that builds an entry by hand, or a test.
 *
 * @category constructors
 */
export const stamp = <Self>(tag: ServiceClass<Self, string, string, unknown>): Effect.Effect<Stamp, never, Self> =>
  Effect.flatMap(Effect.service(tag), (middleware) =>
    Effect.map(middleware.fill, (value) => stampAll([{ slot: tag.slot, value }])),
  );

/** A transaction's handle whose appends are stamped first; its reads are the handle's own. */
const stamped = (tx: Transaction, stampOf: Stamp): Transaction => ({
  read: tx.read,
  get: tx.get,
  head: tx.head,
  append: (stream, id, entry) => tx.append(stream, id, stampOf(entry)),
});

/**
 * The Ledger with these stamps, in this order, on every append and on every append inside a transaction. Each fill runs once per call, before the call, and
 * makes no span. Two tags with one slot, or one tag twice, die when the layer is built, naming the slot.
 *
 * @category layers
 */
export const wrap = <const Tags extends ReadonlyArray<AnyService>>(
  ...tags: Tags
): Layer.Layer<Ledger, never, Ledger | Tags[number]["Identifier"]> =>
  Layer.effect(
    Ledger,
    Effect.gen(function* () {
      const inner = yield* Ledger;
      const twice = tags.map((tag) => tag.slot).find((slot, at, all) => all.indexOf(slot) !== at);

      if (twice !== undefined) {
        return yield* Effect.die(new Error(`two stamps fill the slot ${JSON.stringify(twice)}`));
      }

      const context = yield* Effect.context<Tags[number]["Identifier"]>();
      const held = tags.map((tag) => ({ slot: tag.slot, fill: Context.getUnsafe(context, tag).fill }));

      const read = Effect.map(
        Effect.forEach(held, (each) => Effect.map(each.fill, (value) => ({ slot: each.slot, value }))),
        stampAll,
      );

      return Ledger.of({
        append: (stream, id, entry, options) =>
          Effect.flatMap(read, (each) => inner.append(stream, id, each(entry), options)),
        read: inner.read,
        transaction: <A>(step: Step<A>) =>
          Effect.flatMap(read, (each) => inner.transaction<A>((tx) => step(stamped(tx, each)))),
      });
    }),
  );
