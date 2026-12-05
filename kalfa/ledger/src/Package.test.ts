// P1 and E1: what the package's own files say. P1 reads the manifest at head, E1 the root entry point. They run in memory on every pull request.
// The package stands alone: it names one other package of this repository, the diagnostics package that holds the hidden cause, as a workspace dependency, and no
// `@demlik/` package; its other dependency, the hash, is held at an exact version. Its peers are `effect`, the two test tools `/test` loads, and the one SQLite
// driver `/sqlite` has an adapter for that is no part of Node, each of the last three optional. The driver and its types are dev dependencies at exact versions,
// for the laws. Alchemy is no peer: `/cloudflare` reaches the platform through the platform's own module (ticket 3221, decision 0110), and Alchemy's two
// packages are dev dependencies only, for the workerd laws' deploy.
// The words P1 looks for are written in pieces, so this file does not hold them whole.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Predicate, Schema } from "effect";
import * as Entry from "./Entry.ts";
import * as EntryId from "./EntryId.ts";
import * as Errors from "./Errors.ts";
import * as Root from "./index.ts";
import * as Follow from "./internal/follow.ts";
import * as Ledger from "./Ledger.ts";
import * as LedgerAdmission from "./LedgerAdmission.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import * as Settings from "./Settings.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 0098 and 0047).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const root = join(import.meta.dirname, "..");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
  scripts: Schema.Record(Schema.String, Schema.String),
  dependencies: Schema.Record(Schema.String, Schema.String),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) })),
  ),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

/** A version that names one release and no range: three numbers with dots, nothing before them and nothing after. */
const EXACT = /^\d+\.\d+\.\d+$/u;

/** The one other package of this repository the Ledger names, and how: the diagnostics package, as a workspace dependency. */
const DIAGNOSTICS = part("@kal", "fa/diagnostics");

/** Transport, which `/transport` and `/cloudflare` load: an optional peer and a dev dependency, never a dependency (decision 0048). */
const TRANSPORT = part("@kal", "fa/transport");

/**
 * The repository's root package, by its bare name: named nowhere, since the package's own vitest.config.ts takes the
 * shared test settings from @kalfa/quality/vitest (monorepo M3, which replaces M1's dev edge to the root).
 */
const ROOT_PACKAGE = part("tea-", "fabrika");

// P1. Plant: add `@kalfa/config` to the dependencies; make `fast-sha256` a range (`^1.3.0`); make `@kalfa/diagnostics` a range (`^0.0.0`); move it to the dev dependencies;
// drop it; name it in the peers; make the package public; add a fourth peer; mark `effect` an optional peer; make `vitest` a required peer; drop `./test`; point `.` at another file;
// point `./memory` at a file that does not exist; name a `@demlik/` package in the dev dependencies; name the root package in the
// dependencies, dev dependencies or peers; drop the @kalfa/quality dev edge; make that edge a version. P1 (amended for 2087). Plant: make `better-sqlite3` a
// required peer; put it in the dependencies; drop `./sqlite`; point it at a missing file; make its dev dependency a range. P1 (amended for 2088). Plant: make
// `alchemy` a required peer; put `@cloudflare/workers-types` in the dependencies; drop `./cloudflare`; make the platform's types a range. P1 (amended for
// 3221). Plant: leave `alchemy` an optional peer; leave `@alchemy.run/cloudflare` in the peers' meta; make an Alchemy dev dependency a version. P1 (amended for
// 2090). Plant: put `@kalfa/transport` in the dependencies; make it a required peer; drop its dev dependency; drop `./transport`.
it("P1 (amended for 2090) scenario: the manifest is a private package with two dependencies, the hash held at an exact version and the diagnostics package as a workspace dependency, the peers effect (required), @effect/vitest, vitest and better-sqlite3 (optional) and nothing of Alchemy, better-sqlite3 and its types as dev dependencies at exact versions, Alchemy's two packages as dev dependencies only and the platform's types as a dev dependency only, Transport as an optional workspace peer and a dev dependency and never a dependency, the test:integration script, and the exports for the root, /memory, /sqlite, /cloudflare, /test, /transport and the manifest, each to a file that exists, and no other package of this repository", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  // Everything the manifest says, but its own name and the diagnostics dependency: a package of this repository or of demlik named in a key, a version, a script or a note is a dependency it should not have.
  const {
    name: _,
    dependencies: __,
    ...rest
  } = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)))(
    readFileSync(join(root, "package.json"), "utf8"),
  );

  // The shared test settings' one dev edge and Transport's two edges, a peer and a dev dependency, are left out, and every other name is looked for.
  const devDependencies = Object.fromEntries(
    Object.entries(devOnly(found.devDependencies)).filter(([name]) => name !== TRANSPORT),
  );
  const withoutTransport = (record: unknown) =>
    Predicate.isObject(record)
      ? Object.fromEntries(Object.entries(record).filter(([name]) => name !== TRANSPORT))
      : record;

  const named = JSON.stringify([
    {
      ...rest,
      devDependencies,
      peerDependencies: withoutTransport(rest["peerDependencies"]),
      peerDependenciesMeta: withoutTransport(rest["peerDependenciesMeta"]),
    },
    Object.keys(found.dependencies).filter((name) => name !== DIAGNOSTICS),
  ]);

  expect(found.name).toBe(part("@kal", "fa/ledger"));
  expect(found.private, "private").toBe(true);
  expect(
    [
      part("@kal", "fa/"),
      part("@kam", "pus/"),
      part("@tea-", "fabrika/"),
      part("@dem", "lik/"),
      JSON.stringify(ROOT_PACKAGE),
    ].filter((scope) => named.includes(scope)),
    "no other package of this repository, and no demlik package, named anywhere",
  ).toEqual([]);
  expect(Object.keys(found.dependencies).toSorted(), "two dependencies: the hash and the diagnostics package").toEqual(
    [DIAGNOSTICS, "fast-sha256"].toSorted(),
  );
  expect(found.dependencies[DIAGNOSTICS], "the diagnostics package is a workspace dependency").toBe("workspace:*");
  expect(found.dependencies["fast-sha256"], "the hash is held at an exact version").toMatch(EXACT);
  expect(Object.keys(devOnly(found.devDependencies)), "the diagnostics package is no dev dependency").not.toContain(
    DIAGNOSTICS,
  );
  expect(found.devDependencies[QUALITY], "the shared test settings are a workspace dev dependency").toBe("workspace:*");
  expect(Object.keys(found.dependencies), "the shared test settings are no dependency").not.toContain(QUALITY);
  expect(
    Object.keys(found.peerDependencies).toSorted(),
    "five peers: effect, the two test tools, the SQLite driver and Transport for /transport; nothing of Alchemy",
  ).toEqual(["@effect/vitest", TRANSPORT, "better-sqlite3", "effect", "vitest"].toSorted());
  expect(
    Object.keys(found.peerDependenciesMeta ?? {}).toSorted(),
    "the peers' meta names the four optional peers and nothing else",
  ).toEqual(["@effect/vitest", TRANSPORT, "better-sqlite3", "vitest"].toSorted());
  expect(found.peerDependencies[TRANSPORT], "Transport, from this repository").toBe("workspace:*");
  expect(
    found.peerDependenciesMeta?.[TRANSPORT]?.optional,
    "Transport is optional: only /transport and /cloudflare load it",
  ).toBe(true);
  expect(found.devDependencies[TRANSPORT], "and a dev dependency, for the laws").toBe("workspace:*");
  expect(Object.keys(found.dependencies), "Transport is no dependency").not.toContain(TRANSPORT);
  for (const alchemy of ["@alchemy.run/cloudflare", "alchemy"]) {
    expect(found.devDependencies[alchemy], `${alchemy} is a dev dependency at the catalog's version`).toBe("catalog:");
    expect(Object.keys(found.dependencies), `${alchemy} is no dependency`).not.toContain(alchemy);
  }

  const PLATFORM_TYPES = "@cloudflare/workers-types";

  expect(
    found.devDependencies[PLATFORM_TYPES],
    "the platform's types are a dev dependency at an exact version",
  ).toMatch(EXACT);
  expect(
    [...Object.keys(found.dependencies), ...Object.keys(found.peerDependencies)],
    "the platform's types are no dependency and no peer",
  ).not.toContain(PLATFORM_TYPES);
  expect(found.devDependencies["@effect/platform-node"], "the integration runs' Node services").toBe("catalog:");
  expect(found.scripts["test:integration"], "the integration runs, apart from test").toBe(
    "vitest run integration.test",
  );
  expect(found.peerDependenciesMeta?.["effect"]?.optional, "effect is not optional").not.toBe(true);
  expect(found.peerDependenciesMeta?.["vitest"]?.optional, "vitest is optional: only /test loads it").toBe(true);
  expect(
    found.peerDependenciesMeta?.["@effect/vitest"]?.optional,
    "@effect/vitest is optional: only /test loads it",
  ).toBe(true);
  expect(
    found.peerDependenciesMeta?.["better-sqlite3"]?.optional,
    "better-sqlite3 is optional: only an app that makes one loads it",
  ).toBe(true);

  for (const driver of ["better-sqlite3", "@types/better-sqlite3"]) {
    expect(found.devDependencies[driver], `${driver} is a dev dependency at an exact version`).toMatch(EXACT);
  }

  expect(Object.keys(found.optionalDependencies ?? {}), "no optional dependency").toEqual([]);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./memory": "./src/MemoryLedger.ts",
    "./sqlite": "./src/SqliteLedger.ts",
    "./cloudflare": "./src/cloudflare/index.ts",
    "./test": "./src/LedgerTest.ts",
    "./transport": "./src/transport/index.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

/** The names that end in the word a package above uses for "I could not answer": each package above wraps the Ledger's failures under its own name, so the root has none. */
const unavailable = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
  names.filter((name) => name.endsWith(part("Un", "available")));

// E1 (amended). Plant: export a second `RemoteLedger` made again; leave `RevisionConflict` out of `Refusal`; put `EmptyTypes` in `Refusal`; export a copy of `EntryId` (the same schema made again); export a copy of `child`; drop `Placed` from
// the root; export `Failure` with two members; name an export `ChatUnavailable`; export a second `Settings` made again; export a copy of `wrap` from the root (2084).
it("E1 scenario: the root entry point gives the Ledger, the RemoteLedger, the ids, the entries, the settings, the nine errors with the two unions and the stamps' module, the very ones their files make", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(Root.Ledger, "the service").toBe(Ledger.Ledger);
  expect(Root.RemoteLedger, "the service as a client reaches it").toBe(Ledger.RemoteLedger);
  expect(Root.RemoteLedger.key, "a service of its own, keyed by its package, file and name").toBe(
    "@kalfa/ledger/Ledger.RemoteLedger",
  );
  expect(Root.EntryId, "the entry id").toBe(EntryId.EntryId);
  expect(Root.child, "child").toBe(EntryId.child);
  expect(Root.Settings, "the settings").toBe(Settings.Settings);
  expect(Root.EntryName, "the entry name").toBe(EntryId.EntryName);
  expect(Root.Revision, "the revision").toBe(Entry.Revision);
  expect(Root.Position, "the position").toBe(Entry.Position);
  expect(Root.NewEntry, "the new entry").toBe(Entry.NewEntry);
  expect(Root.Entry, "the entry").toBe(Entry.Entry);
  expect(Root.Placed, "the answer to an append").toBe(Entry.Placed);

  expect(Root.BadEntry, "BadEntry").toBe(Errors.BadEntry);
  expect(Root.IdReused, "IdReused").toBe(Errors.IdReused);
  expect(Root.TooBig, "TooBig").toBe(Errors.TooBig);
  expect(Root.AdmissionRefused, "AdmissionRefused").toBe(Errors.AdmissionRefused);
  expect(Root.RevisionConflict, "RevisionConflict").toBe(Errors.RevisionConflict);
  expect(Root.EmptyTypes, "EmptyTypes").toBe(Errors.EmptyTypes);
  expect(Root.Unreachable, "Unreachable").toBe(Errors.Unreachable);
  expect(Root.BadRow, "BadRow").toBe(Errors.BadRow);
  expect(Root.StorageFailed, "StorageFailed").toBe(Errors.StorageFailed);
  expect(Root.Refusal, "the refusals").toBe(Errors.Refusal);
  expect(Root.Failure, "the failures").toBe(Errors.Failure);

  // The stamps' module, by its name, with its four calls as its file makes them.
  expect(Root.LedgerMiddleware.Service, "the tag maker").toBe(LedgerMiddleware.Service);
  expect(Root.LedgerMiddleware.layer, "a middleware's layer").toBe(LedgerMiddleware.layer);
  expect(Root.LedgerMiddleware.stamp, "one tag's stamp").toBe(LedgerMiddleware.stamp);
  expect(Root.LedgerMiddleware.wrap, "the wrap").toBe(LedgerMiddleware.wrap);

  expect(
    new Set(Errors.Refusal.members),
    "a refusal is exactly one of the five: EmptyTypes is no refusal, since it keeps no entry to refuse",
  ).toEqual(
    new Set([Errors.BadEntry, Errors.IdReused, Errors.TooBig, Errors.AdmissionRefused, Errors.RevisionConflict]),
  );
  expect(new Set(Errors.Failure.members), "a failure is exactly one of the three").toEqual(
    new Set([Errors.Unreachable, Errors.BadRow, Errors.StorageFailed]),
  );

  expect(unavailable(Object.keys(Root)), "only a package above says Unavailable").toEqual([]);
});

// E2. Plant: export a copy of the module's types under another name and leave the module out of the root (the very-module line fails, and the types lines do not compile).
it("E2 scenario: the root entry point gives the admissions' module, the very one its file makes, with its four types", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(Root.LedgerAdmission, "the admissions' module").toBe(LedgerAdmission);

  expectTypeOf<Root.LedgerAdmission.Incoming>().toEqualTypeOf<LedgerAdmission.Incoming>();
  expectTypeOf<Root.LedgerAdmission.Admit>().toEqualTypeOf<LedgerAdmission.Admit>();
  expectTypeOf<Root.LedgerAdmission.LedgerAdmission>().toEqualTypeOf<LedgerAdmission.LedgerAdmission>();
  expectTypeOf<Root.LedgerAdmission.AnyAdmission>().toEqualTypeOf<LedgerAdmission.AnyAdmission>();
});

// E3 (3224). Plant: leave `followByWaiting` out of the root; export a copy of it made again.
it("E3 scenario: the root entry point gives followByWaiting, the very one its file makes, so a provider written outside the package follows as the package's own do", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(Root.followByWaiting, "how a provider follows by reading and waiting").toBe(Follow.followByWaiting);
});
