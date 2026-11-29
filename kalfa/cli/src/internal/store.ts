/**
 * The store of a run: where its finished spans go. A direct dependency names the entry that builds it in its `kalfa.spans` field.
 *
 * **Details**
 *
 * A store is picked from the manifests alone, loaded, and its Layer built before anything it would record, so the whole run (`cli.run` and every step inside it) is traced by the tracer it gives. A store that is broken changes neither what the run prints nor its exit code: one that does not load prints a warning, and one whose Layer fails to build or to close is dropped without a word, since the only place to record it is the store that failed.
 */
import { Console, Context, Effect, Fiber, Layer, Option, Schema, Scope, Tracer } from "effect";
import type { Platform } from "../Subcommand.ts";
import { Refused } from "./failure.ts";
import type { Listed } from "./find.ts";
import { specifier } from "./manifest.ts";
import { Packages, Unloaded } from "./packages.ts";
import * as Print from "./print.ts";

/** The one direct dependency with `kalfa.spans`: its name and the subpath that field names. */
export interface Store {
  readonly name: string;
  readonly spans: string;
}

/** What a store's entry gives as `layer`: a Layer that gives the tracer, built on Node's platform. It may give more, which `kalfa` leaves alone. */
export type StoreLayer = Layer.Layer<unknown, unknown, Platform>;

// `Layer.isLayer` says a value is a Layer and cannot say what it needs: that is the store's own business, and a Layer that needs more than Node's platform dies as it builds, which `around` drops.
const isStoreLayer = (value: unknown): value is StoreLayer => Layer.isLayer(value);

/** None, the one store, or `two-stores` naming every package that names one, in the sorted order `Manifest.direct` gives them. */
export const pick = (listed: ReadonlyArray<Listed>): Effect.Effect<Option.Option<Store>, Refused> => {
  const stores = listed.flatMap(({ name, spans }) =>
    Option.match(spans, { onNone: () => [], onSome: (found): ReadonlyArray<Store> => [{ name, spans: found }] }),
  );

  const [first, second] = stores;

  if (first === undefined) {
    return Effect.succeed(Option.none());
  }

  return second === undefined
    ? Effect.succeed(Option.some(first))
    : Effect.fail(
        // The names stay in the order `Manifest.direct` sorted them in, which is the order the message names them in.
        new Refused({ reason: "two-stores", packages: stores.map((each) => each.name) }),
      );
};

// Why a store did not load, in a few fixed words: what the module threw can hold a path or a key, so it is never said.
const REASONS = {
  threw: "its module threw",
  "no-layer": "it exports no layer",
  "not-layer": "its layer is not a Layer",
} as const;

const dropped = (name: string, reason: keyof typeof REASONS) =>
  Effect.as(
    Console.error(
      Print.warning(`The store in ${name} did not load, so this run's spans are dropped (${REASONS[reason]}).`),
    ),
    Option.none<StoreLayer>(),
  );

/**
 * The store's `layer`. An entry with no `default` condition refuses the start. One that throws as it loads, has no `layer` of its own (an inherited one is not read) or has a `layer` that is not a Layer prints the warning and gives none. It makes no span.
 */
export const load = Effect.fnUntraced(function* (store: Store) {
  const packages = yield* Packages;

  // The seam knows only what Node refused: the field and the subpath it was reading are known here.
  const exports = yield* packages.load(store.name, specifier(store.name, store.spans)).pipe(
    Effect.asSome,
    Effect.catchIf(Schema.is(Unloaded), (unloaded) =>
      unloaded.reason === "not-exported"
        ? Effect.fail(
            new Refused({ reason: "not-exported", packages: [store.name], field: "spans", subpath: store.spans }),
          )
        : Effect.succeed(Option.none()),
    ),
  );

  if (Option.isNone(exports)) {
    return yield* dropped(store.name, "threw");
  }

  if (!Object.hasOwn(exports.value, "layer")) {
    return yield* dropped(store.name, "no-layer");
  }

  const layer = exports.value.layer;

  return isStoreLayer(layer) ? Option.some(layer) : yield* dropped(store.name, "not-layer");
});

// The tracer a store's Layer gives, or none when it fails or dies as it builds.
const tracer = (layer: StoreLayer, scope: Scope.Scope) =>
  Layer.buildWithScope(layer, scope).pipe(
    Effect.map((context) => Context.getOption(context, Tracer.Tracer)),
    // Dropped on purpose: the only place to record that a store failed to build is the store that failed.
    Effect.catchCause(() => Effect.succeed(Option.none<Tracer.Tracer>())),
  );

/**
 * Builds the store's Layer in a scope of its own, runs `run` with only the tracer it gives, then closes the scope.
 *
 * **Details**
 *
 * A build that fails or dies gives no tracer and prints nothing, and a closing step that fails or dies is dropped. The rest of what the Layer gives, such as a `Console`, never reaches the run: a store is a place for spans only.
 */
export const around = <A, R>(
  layer: Option.Option<StoreLayer>,
  run: Effect.Effect<A, never, R>,
): Effect.Effect<A, never, R | Platform> =>
  Option.match(layer, {
    onNone: () => run,
    onSome: (found) =>
      Effect.acquireUseRelease(
        Scope.make(),
        (scope) =>
          Effect.flatMap(tracer(found, scope), (given) =>
            Option.match(given, { onNone: () => run, onSome: (each) => Effect.withTracer(run, each) }),
          ),
        // Dropped on purpose, as the build is: a store that cannot close cannot be told so.
        // A store's closing steps cannot be interrupted (`Scope.close` makes itself uninterruptible, and so does a Layer's own scope), so they run in a fiber of their own and this waits for it where Ctrl-C can still stop it: a store that waits for ever to close must not keep `kalfa` from stopping.
        (scope, exit) =>
          Effect.flatMap(Effect.forkDetach(Scope.close(scope, exit)), (closing) =>
            Effect.interruptible(Fiber.await(closing)),
          ).pipe(
            Effect.catchCause(() => Effect.void),
            Effect.asVoid,
          ),
      ),
  });
