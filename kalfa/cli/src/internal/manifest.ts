/**
 * The fields of a `package.json` that `kalfa` reads, and the rules for them.
 *
 * **Details**
 *
 * A key `kalfa` does not read is left alone, in the manifest and in its `kalfa` field, so an older `kalfa` does not refuse a newer package.
 */
import { Array as Arr, Effect, Option, Order, Predicate, Schema } from "effect";

import { Refused } from "./failure.ts";

/** `.`, or `./` and parts that are not empty, `.` or `..`: a path that stays inside the package. */
const Subpath = Schema.String.check(Schema.isPattern(/^\.(?:\/(?!\.\.?(?:\/|$))[^/]+)*$/));

const Dependencies = Schema.optionalKey(Schema.Record(Schema.String, Schema.String));

/** The fields `kalfa` reads of a manifest, as JSON text. Its own `kalfa` field is checked apart, to say which part is off. */
const Manifest = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Dependencies,
    devDependencies: Dependencies,
    optionalDependencies: Dependencies,
    kalfa: Schema.optionalKey(Schema.Unknown),
  }),
);

type Manifest = typeof Manifest.Type;

// Each part of the `kalfa` field is decoded apart, so a refusal names the part that is off.
const Cli = Schema.Struct({ cli: Schema.optionalKey(Subpath) });

const Spans = Schema.Struct({ spans: Schema.optionalKey(Subpath) });

/** A manifest read from its text. `name` is the package it belongs to, and none for the repo's own. */
export const read = (text: string, name?: string): Effect.Effect<Manifest, Refused> =>
  Schema.decodeUnknownEffect(Manifest)(text).pipe(
    Effect.mapError(
      () => new Refused({ reason: "bad-manifest", packages: name === undefined ? [] : [name] }),
    ),
  );

/**
 * The subpath of each part of a package's `kalfa` field that it has: `cli` names its subcommand's entry and `spans` its store's. A part that is not a path inside the package refuses the start.
 */
export const fields = (
  manifest: Manifest,
  name: string,
): Effect.Effect<
  { readonly cli: Option.Option<string>; readonly spans: Option.Option<string> },
  Refused
> => {
  const none = { cli: Option.none<string>(), spans: Option.none<string>() };

  if (manifest.kalfa === undefined) {
    return Effect.succeed(none);
  }

  const kalfa = manifest.kalfa;

  return Predicate.isObject(kalfa)
    ? Effect.gen(function* () {
        const cli = yield* Schema.decodeUnknownEffect(Cli)(kalfa).pipe(
          Effect.map((part) => Option.fromUndefinedOr(part.cli)),
          Effect.mapError(
            () => new Refused({ reason: "bad-field", packages: [name], field: "cli" }),
          ),
        );

        const spans = yield* Schema.decodeUnknownEffect(Spans)(kalfa).pipe(
          Effect.map((part) => Option.fromUndefinedOr(part.spans)),
          Effect.mapError(
            () => new Refused({ reason: "bad-field", packages: [name], field: "spans" }),
          ),
        );

        return { cli, spans };
      })
    : Effect.fail(new Refused({ reason: "bad-field", packages: [name] }));
};

/** The direct dependencies of a manifest: each name once, sorted, and whether every list that holds it is `optionalDependencies`. */
export const direct = (
  manifest: Manifest,
): ReadonlyArray<{ readonly name: string; readonly optional: boolean }> => {
  const required = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]);

  const optional = Object.keys(manifest.optionalDependencies ?? {});

  return Arr.sort(Arr.dedupe([...required, ...optional]), Order.String).map((name) => ({
    name,
    optional: !required.has(name),
  }));
};

/** The specifier that Node's resolve takes for a package and the subpath its field names: `.` is the package itself. */
export const specifier = (name: string, subpath: string): string =>
  subpath === "." ? name : `${name}/${subpath.slice(2)}`;
