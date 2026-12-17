import type { NodeServices } from "@effect/platform-node/NodeServices";
/**
 * The store of a run: where its finished spans go. A direct dependency names the entry that builds it in its `kalfa.spans` field.
 *
 * **Details**
 *
 * A store is picked from the manifests alone, loaded, and its Layer built before anything it would record, so the whole run (`cli.run` and every step inside it) is traced by the tracer it gives. A store that is broken changes neither what the run prints nor its exit code: one that does not load prints a warning, and one whose Layer fails to build or to close, or whose tracer throws, is dropped without a word, since the only place to record it is the store that failed. A throw from the tracer drops only that span or that call. A tracer's `context` hook is passed on as it is, not guarded.
 */
import {
  Console,
  Context,
  Data,
  Effect,
  type Exit,
  Fiber,
  Layer,
  Option,
  Schema,
  Scope,
  Tracer,
} from "effect";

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
export type StoreLayer = Layer.Layer<unknown, unknown, NodeServices>;

// `Layer.isLayer` says a value is a Layer and cannot say what it needs: that is the store's own business, and a Layer that needs more than Node's platform dies as it builds, which `around` drops.
const isStoreLayer = (value: unknown): value is StoreLayer => Layer.isLayer(value);

/** None, the one store, or `two-stores` naming every package that names one, in the sorted order `Manifest.direct` gives them. */
export const pick = (
  listed: ReadonlyArray<Listed>,
): Effect.Effect<Option.Option<Store>, Refused> => {
  const stores = listed.flatMap(({ name, spans }) =>
    Option.match(spans, {
      onNone: () => [],
      onSome: (found): ReadonlyArray<Store> => [{ name, spans: found }],
    }),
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
      Print.warning(
        `The store in ${name} did not load, so this run's spans are dropped (${REASONS[reason]}).`,
      ),
    ),
    Option.none<StoreLayer>(),
  );

/**
 * The store's `layer`. An entry with no `default` condition refuses the start. One that throws as it loads, has no `layer` of its own (an inherited one is not read) or has a `layer` that is not a Layer prints the warning and gives none. It makes no span.
 */
export const load: (
  store: Store,
) => Effect.Effect<Option.Option<StoreLayer>, Refused, Packages | NodeServices> = Effect.fnUntraced(
  function* (store: Store) {
    const packages = yield* Packages;

    // The seam knows only what Node refused: the field and the subpath it was reading are known here.
    const exports = yield* packages.load(store.name, specifier(store.name, store.spans)).pipe(
      Effect.asSome,
      Effect.catchIf(Schema.is(Unloaded), (unloaded) =>
        unloaded.reason === "not-exported"
          ? Effect.fail(
              new Refused({
                reason: "not-exported",
                packages: [store.name],
                field: "spans",
                subpath: store.spans,
              }),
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
  },
);

// The tracer a store's Layer gives, or none when it fails or dies as it builds.
const tracer = (layer: StoreLayer, scope: Scope.Scope) =>
  Layer.buildWithScope(layer, scope).pipe(
    Effect.map((context) => Context.getOption(context, Tracer.Tracer)),
    // Dropped on purpose: the only place to record that a store failed to build is the store that failed.
    Effect.catchCause(() => Effect.succeed(Option.none<Tracer.Tracer>())),
  );

// What a span Effect holds stands for in the store: the span the store made, with its ids and sampling read once, or none, when the
// store threw as it made the span or as its ids were read. `parent` is where that span's children go in the store's tree.
type Given = Data.TaggedEnum<{
  Made: {
    readonly span: Tracer.Span;
    readonly spanId: string;
    readonly traceId: string;
    readonly sampled: boolean;
  };
  Dropped: { readonly parent: Option.Option<Tracer.AnySpan> };
}>;

const Given = Data.taggedEnum<Given>();

type SpanOptions = Parameters<Tracer.Tracer["span"]>[0];

// Calls the store's span, and drops a throw.
const quietly = (given: Given, call: (span: Tracer.Span) => void): void => {
  if (given._tag === "Dropped") {
    return;
  }

  try {
    call(given.span);
  } catch {
    // Dropped on purpose, as a build that fails is: the only place to record that a store failed is the store that failed.
  }
};

/** The span Effect holds in place of the store's. Effect reads only this one; each call on it is passed on to the store's span. */
class Guarded extends Tracer.NativeSpan {
  readonly given: Given;

  // Sampled as the store says for a span it made, so Effect samples its children by the store's word.
  constructor(options: SpanOptions, given: Given) {
    super({ ...options, sampled: given._tag === "Made" ? given.sampled : options.sampled });
    this.given = given;
  }

  // The store's ids, so a handler that hands a trace on hands on the store's.
  override get spanId(): string {
    return this.given._tag === "Made" ? this.given.spanId : super.spanId;
  }

  override get traceId(): string {
    return this.given._tag === "Made" ? this.given.traceId : super.traceId;
  }

  // Ended here first: Effect reads this span's status, so a store whose `end` throws is never ended twice. A call after that is not passed on, as `NativeSpan` ignores one.
  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    if (this.status._tag === "Ended") {
      return;
    }

    super.end(endTime, exit);
    quietly(this.given, (span) => span.end(endTime, exit));
  }

  override attribute(key: string, value: unknown): void {
    if (this.status._tag === "Ended") {
      return;
    }

    super.attribute(key, value);
    quietly(this.given, (span) => span.attribute(key, value));
  }

  override event(name: string, startTime: bigint, attributes?: Record<string, unknown>): void {
    if (this.status._tag === "Ended") {
      return;
    }

    super.event(name, startTime, attributes);
    quietly(this.given, (span) => span.event(name, startTime, attributes));
  }

  override addLinks(links: ReadonlyArray<Tracer.SpanLink>): void {
    if (this.status._tag === "Ended") {
      return;
    }

    super.addLinks(links);
    quietly(this.given, (span) => span.addLinks(linksForStore(links)));
  }
}

// The store's own span for a span Effect holds as a parent: the one it made, or, for one it threw for, that span's place
// in its tree. A span that is not ours (an external span from a parent process) goes to the store as it is.
const parentForStore = (span: Tracer.AnySpan): Option.Option<Tracer.AnySpan> =>
  span instanceof Guarded
    ? Given.$match(span.given, {
        Made: ({ span }) => Option.some(span),
        Dropped: ({ parent }) => parent,
      })
    : Option.some(span);

// A link to a span the store threw for is left out: the store has no span to point at, and its parent is another span.
const linksForStore = (links: ReadonlyArray<Tracer.SpanLink>): Array<Tracer.SpanLink> =>
  links.flatMap((link) => {
    if (!(link.span instanceof Guarded)) {
      return [link];
    }

    return Given.$match(link.span.given, {
      Made: ({ span }) => [{ ...link, span }],
      Dropped: () => [],
    });
  });

/** The store's tracer, guarded: a throw as it makes a span drops that span, and a throw in a call on a span drops that call. The run goes on as it would with no store. */
export const guard = (store: Tracer.Tracer): Tracer.Tracer =>
  Tracer.make({
    span(options) {
      const parent = Option.flatMap(options.parent, parentForStore);

      try {
        const span = store.span({ ...options, parent, links: linksForStore(options.links) });

        // The ids and the sampling are read here, inside the same `try`: a getter that throws is a span the store could not make.
        return new Guarded(
          options,
          Given.Made({ span, spanId: span.spanId, traceId: span.traceId, sampled: span.sampled }),
        );
      } catch {
        // Dropped on purpose: this span is not sent, and its children go to its parent's place in the store's tree.
        return new Guarded(options, Given.Dropped({ parent }));
      }
    },
    // Not guarded: Effect runs every step of the fiber inside it, so a catch here could not tell the store's throw from
    // the run's own, and running the step again would run it twice.
    context: store.context,
  });

/**
 * Builds the store's Layer in a scope of its own, runs `run` with only the tracer it gives, then closes the scope.
 *
 * **Details**
 *
 * A build that fails or dies gives no tracer and prints nothing, and a closing step that fails or dies is dropped. The run gets the tracer guarded: a throw from it drops that span or that call, and the run goes on as it would with no store. The rest of what the Layer gives, such as a `Console`, never reaches the run: a store is a place for spans only.
 */
export const around = <A, R>(
  layer: Option.Option<StoreLayer>,
  run: Effect.Effect<A, never, R>,
): Effect.Effect<A, never, R | NodeServices> =>
  Option.match(layer, {
    onNone: () => run,
    onSome: (found) =>
      Effect.acquireUseRelease(
        Scope.make(),
        (scope) =>
          Effect.flatMap(tracer(found, scope), (given) =>
            Option.match(given, {
              onNone: () => run,
              onSome: (each) => Effect.withTracer(run, guard(each)),
            }),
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
