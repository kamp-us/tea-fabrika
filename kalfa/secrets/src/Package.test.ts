// P1, E1 and L13: what the package's own files say. P1 reads the manifest at head, E1 the root entry point, L13 each source file's imports. They run
// in memory on every pull request. The package stands alone (decision on small libraries usable alone): it names three other packages of this
// repository, the settings engine, the diagnostics package that holds the hidden cause and the Ledger, and no other, but Permissions, which only its
// laws import (ticket 2108). The core takes only the Ledger's error classes (decision 2775); `/ledger` takes the Ledger's root. The words P1 and L13
// look for are written in pieces, so this file does not hold them whole.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, sep } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { parseSync } from "oxc-parser";

import * as Errors from "./Errors.ts";
import * as Secrets from "./index.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import * as Signature from "./Signature.ts";
import * as Signer from "./Signer.ts";
import * as SigningKey from "./SigningKey.ts";
import * as Store from "./Store.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 2563 and 1712).
const QUALITY = ["@kal", "fa/quality"].join("");

// The one package of this repository Secrets' laws may import, and only as a dev dependency: Permissions, whose real proof the guard laws build.
const PERMISSIONS = ["@kal", "fa/permissions"].join("");

/** The dev dependencies but the shared test settings and Permissions. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(deps).filter(([name]) => name !== QUALITY && name !== PERMISSIONS),
  );

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.Record(
    Schema.String,
    Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) }),
  ),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    readFileSync(join(root, "package.json"), "utf8"),
  );

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1. Plant: drop `./ledger` from the exports; drop `@kalfa/ledger` from the dependencies; drop `oxc-parser` from the dev dependencies; add `@kalfa/github` to the dependencies; drop `./test` from the exports; make `vitest` a required peer; point `./memory` at another
// file; move `@kalfa/config` to the dev dependencies; make the package public; drop `@kalfa/diagnostics` from the dependencies; drop `./cloudflare`
// from the exports; point `./cloudflare` at `MemoryStore.ts`; add an Alchemy dependency; move `@kalfa/permissions` to the dependencies; add it as a
// peer too; drop it from the dev dependencies; point it at a registry version.
it("P1 scenario: the manifest is a private package with three dependencies, the settings engine, the diagnostics package and the Ledger, Permissions and oxc-parser as dev dependencies and Permissions in no other list, three peers of which the test tools are optional, and the root, memory, file, cloudflare, ledger, test and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(devOnly(found.devDependencies)),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  expect(found.name).toBe(part("@kal", "fa/secrets"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter(
      (name) =>
        name !== part("@kal", "fa/config") &&
        name !== part("@kal", "fa/diagnostics") &&
        name !== part("@kal", "fa/ledger") &&
        [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope)),
    ),
    "no other package of this repository",
  ).toEqual([]);
  expect(
    found.dependencies,
    "the settings engine, the diagnostics package and the Ledger are the dependencies",
  ).toEqual({
    [part("@kal", "fa/config")]: "workspace:*",
    [part("@kal", "fa/diagnostics")]: "workspace:*",
    [part("@kal", "fa/ledger")]: "workspace:*",
  });
  expect(
    found.devDependencies["oxc-parser"],
    "the parser L13 reads imports with is a dev dependency",
  ).toBe("catalog:");
  expect(
    [
      devOnly(found.devDependencies),
      found.peerDependencies,
      found.optionalDependencies ?? {},
    ].flatMap((each) =>
      Object.keys(each).filter(
        (name) =>
          name === part("@kal", "fa/config") ||
          name === part("@kal", "fa/diagnostics") ||
          name === part("@kal", "fa/ledger"),
      ),
    ),
    "and only a dependency",
  ).toEqual([]);
  expect(
    found.devDependencies[PERMISSIONS],
    "Permissions is a dev dependency, from this workspace",
  ).toBe("workspace:*");
  expect(
    [found.dependencies ?? {}, found.peerDependencies, found.optionalDependencies ?? {}].flatMap(
      (each) => Object.keys(each).filter((name) => name === PERMISSIONS),
    ),
    "and in no other list",
  ).toEqual([]);
  expect(
    Object.keys(found.peerDependencies).toSorted(),
    "effect and the two test tools are the peers",
  ).toEqual(["@effect/vitest", "effect", "vitest"]);
  expect(found.peerDependenciesMeta["@effect/vitest"], "the test runner is optional").toEqual({
    optional: true,
  });
  expect(found.peerDependenciesMeta["vitest"], "and so is vitest").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["effect"]?.optional, "effect is not").not.toBe(true);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./file": "./src/FileStore.ts",
    "./memory": "./src/MemoryStore.ts",
    "./cloudflare": "./src/CloudflareStore.ts",
    "./ledger": "./src/LedgerSlots.ts",
    "./test": "./src/StoreTest.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

// E1. Plant: leave `Recorder` out of the root; export the stores' failure and not the recorder's; export a copy of `Store` and not the module itself;
// leave `SecretsRefused` out of the root; leave `NameTaken` or `StoreCannot` out of the root.
it("E1 scenario: the root entry point gives the Store and Recorder modules, the two failures, the refusal, and the two errors of generate and rotate, the very ones their files make", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(Secrets.Store, "the store's ports").toBe(Store);
  expect(Secrets.Recorder, "the recorder").toBe(Recorder);
  expect(Secrets.StoreFailed, "a store that cannot answer").toBe(Errors.StoreFailed);
  expect(Secrets.RecordFailed, "a recorder that cannot write").toBe(Errors.RecordFailed);
  expect(Errors.SecretsRefused, "the refusal is a class its file makes").toBeTypeOf("function");
  expect(Secrets.SecretsRefused, "a use the ledger refused").toBe(Errors.SecretsRefused);
  expect(Errors.NameTaken, "the name's item is taken: a class its file makes").toBeTypeOf(
    "function",
  );
  expect(Secrets.NameTaken, "a generate on an item that holds something").toBe(Errors.NameTaken);
  expect(Errors.StoreCannot, "the store will not: a class its file makes").toBeTypeOf("function");
  expect(Secrets.StoreCannot, "a store that will not make the key").toBe(Errors.StoreCannot);
});

// E4. Plant: drop `PublicKeys` from `index.ts`; export a copy of `Signer` and not the module itself; leave `Signature` out; drop `publicKeys` from `/memory`.
it("E4 scenario: the root entry point gives the Signature, Signer, SigningKey and PublicKeys modules, the very ones their files make, and the memory entry point gives the kept public keys' slot", () => {
  // scenario: the entry points at head; no generated input says what a module re-exports.
  expect(Secrets.Signature, "the algorithms").toBe(Signature);
  expect(Secrets.Signer, "what signs with a held key").toBe(Signer);
  expect(Secrets.SigningKey, "the declaration of a signing key").toBe(SigningKey);
  expect(Secrets.PublicKeys, "the public keys' slot").toBe(PublicKeys);
  expect(MemoryStore.publicKeys, "the memory entry point's slot").toBeDefined();
});

/** The names the core may import from the Ledger: its error classes, and nothing else (decision 2775). */
const LEDGER_NAMES = [
  "AdmissionRefused",
  "BadRow",
  "IdReused",
  "StorageFailed",
  "TooBig",
  "Unreachable",
];

/** One import or re-export of a source file: where from, and how. */
interface Import {
  readonly from: string;
  /** The names it takes by name, or `*` for a namespace or a whole re-export, or `default`. */
  readonly names: ReadonlyArray<string>;
  /** A dynamic import whose module is no quoted string, so no law can read where it goes. */
  readonly dynamic?: boolean;
}

/** What an import entry takes: its name, `*` for a namespace or a whole re-export, or `default`. */
const taken = (name: { readonly kind: string; readonly name: string | null }): string =>
  name.kind === "Name" && name.name !== null
    ? name.name
    : name.kind === "Default"
      ? "default"
      : "*";

/** The package's source files: every `.ts` under `src` that is no test and no test support. */
const sources = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"),
  );

/** Every import and re-export declaration of one file, read by a real TypeScript parser (oxc's: TypeScript 7 ships none callable in process). */
const importsOf = (file: string): ReadonlyArray<Import> => {
  const text = readFileSync(join(root, "src", file), "utf8");
  const { module, errors } = parseSync(file, text);

  expect(errors, `${file} parses`).toEqual([]);

  return [
    ...module.staticImports.map((each) => ({
      from: each.moduleRequest.value,
      names: each.entries.map((entry) => taken(entry.importName)),
    })),
    // A dynamic import's module is the text in its parentheses. Only a quoted string can be checked, so any other text is kept as it is and fails below.
    ...module.dynamicImports.map((each) => {
      const written = text.slice(each.moduleRequest.start, each.moduleRequest.end);
      const quoted = /^(["'])(.*)\1$/u.exec(written);

      return { from: quoted?.[2] ?? written, names: ["*"], dynamic: quoted === null };
    }),
    ...module.staticExports.flatMap((each) =>
      each.entries.flatMap((entry) =>
        entry.moduleRequest === null
          ? []
          : [{ from: entry.moduleRequest.value, names: [taken(entry.importName)] }],
      ),
    ),
  ];
};

const isNode = (from: string): boolean => from.startsWith("node:") || builtinModules.includes(from);

/** The entry point that fills the slots from a ledger: it alone takes the Ledger's root whole. */
const SLOTS = "LedgerSlots.ts";

/** The stores: they name no Ledger at all. */
const STORES = ["FileStore.ts", "MemoryStore.ts", "CloudflareStore.ts"];

// L13. Plant: import `RemoteLedger` in `internal/use.ts`; import `@kalfa/ledger/memory` in `LedgerSlots.ts`; write `import * as Ledger from
// "@kalfa/ledger"` in `Errors.ts`; import `TooBig` in `MemoryStore.ts`; write `export const later = () => import("@kalfa/ledger")` in `Errors.ts`.
it("L13 scenario: the core imports only the Ledger's six error classes, by name, the ledger entry point imports the Ledger's root and no other package of this repository, the stores import no Ledger, and only the private file edge imports Node and none imports telemetry", () => {
  // scenario: the package's source files at head; no generated input says what a file imports.
  const LEDGER = part("@kal", "fa/ledger");
  const KALFA = part("@kal", "fa/");
  const CORE_PACKAGES = [part("@kal", "fa/config"), part("@kal", "fa/diagnostics")];
  const files = sources();

  expect(files, "the files the law reads").toEqual(
    expect.arrayContaining(["Errors.ts", SLOTS, ...STORES]),
  );

  for (const file of files) {
    for (const { from, names, dynamic = false } of importsOf(file)) {
      const where = `${file} imports ${names.join(", ")} from ${from}`;

      expect(dynamic, `${where}: a dynamic import names its module as a quoted string`).toBe(false);
      const fileAdapter = (name: string) =>
        name === "FileStore.ts" || name.startsWith(join("internal", "file") + sep);
      if (file !== join("internal", "file", "node.ts")) {
        expect(isNode(from), `${where}: only the private file edge imports Node`).toBe(false);
      }
      if (fileAdapter(file)) {
        expect(
          from.startsWith(KALFA),
          `${where}: F9 the file store imports no other kalfa package`,
        ).toBe(false);
      } else if (from.startsWith(".")) {
        expect(
          fileAdapter(join(dirname(file), from)),
          `${where}: F9 no import from the file adapter`,
        ).toBe(false);
      }
      expect(from.startsWith("@opentelemetry/"), `${where}: no telemetry`).toBe(false);

      if (!from.startsWith(KALFA)) {
        continue;
      }

      const ledger = from === LEDGER || from.startsWith(`${LEDGER}/`);

      if (!ledger) {
        expect(
          file,
          `${where}: the ledger entry point takes the Ledger and nothing else of this repository`,
        ).not.toBe(SLOTS);
        expect(
          CORE_PACKAGES.some((each) => from === each || from.startsWith(`${each}/`)),
          `${where}: only the settings engine and the diagnostics package besides the Ledger`,
        ).toBe(true);
        continue;
      }

      expect(STORES.includes(file), `${where}: a store imports no Ledger`).toBe(false);
      expect(from, `${where}: the Ledger's root, and no other entry point`).toBe(LEDGER);

      if (file !== SLOTS) {
        expect(
          names.filter((name) => !LEDGER_NAMES.includes(name)),
          `${where}: the core takes the Ledger's error classes by name, and nothing else`,
        ).toEqual([]);
      }
    }
  }
});
