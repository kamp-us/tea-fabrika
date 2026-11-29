import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as Effect from "effect";
import fc from "fast-check";
import { afterAll, expect, it } from "vitest";
import shared from "../vitest.shared.ts";

// Today's tooling, about kalfa/. Each kalfa package states its own test settings, with no import from the root or from
// another package, so it runs alone (decision 0047). This law holds every one equal to the repo's shared test base: the
// root's vitest.shared.ts and the seed its setup file (scripts/vitest.setup.ts) gives both property engines, which
// this file runs under. The base is read, never copied here, so a change to it is a change every package must follow.
//
// vector: the repo's own kalfa packages, every one in turn, not a draw: a package left out is the fault this catches.
// Plants, each run once and restored: set one package's testTimeout to 59_000 (red: its limit differs); set one setup
// file's seed to 1 (red: its samples differ); drop fast-check's seed from a package that names fast-check (red: its
// fast-check seed differs); delete one package's setup file (red: it has none).
// The engines are found as the package resolves them (import.meta.resolve from its folder), never through the root.

type EffectModule = typeof Effect;

const root = join(import.meta.dirname, "..");

const PACKAGES = readdirSync(join(root, "kalfa"))
  .filter((dir) => existsSync(join(root, "kalfa", dir, "package.json")))
  .toSorted();

/** The base's seed for fast-check, as the root's setup file left it. */
const BASE_SEED = fc.readConfigureGlobal().seed;

/** Ten samples of one integer arbitrary, under the module's global settings or the seed given. */
const sample = ({ Arbitrary, Effect: E, Schema }: EffectModule, seed?: number) =>
  E.runSync(Arbitrary.sampleEffect(Arbitrary.schema(Schema.Int), { count: 10, seed }));

/** The values one check of ten runs draws, under the module's global settings or the seed given. */
const drawn = ({ Arbitrary, Effect: E, Schema }: EffectModule, seed?: number) => {
  const seen: number[] = [];
  E.runSync(
    Arbitrary.checkEffect(
      Arbitrary.schema(Schema.Int),
      (value) => {
        seen.push(value);
        return true;
      },
      { runs: 10, seed },
    ),
  );
  return seen;
};

/** The names a package's manifest lists as dependencies or dev dependencies. */
const listed = (folder: string): string[] => {
  const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const field = (name: string) =>
    Effect.Predicate.isObject(manifest) && Effect.Predicate.isObject(manifest[name]) ? Object.keys(manifest[name]) : [];
  return [...field("dependencies"), ...field("devDependencies")];
};

/** A config module's `test` settings, or none. */
const settings = (config: unknown): Record<string, unknown> =>
  Effect.Predicate.isObject(config) && Effect.Predicate.isObject(config["test"]) ? { ...config["test"] } : {};

const checked = new Set<string>();

it("vector: KB1 every kalfa package's own config states the base's time limits and a setup file of its own that seeds its property engines as the base does", async () => {
  expect(BASE_SEED, "the base gives fast-check a seed").toBeTypeOf("number");
  expect(sample(Effect), "the base seeds Effect's samples").toEqual(sample(Effect, BASE_SEED));
  expect(drawn(Effect), "the base seeds Effect's checks").toEqual(drawn(Effect, BASE_SEED));
  expect(PACKAGES.length, "kalfa/ holds packages").toBeGreaterThan(0);

  for (const dir of PACKAGES) {
    const folder = join(root, "kalfa", dir);
    const test = settings((await import(pathToFileURL(join(folder, "vitest.config.ts")).href)).default);

    expect(test["testTimeout"], `${dir}: its test limit`).toBe(shared.test?.testTimeout);
    expect(test["hookTimeout"], `${dir}: its hook limit`).toBe(shared.test?.hookTimeout);

    const setup = join(folder, "vitest.setup.ts");
    expect(test["setupFiles"], `${dir}: its own setup file`).toEqual([setup]);

    // The package's own engines, as its files resolve them, reset so only its setup file can seed them.
    const ownEffect: EffectModule = await import(
      import.meta.resolve("effect", pathToFileURL(join(folder, "package.json")).href)
    );
    ownEffect.Arbitrary.configureGlobal({});
    const ownFc: typeof fc | undefined = listed(folder).includes("fast-check")
      ? (await import(import.meta.resolve("fast-check", pathToFileURL(join(folder, "package.json")).href))).default
      : undefined;
    ownFc?.configureGlobal({});

    await import(`${pathToFileURL(setup).href}?package=${dir}`);

    expect(sample(ownEffect), `${dir}: its Effect samples`).toEqual(sample(ownEffect, BASE_SEED));
    expect(drawn(ownEffect), `${dir}: its Effect checks`).toEqual(drawn(ownEffect, BASE_SEED));

    if (ownFc !== undefined) {
      expect(ownFc.readConfigureGlobal().seed, `${dir}: its fast-check seed`).toBe(BASE_SEED);
    }

    checked.add(dir);
  }
});

afterAll(() => {
  // Every package was checked, so a throw part way cannot leave one unread.
  expect([...checked].toSorted()).toEqual(PACKAGES);
  // The setup files reseeded the shared engines too where they share a module: put the base back.
  Effect.Arbitrary.configureGlobal({ check: { seed: BASE_SEED }, sample: { seed: BASE_SEED } });
  fc.configureGlobal({ seed: BASE_SEED });
});
