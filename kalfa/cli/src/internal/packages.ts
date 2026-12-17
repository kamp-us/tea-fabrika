/**
 * The one seam to Node's module system: the nearest package's manifest, the manifest of an installed package, the module of an entry point, and the copy of `@kalfa/cli` the repo installed.
 *
 * **Details**
 *
 * A package is looked for from the nearest package's own folder, never from where `kalfa` is installed, so it finds the packages the repo depends on. The laws run on a stand-in of this service held in memory.
 */
import { createRequire, findPackageJSON } from "node:module"; // edge: Node's own resolve is the only way to find a package as Node itself would, and it is a synchronous call

import { Context, Effect, FileSystem, Layer, Option, Path, Predicate, Schema } from "effect";

import { folderOf, kalfaBin } from "./copy.ts";
import { Refused } from "./failure.ts";
import { find, type Found } from "./folders.ts";

/** An installed copy of `@kalfa/cli`: its real folder, and the `kalfa` bin its manifest names, as a real path. */
interface Installed {
  readonly folder: string;
  readonly bin: Option.Option<string>;
}

/**
 * What `kalfa` asks of the repo it runs in.
 *
 * @category services
 */
export class Packages extends Context.Service<
  Packages,
  {
    /** The repo's root, the folder `kalfa` was run in and the nearest package: decided once by `kalfa`. */
    readonly folders: Found;
    /** `<package>/package.json`, as text: the nearest package's own manifest. */
    readonly nearest: Effect.Effect<string, Refused>;
    /** The copy of `@kalfa/cli` Node finds from the nearest package, as its real folder and bin; none when there is none. */
    readonly copy: Effect.Effect<Option.Option<Installed>>;
    /** The `package.json` text of an installed package, found from the nearest package's folder; none when it is not installed. */
    readonly manifest: (name: string) => Effect.Effect<Option.Option<string>, Refused>;
    /** The exports of the module a specifier resolves to, found from the nearest package's folder; `Unloaded` when Node refuses it. */
    readonly load: (
      pkg: string,
      specifier: string,
    ) => Effect.Effect<Record<string, unknown>, Unloaded>;
  }
>()("@kalfa/cli/Packages") {}

/**
 * A module that Node could not give: its resolve refused the specifier, or it threw as it loaded. It knows no field and no subpath, which `kalfa` adds when it turns this into a `Refused`.
 *
 * @category errors
 */
export class Unloaded extends Schema.TaggedError<Unloaded, { readonly brand: unique symbol }>()(
  "Unloaded",
  {
    reason: Schema.Literals(["not-exported", "load"]),
  },
) {}

// The `code` Node puts on an error it throws, such as `ERR_PACKAGE_PATH_NOT_EXPORTED`.
const errorCode = (cause: unknown): string | undefined =>
  Predicate.hasProperty(cause, "code") && Predicate.isString(cause.code) ? cause.code : undefined;

/** Imports the module at a URL: a module that throws as it loads is `load`. */
const imported = (href: string): Effect.Effect<Record<string, unknown>, Unloaded> =>
  // oxlint-disable-next-line fabrika/no-promises -- edge: a package named at run time is loaded only by import(), which answers a Promise
  Effect.tryPromise({ try: () => import(href), catch: () => new Unloaded({ reason: "load" }) });

/** What a copy's manifest says of its bin: `bin` as text, or a table that has `kalfa`. */
const Bins = Schema.Struct({
  bin: Schema.optionalKey(
    Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.Unknown)]),
  ),
});

/**
 * `Packages` on Node, for a run in `here`: the folders found from it, files read through the file system, packages found with `findPackageJSON` and `createRequire`, modules loaded with `import()`.
 *
 * **Details**
 *
 * A run in a folder with no package above it is still given the layer: its `nearest` fails with the refusal, which the run reports as it reports any, and it has no copy to look for.
 *
 * @category layers
 */
export const layerNode = (
  here: string,
): Layer.Layer<Packages, never, FileSystem.FileSystem | Path.Path> =>
  Layer.effect(
    Packages,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const located = yield* Effect.result(find(here));
      const folders: Found =
        located._tag === "Success" ? located.success : { root: here, here, package: here };
      const file = path.join(folders.package, "package.json");
      const require = createRequire(file);

      const manifest = (name: string) =>
        Effect.try({ try: () => findPackageJSON(name, file), catch: errorCode }).pipe(
          Effect.map(Option.fromUndefinedOr),
          Effect.catchIf(
            (code) => code === "ERR_MODULE_NOT_FOUND",
            () => Effect.succeed(Option.none<string>()),
          ),
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeed(Option.none<string>()),
              onSome: (found) => Effect.asSome(fs.readFileString(found)),
            }),
          ),
          Effect.mapError(() => new Refused({ reason: "bad-manifest", packages: [name] })),
        );

      // The copy of this package that a person's `node_modules` holds, found as Node resolves it: never through `NODE_PATH`.
      const copy: Effect.Effect<Option.Option<Installed>> =
        located._tag === "Failure"
          ? Effect.succeed(Option.none())
          : Effect.gen(function* () {
              const found = yield* Effect.try({
                try: () => findPackageJSON("@kalfa/cli", file),
                catch: errorCode,
              });
              const manifestFile = yield* Effect.fromOption(Option.fromUndefinedOr(found));
              const folder = yield* folderOf(manifestFile);
              const text = yield* fs.readFileString(manifestFile);
              const named = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Bins))(text);

              return Option.some({
                folder,
                bin: Option.map(kalfaBin(named.bin), (relative) => path.resolve(folder, relative)),
              });
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
              Effect.orElseSucceed(() => Option.none<Installed>()),
            );

      const load = (_pkg: string, specifier: string) =>
        Effect.try({ try: () => require.resolve(specifier), catch: errorCode }).pipe(
          Effect.mapError(
            (code) =>
              new Unloaded({
                reason: code === "ERR_PACKAGE_PATH_NOT_EXPORTED" ? "not-exported" : "load",
              }),
          ),
          Effect.flatMap((resolved) =>
            path.toFileUrl(resolved).pipe(
              Effect.mapError(() => new Unloaded({ reason: "load" })),
              Effect.flatMap((url) => imported(url.href)),
            ),
          ),
        );

      return Packages.of({
        folders,
        nearest: Effect.mapError(
          fs.readFileString(file),
          () => new Refused({ reason: "no-manifest", packages: [] }),
        ),
        copy,
        manifest,
        load,
      });
    }),
  );
