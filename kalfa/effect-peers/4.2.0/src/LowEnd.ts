/**
 * The check that kalfa's effect range holds together: the build pin, the peer ranges, the low-end catalog and the
 * low-end folder agree. Pure: the repo test reads the files and calls `check`, and the laws call it on generated
 * workspaces.
 *
 * Words, as the workspace file's comments use them:
 * - **Build pin:** the exact effect the repo installs and builds with (`catalog.effect`), the top end of the range kalfa
 *   publishes.
 * - **Low end:** the `.0` of the build pin's minor, the bottom of that range, installed only by
 *   `kalfa/effect-peers/<X.Y.0>`.
 * - **Peer range:** the range a published package asks of a peer, from `catalogs.peers`.
 * - **Drift:** one way the pin, the ranges, the low end and the folder disagree.
 *
 * Why these rules: a published kalfa package asks for `^X.Y.0` of effect, as Effect's own packages do, and a user may
 * install anything in that range. The repo builds on the pin, the top end, so a test that passes only there would ship
 * a broken low end. The folder runs the publish-bound packages' tests on the low end, and the rules keep it pointed at
 * the bottom of the range the packages ask for, so a minor bump that leaves one of them behind fails here.
 */
import { Schema } from "effect";

/** A `X.Y.Z` version. */
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/u;

const LISTS = ["dependencies", "devDependencies", "peerDependencies"] as const;

/** The three names the low-end catalog installs and the run loads from the folder. */
const LOW_END_NAMES = ["effect", "@effect/vitest", "@effect/platform-node"] as const;

/** What the check reads: the workspace file's parts, the folders under kalfa/effect-peers, what @effect/vitest at the
 *  low end says it accepts of vitest, and every workspace manifest's dependency lists. */
export const Inputs = Schema.Struct({
  catalog: Schema.Record(Schema.String, Schema.String),
  catalogs: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
  overrides: Schema.Record(Schema.String, Schema.String),
  /** `patchedDependencies` keys, as `effect@4.1.3`. */
  patched: Schema.Array(Schema.String),
  /** The folder names under kalfa/effect-peers. */
  folders: Schema.Array(Schema.String),
  /** The packages the low-end run tests. */
  listed: Schema.Array(Schema.String),
  /** @effect/vitest's own vitest range at the low end, as `>=5.0.0 <6.0.0`. */
  declaredVitest: Schema.String,
  manifests: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      folder: Schema.String,
      specs: Schema.Array(
        Schema.Struct({
          list: Schema.Literals(LISTS),
          dependency: Schema.String,
          spec: Schema.String,
        }),
      ),
    }),
  ),
});
export type Inputs = typeof Inputs.Type;

/** One way the pin, the ranges, the low end and the folder disagree. */
export const Drift = Schema.Union([
  /** Not exactly one folder under kalfa/effect-peers, or its one folder is not named `X.Y.0`. */
  Schema.TaggedStruct("NotOneLowEnd", { folders: Schema.Array(Schema.String) }),
  /** The pin's `X.Y` is not the folder's. */
  Schema.TaggedStruct("PinOffLowEnd", { pin: Schema.String, lowEnd: Schema.String }),
  /** A `peers` range for effect or @effect/vitest is not exactly `^X.Y.0`. */
  Schema.TaggedStruct("RangeOffLowEnd", {
    dependency: Schema.String,
    range: Schema.String,
    lowEnd: Schema.String,
  }),
  /** The low-end catalog holds one of the three names at another version, or not at all. */
  Schema.TaggedStruct("LowEndCatalogOff", {
    dependency: Schema.String,
    version: Schema.String,
    lowEnd: Schema.String,
  }),
  /** An `@effect/*` in `catalog` or `overrides` is not at the pin. */
  Schema.TaggedStruct("SiblingOffPin", {
    dependency: Schema.String,
    version: Schema.String,
    pin: Schema.String,
  }),
  /** `peers.vitest`'s lower bound is not the one @effect/vitest at the low end declares. */
  Schema.TaggedStruct("VitestRangeOff", { range: Schema.String, declared: Schema.String }),
  /** A patch on an effect-family package at the low end: the low end is what a user installs, unpatched. */
  Schema.TaggedStruct("LowEndPatched", { key: Schema.String }),
  /** A package peers effect from `catalog:peers` and the low-end run does not test it. */
  Schema.TaggedStruct("PeerNotRunAtLowEnd", { name: Schema.String }),
  /** An effect-family spec that is not from a catalog: a second copy of effect. */
  Schema.TaggedStruct("PinnedOutsideCatalog", {
    name: Schema.String,
    dependency: Schema.String,
    spec: Schema.String,
  }),
]);
export type Drift = typeof Drift.Type;

/** `effect` and every `@effect/*` but `@effect/tsgo`, which has its own repository and versions. */
const isEffectFamily = (name: string) =>
  name === "effect" || (name.startsWith("@effect/") && name !== "@effect/tsgo");

/** The `X.Y` of a version, or undefined when it is not `X.Y.Z`. */
const minorOf = (version: string) => {
  const match = VERSION.exec(version);

  return match === null ? undefined : `${match[1]}.${match[2]}`;
};

/** A range's lower bound: `^5.0.0`, `~5.0.0`, `>=5.0.0 <6.0.0` and `5.0.0` all give `5.0.0`. */
const lowerBound = (range: string) =>
  /^(?:\^|~|>=)?(\d+\.\d+\.\d+)(?:\s|$)/u.exec(range.trim())?.[1];

/** The low end the folders name, or undefined when there is not exactly one folder named `X.Y.0`. */
const lowEndOf = (folders: ReadonlyArray<string>) => {
  const [only] = folders;

  return folders.length === 1 && only !== undefined && VERSION.exec(only)?.[3] === "0"
    ? only
    : undefined;
};

/** Every drift, in the order `Drift` lists them; an empty array when all agree. */
export const check = (inputs: Inputs): ReadonlyArray<Drift> => {
  const pin = inputs.catalog.effect ?? "";
  const lowEnd = lowEndOf(inputs.folders);
  const peers = inputs.catalogs.peers ?? {};
  const drifts: Array<Drift> = [];

  if (lowEnd === undefined) {
    drifts.push({ _tag: "NotOneLowEnd", folders: inputs.folders });
  } else {
    if (minorOf(pin) !== minorOf(lowEnd)) {
      drifts.push({ _tag: "PinOffLowEnd", pin, lowEnd });
    }

    for (const dependency of ["effect", "@effect/vitest"]) {
      const range = peers[dependency] ?? "";

      if (range !== `^${lowEnd}`) {
        drifts.push({ _tag: "RangeOffLowEnd", dependency, range, lowEnd });
      }
    }

    const catalog = inputs.catalogs[`effect-${lowEnd}`] ?? {};

    for (const dependency of LOW_END_NAMES) {
      const version = catalog[dependency] ?? "";

      if (version !== lowEnd) {
        drifts.push({ _tag: "LowEndCatalogOff", dependency, version, lowEnd });
      }
    }
  }

  for (const entries of [inputs.catalog, inputs.overrides]) {
    for (const [dependency, version] of Object.entries(entries)) {
      if (dependency !== "effect" && isEffectFamily(dependency) && version !== pin) {
        drifts.push({ _tag: "SiblingOffPin", dependency, version, pin });
      }
    }
  }

  const range = peers.vitest ?? "";
  const declared = lowerBound(inputs.declaredVitest);

  if (declared === undefined || lowerBound(range) !== declared) {
    drifts.push({ _tag: "VitestRangeOff", range, declared: inputs.declaredVitest });
  }

  if (lowEnd !== undefined) {
    for (const key of inputs.patched) {
      const at = key.lastIndexOf("@");

      if (at > 0 && isEffectFamily(key.slice(0, at)) && key.slice(at + 1) === lowEnd) {
        drifts.push({ _tag: "LowEndPatched", key });
      }
    }
  }

  for (const { name, specs } of inputs.manifests) {
    const peersEffect = specs.some(
      (s) =>
        s.list === "peerDependencies" && s.dependency === "effect" && s.spec === "catalog:peers",
    );

    if (peersEffect && !inputs.listed.includes(name)) {
      drifts.push({ _tag: "PeerNotRunAtLowEnd", name });
    }
  }

  for (const { name, specs } of inputs.manifests) {
    for (const { dependency, spec } of specs) {
      if (isEffectFamily(dependency) && !spec.startsWith("catalog:")) {
        drifts.push({ _tag: "PinnedOutsideCatalog", name, dependency, spec });
      }
    }
  }

  return drifts;
};
