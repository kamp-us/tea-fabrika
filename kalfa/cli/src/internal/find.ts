/**
 * What the nearest package's direct dependencies say in their manifests (`list`), and `cli.find`: which of them give a subcommand.
 *
 * **Details**
 *
 * No package's code runs here, and no dependency's own dependencies are read. The manifests are read once, before the run's tracer is known, since the store that gives the tracer is named in one of them.
 */
import type { Exit } from "effect";
import { Array as Arr, Effect, Option } from "effect";

import { Refused } from "./failure.ts";
import * as Manifest from "./manifest.ts";
import { Packages } from "./packages.ts";

/** A direct dependency as its manifest says: its name, and the subpath of each `kalfa` part it has. */
export interface Listed {
  readonly name: string;
  readonly cli: Option.Option<string>;
  readonly spans: Option.Option<string>;
}

/** A direct dependency that is a subcommand: its name and the subpath its `kalfa.cli` field names. */
export interface Found {
  readonly name: string;
  readonly cli: string;
}

// A dependency that is not installed stops the start, unless the repo lists it only as optional, which a package manager may leave out on purpose.
const read = Effect.fnUntraced(function* (
  packages: Packages["Service"],
  name: string,
  optional: boolean,
) {
  const text = yield* packages.manifest(name);

  if (Option.isNone(text)) {
    return optional
      ? Option.none()
      : yield* new Refused({ reason: "not-installed", packages: [name] });
  }

  const manifest = yield* Manifest.read(text.value, name);

  return Option.some({ name, ...(yield* Manifest.fields(manifest, name)) } satisfies Listed);
});

/** Every direct dependency of the nearest package's manifest that is installed, by name, read from manifests alone. It makes no span: the tracer is not known yet. */
export const list: Effect.Effect<ReadonlyArray<Listed>, Refused, Packages> = Effect.gen(
  function* () {
    const packages = yield* Packages;
    const root = yield* Effect.flatMap(packages.nearest, (text) => Manifest.read(text));

    const listed = yield* Effect.forEach(
      Manifest.direct(root),
      ({ name, optional }) => read(packages, name, optional),
      {
        concurrency: "unbounded",
      },
    );

    return Arr.getSomes(listed);
  },
);

/** `cli.find`: the direct dependencies that have `kalfa.cli`, from what `list` read, or the refusal that read ended with. */
export const find: (
  listed: Exit.Exit<ReadonlyArray<Listed>, Refused>,
) => Effect.Effect<ReadonlyArray<Found>, Refused> = Effect.fn("cli.find")(function* (
  listed: Exit.Exit<ReadonlyArray<Listed>, Refused>,
) {
  const all = yield* listed;

  return Arr.getSomes(
    all.map(({ name, cli }) => Option.map(cli, (subpath): Found => ({ name, cli: subpath }))),
  );
});
