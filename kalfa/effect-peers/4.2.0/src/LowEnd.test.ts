// LE1 to LE10 (ticket 3197): the check that the build pin, the peer ranges, the low-end catalog and this folder
// agree, on generated workspaces. Each class starts from an agreeing workspace and breaks exactly one rule, so it
// passes every other rule and reaches the one it is for: the check answers that one drift and nothing else.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import * as fc from "fast-check";

import { check, type Drift, type Inputs } from "./LowEnd.ts";

const runs = { numRuns: runsFor({ fast: 100, full: 1000 }) };

type Manifest = Inputs["manifests"][number];

type Spec = Manifest["specs"][number];

/** The effect family's names a workspace may hold, `@effect/tsgo` aside. */
const SIBLINGS = [
  "@effect/vitest",
  "@effect/platform-node",
  "@effect/platform-browser",
  "@effect/sql-d1",
] as const;

const LOW_END_NAMES = ["effect", "@effect/vitest", "@effect/platform-node"] as const;

const LISTS = ["dependencies", "devDependencies", "peerDependencies"] as const;

/** A name outside the effect family. */
const unrelated = fc
  .stringMatching(/^[a-z][a-z0-9-]{0,8}$/u)
  .filter((name) => name !== "effect")
  .chain((name) => fc.constantFrom(name, `@scope/${name}`));

const version = fc
  .tuple(fc.nat({ max: 9 }), fc.nat({ max: 20 }), fc.nat({ max: 20 }))
  .map(([a, b, c]) => `${a}.${b}.${c}`);

/** The pin's minor, as `X.Y`, and the folder and pin it gives. */
interface Minor {
  readonly major: number;
  readonly minor: number;
}

const minorOf = fc.record({
  major: fc.integer({ min: 1, max: 9 }),
  minor: fc.integer({ min: 0, max: 20 }),
});

const lowEndOf = ({ major, minor }: Minor) => `${major}.${minor}.0`;

/** (a) An agreeing workspace, and the minor and vitest major it was built on. */
const agreeing = fc
  .record({
    at: minorOf,
    patch: fc.nat({ max: 20 }),
    vitest: fc.integer({ min: 1, max: 9 }),
    tsgo: version,
    catalogSiblings: fc.subarray(SIBLINGS.slice(2)),
    overrideSiblings: fc.subarray([...SIBLINGS], { minLength: 1 }),
    tsgoInOverrides: fc.boolean(),
    unrelatedCatalog: fc.dictionary(unrelated, fc.string({ maxLength: 12 }), { maxKeys: 5 }),
    unrelatedOverrides: fc.dictionary(unrelated, fc.string({ maxLength: 12 }), { maxKeys: 3 }),
    otherCatalogs: fc.dictionary(
      fc
        .stringMatching(/^[a-z][a-z0-9-]{0,8}$/u)
        .filter((name) => name !== "peers" && !name.startsWith("effect-")),
      fc.dictionary(fc.oneof(unrelated, fc.constantFrom(...LOW_END_NAMES)), version, {
        maxKeys: 4,
      }),
      { maxKeys: 3 },
    ),
    patches: fc.array(
      fc.record({
        name: fc.oneof(unrelated, fc.constantFrom(...LOW_END_NAMES, ...SIBLINGS)),
        version: fc.tuple(fc.nat({ max: 9 }), fc.nat({ max: 20 }), fc.integer({ min: 1, max: 20 })),
      }),
      { maxLength: 4 },
    ),
    manifests: fc.uniqueArray(
      fc.record({
        name: fc.stringMatching(/^@[a-z]{1,6}\/[a-z][a-z0-9-]{0,8}$/u),
        folder: fc.stringMatching(/^[a-z]{1,6}\/[a-z][a-z0-9-]{0,8}$/u),
        specs: fc.uniqueArray(
          fc.record({
            list: fc.constantFrom(...LISTS),
            dependency: fc.oneof(
              fc.constantFrom(...LOW_END_NAMES, ...SIBLINGS, "@effect/tsgo"),
              unrelated,
            ),
            form: fc.constantFrom(
              "catalog:",
              "catalog:old",
              "catalog:peers",
              "catalog:effect-X.Y.0",
            ),
          }),
          { selector: (s) => `${s.list} ${s.dependency}`, maxLength: 6 },
        ),
        peers: fc.boolean(),
      }),
      { selector: (m) => m.name, maxLength: 5 },
    ),
    // Names in the run's list that no manifest holds: an extra name is no drift.
    extraListed: fc.uniqueArray(fc.stringMatching(/^@[a-z]{1,6}\/[a-z][a-z0-9-]{0,8}$/u), {
      maxLength: 3,
    }),
  })
  .map((d) => {
    const lowEnd = lowEndOf(d.at);
    const pin = `${d.at.major}.${d.at.minor}.${d.patch}`;

    const at = (names: ReadonlyArray<string>, value: string) =>
      Object.fromEntries(names.map((name) => [name, value]));

    const manifests: Array<Manifest> = d.manifests.map((m) => ({
      name: m.name,
      folder: m.folder,
      specs: [
        ...m.specs
          .filter((s) => !(m.peers && s.list === "peerDependencies" && s.dependency === "effect"))
          .map((s): Spec => ({
            list: s.list,
            dependency: s.dependency,
            spec: s.form === "catalog:effect-X.Y.0" ? `catalog:effect-${lowEnd}` : s.form,
          })),
        ...(m.peers
          ? [{ list: "peerDependencies", dependency: "effect", spec: "catalog:peers" } as const]
          : []),
      ],
    }));

    const inputs: Inputs = {
      catalog: {
        ...d.unrelatedCatalog,
        effect: pin,
        ...at(["@effect/vitest", "@effect/platform-node", ...d.catalogSiblings], pin),
        "@effect/tsgo": d.tsgo,
      },
      catalogs: {
        ...d.otherCatalogs,
        peers: { effect: `^${lowEnd}`, "@effect/vitest": `^${lowEnd}`, vitest: `^${d.vitest}.0.0` },
        [`effect-${lowEnd}`]: at(LOW_END_NAMES, lowEnd),
      },
      overrides: {
        ...d.unrelatedOverrides,
        ...at(d.overrideSiblings, pin),
        ...(d.tsgoInOverrides ? { "@effect/tsgo": d.tsgo } : {}),
      },
      // A patch at the low end of the family is what LE8 plants, so the agreeing workspace patches another version.
      patched: d.patches.map(({ name, version: [a, b, c] }) => `${name}@${a}.${b}.${c}`),
      folders: [lowEnd],
      listed: [
        ...manifests.filter((m) => m.specs.some(peersEffect)).map((m) => m.name),
        ...d.extraListed,
      ],
      declaredVitest: `>=${d.vitest}.0.0 <${d.vitest + 1}.0.0`,
      manifests,
    };

    return { inputs, at: d.at, lowEnd, pin, vitest: d.vitest };
  });

type Workspace = typeof agreeing extends fc.Arbitrary<infer A> ? A : never;

const drifts = (inputs: Inputs): ReadonlyArray<Drift> => check(inputs);

describe("the low end agrees with the build pin", () => {
  it("LE1: an agreeing workspace has no drift, whatever the pin's patch number and whatever else the catalogs hold", () => {
    fc.assert(
      fc.property(agreeing, ({ inputs }) => {
        expect(drifts(inputs)).toEqual([]);
      }),
      runs,
    );
  });

  it("LE2: a pin on another minor or major than the folder is PinOffLowEnd", () => {
    // (b) The pin and every sibling move together, so only the folder disagrees.
    const moved = fc
      .record({
        ws: agreeing,
        part: fc.constantFrom("major", "minor"),
        by: fc.integer({ min: 1, max: 3 }),
        up: fc.boolean(),
      })
      .filter(({ ws, part, by, up }) => up || ws.at[part] - by >= (part === "major" ? 1 : 0))
      .map(({ ws, part, by, up }) => {
        const at = { ...ws.at, [part]: ws.at[part] + (up ? by : -by) };
        const pin = `${at.major}.${at.minor}.${ws.pin.split(".")[2]}`;
        const repin = (record: Record<string, string>) =>
          Object.fromEntries(
            Object.entries(record).map(([k, v]) => [
              k,
              v === ws.pin && (k === "effect" || isSibling(k)) ? pin : v,
            ]),
          );

        return {
          ws,
          pin,
          inputs: {
            ...ws.inputs,
            catalog: repin(ws.inputs.catalog),
            overrides: repin(ws.inputs.overrides),
          },
        };
      });

    fc.assert(
      fc.property(moved, ({ ws, pin, inputs }) => {
        expect(drifts(inputs)).toEqual([{ _tag: "PinOffLowEnd", pin, lowEnd: ws.lowEnd }]);
      }),
      runs,
    );
  });

  it("LE3: a peers range for effect or @effect/vitest that is not exactly ^X.Y.0 is RangeOffLowEnd, naming the dependency", () => {
    // (c) and (e): one of the two ranges drawn off, the other right.
    const off = fc
      .record({
        ws: agreeing,
        dependency: fc.constantFrom("effect", "@effect/vitest"),
        shape: fc.constantFrom("~", "^patch", "exact", ">=", "^previous"),
      })
      .map(({ ws, dependency, shape }) => {
        const { major, minor } = ws.at;
        const previous = minor > 0 ? `${major}.${minor - 1}.0` : `${major - 1}.0.0`;
        const range = {
          "~": `~${ws.lowEnd}`,
          "^patch": `^${major}.${minor}.1`,
          exact: ws.lowEnd,
          ">=": `>=${ws.lowEnd}`,
          "^previous": `^${previous}`,
        }[shape];

        return { ws, dependency, range };
      });

    fc.assert(
      fc.property(off, ({ ws, dependency, range }) => {
        const inputs = withCatalog(ws.inputs, "peers", { [dependency]: range });

        expect(drifts(inputs)).toEqual([
          { _tag: "RangeOffLowEnd", dependency, range, lowEnd: ws.lowEnd },
        ]);
      }),
      runs,
    );
  });

  it("LE4: a low-end catalog entry off the folder's version is LowEndCatalogOff, for each of the three names", () => {
    // (d) One of the three names at another version, or missing.
    const off = fc.record({
      ws: agreeing,
      dependency: fc.constantFrom(...LOW_END_NAMES),
      to: fc.option(version, { nil: undefined }),
    });

    fc.assert(
      fc.property(
        off.filter(({ ws, to }) => to !== ws.lowEnd),
        ({ ws, dependency, to }) => {
          const name = `effect-${ws.lowEnd}`;
          const entries = { ...ws.inputs.catalogs[name] };

          if (to === undefined) {
            delete entries[dependency];
          } else {
            entries[dependency] = to;
          }

          const inputs = { ...ws.inputs, catalogs: { ...ws.inputs.catalogs, [name]: entries } };

          expect(drifts(inputs)).toEqual([
            { _tag: "LowEndCatalogOff", dependency, version: to ?? "", lowEnd: ws.lowEnd },
          ]);
        },
      ),
      runs,
    );
  });

  it("LE5: an @effect/* sibling off the pin, in catalog or overrides, is SiblingOffPin; @effect/tsgo at any version is not", () => {
    // (f) One sibling the workspace holds, in the map drawn, at another version: any version, another patch of the pin's own minor, or the low
    // end when the pin is past it, the drift a patch bump that leaves a sibling behind makes. (a) already holds tsgo off the pin.
    const off = fc
      .record({
        ws: agreeing,
        where: fc.constantFrom("catalog", "overrides"),
        pick: fc.nat(),
        to: fc.oneof(
          fc.constant({ kind: "low end" as const }),
          fc.nat({ max: 20 }).map((patch) => ({ kind: "same minor" as const, patch })),
          version.map((any) => ({ kind: "any" as const, any })),
        ),
      })
      .map(({ ws, where, pick, to }) => {
        const names = Object.keys(ws.inputs[where]).filter(isSibling);
        const version =
          to.kind === "low end"
            ? ws.lowEnd
            : to.kind === "same minor"
              ? `${ws.at.major}.${ws.at.minor}.${to.patch}`
              : to.any;

        return { ws, where, dependency: names[pick % names.length]!, to: version };
      })
      .filter(({ ws, to }) => to !== ws.pin);

    fc.assert(
      fc.property(off, ({ ws, where, dependency, to }) => {
        const inputs = { ...ws.inputs, [where]: { ...ws.inputs[where], [dependency]: to } };

        expect(drifts(inputs)).toEqual([
          { _tag: "SiblingOffPin", dependency, version: to, pin: ws.pin },
        ]);
      }),
      runs,
    );
  });

  it("LE6: zero low-end folders, two or more, or one not named X.Y.0 is NotOneLowEnd", () => {
    // (g) The folder list replaced; the folder that agrees may be among two or three.
    const folders = (ws: Workspace) =>
      fc.oneof(
        fc.constant([]),
        fc
          .uniqueArray(fc.oneof(fc.constant(ws.lowEnd), minorOf.map(lowEndOf)), {
            minLength: 2,
            maxLength: 3,
          })
          .chain((list) => fc.shuffledSubarray(list, { minLength: list.length })),
        fc.integer({ min: 1, max: 20 }).map((patch) => [`${ws.at.major}.${ws.at.minor}.${patch}`]),
      );

    fc.assert(
      fc.property(
        agreeing.chain((ws) => folders(ws).map((list) => ({ ws, list }))),
        ({ ws, list }) => {
          expect(drifts({ ...ws.inputs, folders: list })).toEqual([
            { _tag: "NotOneLowEnd", folders: list },
          ]);
        },
      ),
      runs,
    );
  });

  it("LE7: a peers.vitest whose lower bound is not @effect/vitest's declared one is VitestRangeOff", () => {
    // (h) The lower bound a major below or above, or a minor above.
    const off = fc
      .record({ ws: agreeing, shape: fc.constantFrom("major-", "minor+", "major+") })
      .map(({ ws, shape }) => ({
        ws,
        range: {
          "major-": `^${ws.vitest - 1}.0.0`,
          "minor+": `^${ws.vitest}.1.0`,
          "major+": `^${ws.vitest + 1}.0.0`,
        }[shape],
      }));

    fc.assert(
      fc.property(off, ({ ws, range }) => {
        const inputs = withCatalog(ws.inputs, "peers", { vitest: range });

        expect(drifts(inputs)).toEqual([
          { _tag: "VitestRangeOff", range, declared: ws.inputs.declaredVitest },
        ]);
      }),
      runs,
    );
  });

  it("LE8: a patch on an effect-family package at the low-end version is LowEndPatched; at another version it is not", () => {
    // (i) One patch key at the low end, for a family name drawn, and beside it a family patch on the low end's own minor at a later patch, which
    // stays quiet. (a) already holds family patches at other versions.
    const patched = fc.record({
      ws: agreeing,
      name: fc.constantFrom(...LOW_END_NAMES, ...SIBLINGS),
      quiet: fc.constantFrom(...LOW_END_NAMES, ...SIBLINGS),
      later: fc.integer({ min: 1, max: 20 }),
      at: fc.nat(),
      quietAt: fc.nat(),
    });

    fc.assert(
      fc.property(patched, ({ ws, name, quiet, later, at, quietAt }) => {
        const key = `${name}@${ws.lowEnd}`;
        const list = [...ws.inputs.patched];
        list.splice(
          quietAt % (list.length + 1),
          0,
          `${quiet}@${ws.at.major}.${ws.at.minor}.${later}`,
        );
        list.splice(at % (list.length + 1), 0, key);

        expect(drifts({ ...ws.inputs, patched: list })).toEqual([{ _tag: "LowEndPatched", key }]);
      }),
      runs,
    );
  });

  it("LE9: a package peering effect from catalog:peers and absent from the run is PeerNotRunAtLowEnd", () => {
    // (j) One more manifest that peers effect from `catalog:peers`, left out of the run's list.
    const extra = agreeing.chain((ws) =>
      fc
        .record({
          name: fc
            .stringMatching(/^@[a-z]{1,6}\/[a-z][a-z0-9-]{0,8}$/u)
            .filter(
              (name) =>
                !ws.inputs.listed.includes(name) &&
                !ws.inputs.manifests.some((m) => m.name === name),
            ),
          list: fc.uniqueArray(fc.constantFrom(...LISTS)),
        })
        .map(({ name, list }) => ({
          ws,
          name,
          others: list.filter((l) => l !== "peerDependencies"),
        })),
    );

    fc.assert(
      fc.property(extra, ({ ws, name, others }) => {
        const manifest: Manifest = {
          name,
          folder: "kalfa/extra",
          specs: [
            ...others.map((list) => ({ list, dependency: "effect", spec: "catalog:" })),
            { list: "peerDependencies", dependency: "effect", spec: "catalog:peers" },
          ],
        };

        expect(drifts({ ...ws.inputs, manifests: [...ws.inputs.manifests, manifest] })).toEqual([
          { _tag: "PeerNotRunAtLowEnd", name },
        ]);
      }),
      runs,
    );
  });

  it("LE10: an effect-family spec that does not start with catalog:, in any of the three lists, is PinnedOutsideCatalog", () => {
    // (k) One manifest gets one effect-family spec that is a version, a range or a workspace link, in a list drawn.
    const pinned = fc.record({
      ws: agreeing,
      list: fc.constantFrom(...LISTS),
      dependency: fc.constantFrom(...LOW_END_NAMES, ...SIBLINGS),
      spec: fc.constantFrom("4.1.3", "^4.2.0", "workspace:*", "npm:effect@4.2.0", "latest"),
      at: fc.nat(),
    });

    fc.assert(
      fc.property(pinned, ({ ws, list, dependency, spec, at }) => {
        const owner = ws.inputs.manifests[at % Math.max(ws.inputs.manifests.length, 1)];
        const name = owner?.name ?? "@kalfa/pinned";
        const kept = (owner?.specs ?? []).filter(
          (s) => !(s.list === list && s.dependency === dependency),
        );
        // A manifest that stops peering effect from `catalog:peers` may stay in the run's list: an extra name is no drift.
        const manifest: Manifest = {
          name,
          folder: owner?.folder ?? "kalfa/pinned",
          specs: [...kept, { list, dependency, spec }],
        };
        const manifests =
          owner === undefined
            ? [manifest]
            : ws.inputs.manifests.map((m) => (m === owner ? manifest : m));

        expect(drifts({ ...ws.inputs, manifests })).toEqual([
          { _tag: "PinnedOutsideCatalog", name, dependency, spec },
        ]);
      }),
      runs,
    );
  });
});

/** A manifest's spec that peers effect from `catalog:peers`. */
function peersEffect(spec: Spec) {
  return (
    spec.list === "peerDependencies" &&
    spec.dependency === "effect" &&
    spec.spec === "catalog:peers"
  );
}

/** Every `@effect/*` but `@effect/tsgo`. */
function isSibling(name: string) {
  return name.startsWith("@effect/") && name !== "@effect/tsgo";
}

/** The inputs with entries set in one named catalog. */
function withCatalog(inputs: Inputs, name: string, entries: Record<string, string>): Inputs {
  return {
    ...inputs,
    catalogs: { ...inputs.catalogs, [name]: { ...inputs.catalogs[name], ...entries } },
  };
}
