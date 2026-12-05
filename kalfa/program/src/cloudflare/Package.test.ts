// P1's and P2's cloudflare lines and R5b (ticket 2146): what the runner's own files and the manifest say about the cloudflare entry point. They
// read the files at head, in memory, on every pull request. The file sits in the cloudflare folder, since it imports the entry point, which no
// file of a lower layer may. The words R5b and P2 look for are written in pieces, so this file does not hold them whole.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

const root = join(import.meta.dirname, "..", "..");

const Manifest = Schema.Struct({
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
  scripts: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// The one package of this repository the entry may import: the Ledger.
const LEDGER = part("@kal", "fa/ledger");

/** The modules a source file names, `import x from "y"`, a bare `import "y"` and a re-export `export * as x from "y"` alike. */
const importsOf = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/^(?:import|export)\s+(?:[^;]*?\s+from\s+)?"([^"]+)";$/gms)].flatMap((found) =>
    found[1] === undefined ? [] : [found[1]],
  );

/** Every product file under `src/cloudflare/`, by its path from `src/`: no test, no test support. */
const cloudflareFiles = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src", "cloudflare"), { encoding: "utf8", recursive: true })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"))
    .map((file) => join("cloudflare", file))
    .toSorted();

// The platform's packages, written in pieces like the engine's words.
const PLATFORM_TYPES = part("@cloud", "flare/workers-types");

const PLATFORM_MODULE = part("cloud", "flare:workers");

const DEPLOYER = part("alch", "emy");

// P1's cloudflare line (ticket 2146). Plant: export `makeRunner` from the cloudflare entry; make the platform's types a dependency; drop
// `test:integration`.
it.effect(
  "P1 scenario: the cloudflare entry point is `./src/cloudflare/index.ts`, the platform's types and the deployer are dev dependencies only, the manifest has `test:integration`, and the entry's values are exactly RunnerObject, start, Settings and defaults",
  () =>
    // scenario: the manifest and the entry at head; no generated input says what a file exports.
    Effect.gen(function* () {
      const found = manifest();
      const entry = yield* Effect.promise(() => import("./index.ts"));
      const elsewhere = [found.dependencies ?? {}, found.peerDependencies, found.optionalDependencies ?? {}];

      expect(found.exports["./cloudflare"], "the entry").toBe("./src/cloudflare/index.ts");
      expect(found.scripts["test:integration"], "the integration script").toBeDefined();

      for (const name of [PLATFORM_TYPES, DEPLOYER, part("@", DEPLOYER, ".run/cloudflare")]) {
        expect(found.devDependencies[name], `${name} is a dev dependency`).toBe("catalog:");
        expect(
          elsewhere.some((list) => name in list),
          `${name} is in no other list`,
        ).toBe(false);
      }

      expect(Object.keys(entry).toSorted(), "its values").toEqual(["RunnerObject", "Settings", "defaults", "start"]);
    }),
);

// P2's cloudflare line (ticket 2146). Plant: import `@kalfa/transport` in `RunnerObject.ts`; import the platform's module in `internal/runner.ts`.
it("P2 scenario: the cloudflare files import only effect, this package's files, the Ledger's root and its cloudflare entry, and the platform's types; the platform's module only from `internal/object.ts`; none imports the deployer or another package of this repository", () => {
  // scenario: the sources at head; no generated input says what a file imports.
  const files = cloudflareFiles();

  expect(files, "the product files").toEqual(
    expect.arrayContaining(["cloudflare/RunnerObject.ts", "cloudflare/index.ts", "cloudflare/internal/object.ts"]),
  );

  for (const file of files) {
    const imported = importsOf(readFileSync(join(root, "src", file), "utf8"));
    const allowed = (from: string) =>
      from === "effect" ||
      from.startsWith("effect/") ||
      from.startsWith("./") ||
      from.startsWith("../") ||
      from === LEDGER ||
      from === `${LEDGER}/cloudflare` ||
      from === PLATFORM_TYPES ||
      (from === PLATFORM_MODULE && file === join("cloudflare", "internal", "object.ts"));

    expect(
      imported.filter((from) => !allowed(from)),
      `${file} imports only what the entry may`,
    ).toEqual([]);
  }

  expect(
    importsOf(readFileSync(join(root, "src", "cloudflare", "internal", "object.ts"), "utf8")),
    "the platform's module, from one file",
  ).toContain(PLATFORM_MODULE);
});

// The calls that keep something alive past a wake, written in pieces.
const OUTLIVING = [
  part("set", "Timeout"),
  part("set", "Interval"),
  part("Effect", ".sleep"),
  part("Fiber", "Handle"),
  part("fork", "Detach"),
  part("fork", "In"),
  part("fork", "Scoped"),
  part("run", "Fork"),
  part("Sched", "ule"),
];

// R5b (ticket 2146). Plant: add `Effect.sleep(retry)` in `internal/runner.ts`.
it("R5b scenario: no product file of the runner names a timer, a sleep, a fiber kept past its caller or a schedule", () => {
  // scenario: the sources at head; no generated input says what a file names.
  const files = cloudflareFiles();

  expect(files, "the runner's own files are read").toContain(join("cloudflare", "internal", "runner.ts"));

  for (const file of files) {
    const text = readFileSync(join(root, "src", file), "utf8");

    expect(
      OUTLIVING.filter((word) => text.includes(word)),
      `${file} names none of them`,
    ).toEqual([]);
  }
});
