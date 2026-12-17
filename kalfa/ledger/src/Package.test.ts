// E1 and E2: what the root entry point gives. They run in memory on every pull request.
// What the package publishes (its dependencies, peers and exports) is held by its build: tsdown.config.ts fails on a
// built import the manifest does not list, and publint and attw read the tarball pnpm packs (ticket 3205; the readiness
// bar drops manifest tests). The word E1 looks for is written in pieces, so this file does not hold it whole.
import { expect, expectTypeOf, it } from "@effect/vitest";

import * as Entry from "./Entry.ts";
import * as EntryId from "./EntryId.ts";
import * as Errors from "./Errors.ts";
import * as Root from "./index.ts";
import * as Follow from "./internal/follow.ts";
import * as Ledger from "./Ledger.ts";
import * as LedgerAdmission from "./LedgerAdmission.ts";
import * as LedgerMiddleware from "./LedgerMiddleware.ts";
import * as Settings from "./Settings.ts";

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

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
    new Set([
      Errors.BadEntry,
      Errors.IdReused,
      Errors.TooBig,
      Errors.AdmissionRefused,
      Errors.RevisionConflict,
    ]),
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
  expect(Root.followByWaiting, "how a provider follows by reading and waiting").toBe(
    Follow.followByWaiting,
  );
});
