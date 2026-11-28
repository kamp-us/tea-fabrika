// L1 and L2, T2092 slice 2: what the Permissions package's source files may import, read through the repository's own `.oxlintrc.json`. The plan's lint law is the
// config itself, so this plants import lines of each kind in each product file under `kalfa/permissions/src` and asks the config which lines it refuses. It runs
// oxlint's built-in `no-restricted-imports` rule alone, as the config's blocks hold it, and follows `ledger-imports.test.ts`.
//
// What the plan says: a product file may import `Unreachable`, `StorageFailed`, `BadRow` and `Failure` from `@kalfa/ledger`'s root, and nothing else of it (a namespace
// import and an `export *` are refused), no other kalfa or repository package, no Ledger subpath, no Telemetry, no Identity and no Node module. The `/memory` entry point,
// `MemoryStore.ts`, imports no kalfa package at all, the Ledger included.
import { expect, it } from "@effect/vitest";
import { Array as Arr } from "effect";
import { plant } from "./plant.ts";

const RULE = "eslint(no-restricted-imports)";

const DIR = "kalfa/permissions/src";

/** One planted line: its text, and the kind of import it is, so a failure says which kind slipped through. */
type Line = readonly [string, string];

/** What no file of the package imports: each module written as a plain import, with the kind it is of. */
const REFUSED: ReadonlyArray<Line> = [
  [`import * as $ from "@kalfa/config";`, "another kalfa package"],
  [`import * as $ from "@kalfa/secrets";`, "another kalfa package, its root"],
  [`import * as $ from "@kalfa/identity";`, "Identity"],
  [
    `import * as $ from "@kalfa/diagnostics/Hidden";`,
    "Diagnostics' hidden cause: the Ledger holds it, this package does not",
  ],
  [`import * as $ from "@kalfa/ledger/memory";`, "a subpath of the Ledger"],
  [`import * as $ from "@kalfa/ledger/Errors";`, "another subpath of the Ledger"],
  [`import * as $ from "@kampus/vitest";`, "a repository package"],
  [`import * as $ from "@tea-fabrika/anything";`, "a repository package"],
  [`import * as $ from "@opentelemetry/api";`, "Telemetry, the API"],
  [`import * as $ from "@effect/opentelemetry";`, "Telemetry, Effect's"],
  [`import * as $ from "@effect/platform-node";`, "a platform package"],
  [`import * as $ from "node:crypto";`, "a Node module, with its prefix"],
  [`import * as $ from "crypto";`, "a Node module, with no prefix"],
  [`import * as $ from "node:fs/promises";`, "a Node module's subpath"],
  [`import * as $ from "../../../next/packages/libfabrika/src/index.ts";`, "a path out of the package"],
];

/** Every spelling of the Ledger's root that takes more than the four error classes, or takes them in a way that is not a name. */
const LEDGER_REFUSED: ReadonlyArray<Line> = [
  [`import { Ledger as $ } from "@kalfa/ledger";`, "the Ledger service, a name outside the four"],
  [`import { Failure, Ledger as $ } from "@kalfa/ledger";`, "the four's name beside another"],
  [`import { BadEntry as $ } from "@kalfa/ledger";`, "another error class of the Ledger"],
  [`import * as $ from "@kalfa/ledger";`, "a namespace import of the Ledger"],
  [`export * from "@kalfa/ledger";`, "an export * of the Ledger"],
  [`export * as $ from "@kalfa/ledger";`, "a namespaced export of the Ledger"],
  [`import $ from "@kalfa/ledger";`, "a default import of the Ledger"],
];

/** The Ledger's four error classes, named one by one and together: the one thing a core file may take of it. */
const LEDGER_ALLOWED: ReadonlyArray<Line> = [
  [`import { Unreachable as $ } from "@kalfa/ledger";`, "Unreachable"],
  [`import { StorageFailed as $ } from "@kalfa/ledger";`, "StorageFailed"],
  [`import { BadRow as $ } from "@kalfa/ledger";`, "BadRow"],
  [`import { Failure as $ } from "@kalfa/ledger";`, "Failure"],
  [`import { Unreachable, StorageFailed, BadRow, Failure as $ } from "@kalfa/ledger";`, "all four"],
];

/** What every file of the package may import. */
const ALLOWED: ReadonlyArray<Line> = [
  [`import { Effect as $ } from "effect";`, "Effect's barrel"],
  [`import * as $ from "effect/Schema";`, "an Effect module"],
  [`import * as $ from "./Model.ts";`, "a file of the package"],
  [`import type { Model as $ } from "./Model.ts";`, "a type of the package"],
];

/** The product files of the package that are neither tests nor test support, with the lines each takes: core files take the Ledger's four names, `MemoryStore.ts` none. */
const CORE: ReadonlyArray<string> = [
  "Errors.ts",
  "Permission.ts",
  "Proof.ts",
  "Reference.ts",
  "Store.ts",
  "Model.ts",
  "Relation.ts",
  "index.ts",
  "internal/walk.ts",
  "internal/declare.ts",
];

/** One file of lines, one import each, each binding named for its line, so a fire's line says which module it was and no two lines declare one name. */
const written = (lines: ReadonlyArray<Line>): string =>
  `${Arr.join(
    Arr.map(lines, ([text], at) => text.replace("$", `m${at}`)),
    "\n",
  )}\n`;

// L1. Plant: leave `!@kalfa/ledger` out of the kalfa pattern group (the allowed lines are refused); leave the `paths` entry out (the namespace import and the
// `export *` pass, and so does every other name); give the entry `importNames` in place of `allowImportNames` (the four names are refused and the rest pass); let
// `@kalfa/diagnostics/Hidden` through with `!@kalfa/diagnostics/**`; let `@kalfa/identity` through with `!@kalfa/**`; delete the Node group.
it("L1 core imports: each core file takes the Ledger's four error classes by name and refuses every other import, a namespace import and an export * of the Ledger included", async () => {
  // scenario: the config at head and one planted line of each kind of import in each core file; no generated input says which package a config block refuses.
  const refused: ReadonlyArray<Line> = [...REFUSED, ...LEDGER_REFUSED];
  const allowed: ReadonlyArray<Line> = [...ALLOWED, ...LEDGER_ALLOWED];
  const files = Object.fromEntries(CORE.map((file) => [`${DIR}/${file}`, written([...refused, ...allowed])]));

  const fires = await plant(files, undefined, "eslint/no-restricted-imports");

  for (const file of CORE) {
    expect(
      // A module the config refuses twice (`@effect/platform-node` is named and in a group) is one line.
      [...new Set(fires(RULE, `${DIR}/${file}`))],
      `${file}: it refuses the ${refused.length} imports it should, and none of the ${allowed.length} it may hold (${Arr.join(
        Arr.map(refused, ([, kind]) => kind),
        ", ",
      )})`,
    ).toEqual(Arr.map(refused, (_, position) => position + 1));
  }
});

// L2. Plant: delete the `MemoryStore.ts` override (the four names pass in it); give it the Ledger's `paths` entry (the four names pass in it); leave `!@kalfa/ledger`
// in its kalfa group (a Ledger import it does not name passes).
it("L2 memory imports: the /memory entry point imports no kalfa package, the Ledger's four error classes included", async () => {
  // scenario: the config at head and one planted line of each kind of import in MemoryStore.ts; no generated input says which package a config block refuses.
  const refused: ReadonlyArray<Line> = [...REFUSED, ...LEDGER_REFUSED, ...LEDGER_ALLOWED];
  const files = { [`${DIR}/MemoryStore.ts`]: written([...refused, ...ALLOWED]) };

  const fires = await plant(files, undefined, "eslint/no-restricted-imports");

  expect(
    [...new Set(fires(RULE, `${DIR}/MemoryStore.ts`))],
    `MemoryStore.ts: it refuses the ${refused.length} imports it should, and none of the ${ALLOWED.length} it may hold`,
  ).toEqual(Arr.map(refused, (_, position) => position + 1));
});
