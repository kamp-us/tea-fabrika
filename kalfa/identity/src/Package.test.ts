// P1, P2, L1, L2 and L3: what the package's own files say. P1 reads the manifest at head, P2 the root entry point, L1, L2 and L3 each file's imports and
// the globals it reads. They run in memory on every pull request. The package stands nearly alone (decision 1712): it depends on the signature library, held
// at an exact version, and on the Ledger, whose three error classes the core takes by name in one file (decision 0091). `/memory` and `/test` import no
// package of this repository. The `/cli` entry point, the `identity` command, alone reports through Diagnostics (ticket 2962). The words these laws look for are written in pieces, so this file does not hold them whole.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Predicate, Schema } from "effect";
import { parseSync } from "oxc-parser";

import * as AccountsFile from "./Accounts.ts";
import * as AccountsTest from "./AccountsTest.ts";
import * as Change from "./Change.ts";
import * as DeviceFile from "./Device.ts";
import * as Errors from "./Errors.ts";
import * as Ids from "./Ids.ts";
import * as Root from "./index.ts";
import * as Accept from "./internal/accept.ts";
import * as Curve from "./internal/ed25519.ts";
import * as Held from "./internal/held.ts";
import * as Words from "./internal/words.ts";
import * as KeptFile from "./Kept.ts";
import * as Key from "./Key.ts";
import * as LinkingFile from "./Linking.ts";
import * as LinkTest from "./LinkTest.ts";
import * as Membership from "./Membership.ts";
import * as MembershipLog from "./MembershipLog.ts";
import * as MembershipTest from "./MembershipTest.ts";
import * as MemoryEntry from "./Memory.ts";
import * as MemoryAccounts from "./MemoryAccounts.ts";
import * as MemoryLog from "./MemoryLog.ts";
import * as ProgramEntry from "./Program.ts";
import * as Project from "./Project.ts";
import * as SenderFile from "./Sender.ts";
import * as Sent from "./Sent.ts";
import * as SheetFile from "./Sheet.ts";
import * as Signed from "./Signed.ts";
import * as SignIn from "./SignIn.ts";
import * as TestEntry from "./Test.ts";

const root = join(import.meta.dirname, "..");

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// The one package of this repository a kalfa package may name, as a dev dependency only: the shared test settings its vitest.config.ts uses.
const QUALITY = part("@kal", "fa/quality");

const NOBLE_CURVES = part("@noble/", "curves");

const NOBLE_HASHES = part("@noble/", "hashes");

const SCURE_BIP39 = part("@scure/", "bip39");

const LEDGER = part("@kal", "fa/ledger");

// The one more package of this repository the `/cli` entry point reports through, and only it (ticket 2962).
const DIAGNOSTICS = part("@kal", "fa/diagnostics");

const PROGRAM = part("@kal", "fa/program");

// The GitHub client: a dev dependency and an optional peer, imported by the `/github` entry point alone (decision 1797).
const GITHUB = part("@kal", "fa/github");

const Manifest = Schema.Struct({
  name: Schema.String,
  private: Schema.Boolean,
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
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
    readFileSync(join(root, "package.json"), "utf8"),
  );

const OURS = [
  part("@kal", "fa/"),
  part("@kam", "pus/"),
  part("@tea-", "fabrika/"),
  part("@dem", "lik/"),
];

// P1. Plant: add `@kalfa/config`; make `@kalfa/github` a plain dependency; leave it out of the peers; point `./github` at another file; point `./test` at another file; drop `./cli`; make `vitest` a required peer; take `@scure/bip39` at `^2.4.0`; point `./memory` back
// at `MemoryLog.ts`; drop `./ledger`; point `./ledger` at another file.
it("P1 scenario: the manifest is a private package whose dependencies are @noble/curves, @noble/hashes and @scure/bip39, each at exactly 2.4.0, and the Ledger, Program and Diagnostics from this workspace, with effect a peer and @effect/vitest, vitest and the GitHub client optional peers, the root, /memory (src/Memory.ts), /test (src/Test.ts), /ledger (src/MembershipLedger.ts), /program (src/Program.ts), /cli (src/cli.ts), /github (src/GitHubAccounts.ts) and manifest exports each to a file that exists, and no other package of this repository in any list but the shared test settings as a dev dependency and the GitHub client as a dev dependency and an optional peer", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies).filter(
      (name) => name !== LEDGER && name !== PROGRAM && name !== DIAGNOSTICS,
    ),
    ...Object.keys(found.devDependencies).filter((name) => name !== QUALITY && name !== GITHUB),
    ...Object.keys(found.peerDependencies).filter((name) => name !== GITHUB),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  expect(found.name).toBe(part("@kal", "fa/identity"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter((name) => OURS.some((scope) => name.startsWith(scope))),
    "no other package of this repository, in any list",
  ).toEqual([]);
  expect(
    found.dependencies,
    "the signature, hash and word-list libraries at exactly 2.4.0, the Ledger, Program and Diagnostics",
  ).toEqual({
    [DIAGNOSTICS]: "workspace:*",
    [LEDGER]: "workspace:*",
    [PROGRAM]: "workspace:*",
    [NOBLE_CURVES]: "2.4.0",
    [NOBLE_HASHES]: "2.4.0",
    [SCURE_BIP39]: "2.4.0",
  });
  expect(
    Object.keys(found.devDependencies),
    "the signature library is no dev dependency",
  ).not.toContain(NOBLE_CURVES);
  expect(Object.keys(found.peerDependencies).toSorted(), "the peers").toEqual([
    "@effect/vitest",
    GITHUB,
    "effect",
    "vitest",
  ]);
  expect(
    [found.devDependencies[GITHUB], found.peerDependencies[GITHUB]],
    "the GitHub client from this workspace, as a dev dependency and a peer",
  ).toEqual(["workspace:*", "workspace:*"]);
  expect(found.peerDependenciesMeta?.[GITHUB]?.optional, "the GitHub client is optional").toBe(
    true,
  );
  expect(found.peerDependenciesMeta?.["effect"]?.optional, "effect is not optional").not.toBe(true);
  expect(
    found.peerDependenciesMeta?.["@effect/vitest"]?.optional,
    "@effect/vitest is optional",
  ).toBe(true);
  expect(found.peerDependenciesMeta?.["vitest"]?.optional, "vitest is optional").toBe(true);
  expect(Object.keys(found.optionalDependencies ?? {}), "no optional dependency").toEqual([]);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./memory": "./src/Memory.ts",
    "./test": "./src/Test.ts",
    "./ledger": "./src/MembershipLedger.ts",
    "./program": "./src/Program.ts",
    "./cli": "./src/cli.ts",
    "./github": "./src/GitHubAccounts.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

// P2. Plant: leave `Device` out of the root; leave `AppRefused` out of the root; export `internal/ed25519.ts`'s `verifies` from the root; export `internal/held.ts`'s `Held`; export `SignIn`'s `text`; export `internal/accept.ts`'s
// `text`; export `internal/words.ts`'s `seed` from `Sheet.ts`; leave `MemorySite` out of `/memory`.
it("P2 scenario: the root entry point exports exactly AccountId, Accounts, AccountsUnavailable, AgentId, AgentName, AppRefused, Authorizing, Change, ChangeRefused, Device, DeviceUnavailable, HumanId, IdentityUnavailable, KeyId, Kept, Kind, link, Linking, Membership, MembershipLog, NotAuthorized, OutsideAccount, PasskeyId, Presence, PresenceRefused, Project, ProjectId, Revision, RevisionConflict, Sender, Sheet, Signed, SignIn, SignInRefused, Site, UnknownKey, WordsRefused and readOrigin, the very ones their files make, Kept with only Kept and Json, Signed with accept, SignIn with only Challenge, Proof, check, fromBytes and prove, Sheet with only Label, make and signer, the types Agent, Invite, Key, Human, Link and Signer, and nothing from internal/; /memory exports exactly accounts, layer, make and MemorySite, /program exactly NoSender and sender, and /test exactly accounts, admissions, linkLaws and suite, each the very one its file makes", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(
    Object.keys(Root).toSorted(),
    "the root exports its thirty-eight names and no other",
  ).toEqual([
    "AccountId",
    "Accounts",
    "AccountsUnavailable",
    "AgentId",
    "AgentName",
    "AppRefused",
    "Authorizing",
    "Change",
    "ChangeRefused",
    "Device",
    "DeviceUnavailable",
    "HumanId",
    "IdentityUnavailable",
    "Kept",
    "KeyId",
    "Kind",
    "Linking",
    "Membership",
    "MembershipLog",
    "NotAuthorized",
    "OutsideAccount",
    "PasskeyId",
    "Presence",
    "PresenceRefused",
    "Project",
    "ProjectId",
    "Revision",
    "RevisionConflict",
    "Sender",
    "Sheet",
    "SignIn",
    "SignInRefused",
    "Signed",
    "Site",
    "UnknownKey",
    "WordsRefused",
    "link",
    "readOrigin",
  ]);
  expect(Root.Accounts, "the port").toBe(AccountsFile.Accounts);
  expect(Root.Authorizing, "what the port gives").toBe(AccountsFile.Authorizing);
  expect(Root.OutsideAccount, "the outside account").toBe(AccountsFile.OutsideAccount);
  expect(Root.AccountId, "the account id").toBe(Ids.AccountId);
  expect(Root.Site, "the site").toBe(Ids.Site);
  expect(Root.NotAuthorized, "not authorized").toBe(Errors.NotAuthorized);
  expect(Root.AccountsUnavailable, "the site could not answer").toBe(Errors.AccountsUnavailable);
  expect(Root.AppRefused, "the site refused our app").toBe(Errors.AppRefused);
  expect(Root.Device, "the device port").toBe(DeviceFile.Device);
  expect(Root.DeviceUnavailable, "the device could not sign").toBe(Errors.DeviceUnavailable);
  expect(Root.link, "the link flow").toBe(LinkingFile.link);
  expect(Root.Linking, "what the link flow gives").toBe(LinkingFile.Linking);
  expect(Object.keys(MemoryEntry).toSorted(), "/memory's four names").toEqual([
    "MemorySite",
    "accounts",
    "layer",
    "make",
  ]);
  expect(MemoryEntry.make, "/memory's make").toBe(MemoryLog.make);
  expect(MemoryEntry.layer, "/memory's layer").toBe(MemoryLog.layer);
  expect(MemoryEntry.accounts, "/memory's accounts").toBe(MemoryAccounts.accounts);
  expect(MemoryEntry.MemorySite, "/memory's MemorySite").toBe(MemoryAccounts.MemorySite);
  expect(Object.keys(ProgramEntry).toSorted()).toEqual(["NoSender", "sender"]);
  expect(Object.keys(TestEntry).toSorted(), "/test's names").toEqual([
    "accounts",
    "admissions",
    "linkLaws",
    "suite",
  ]);
  expect(TestEntry.admissions, "/test's admissions").toBe(MembershipTest.admissions);
  expect(TestEntry.linkLaws, "/test's linkLaws").toBe(LinkTest.linkLaws);
  expect(TestEntry.suite, "/test's suite").toBe(MembershipTest.suite);
  expect(TestEntry.accounts, "/test's accounts").toBe(AccountsTest.accounts);
  expect(Object.keys(Root.Sheet).toSorted(), "Sheet's three names").toEqual([
    "Label",
    "make",
    "signer",
  ]);
  expect(Root.Sheet.Label, "Sheet.Label").toBe(SheetFile.Label);
  expect(Root.Sheet.make, "Sheet.make").toBe(SheetFile.make);
  expect(Root.Sheet.signer, "Sheet.signer").toBe(SheetFile.signer);
  expect(Root.WordsRefused, "the words refused").toBe(Errors.WordsRefused);
  expect(Object.keys(Root.SignIn).toSorted(), "SignIn's five names, and not its text").toEqual([
    "Challenge",
    "Proof",
    "check",
    "fromBytes",
    "prove",
  ]);

  expect(Root.IdentityUnavailable, "the unavailability").toBe(Errors.IdentityUnavailable);
  expect(Root.Membership, "the service").toBe(Membership.Membership);
  expect(Root.MembershipLog, "the port").toBe(MembershipLog.MembershipLog);
  expect(Root.RevisionConflict, "the lost race").toBe(MembershipLog.RevisionConflict);
  expect(Root.Revision, "the revision").toBe(Ids.Revision);
  expect(Root.Signed.Json, "Signed.Json").toBe(Signed.Json);
  expect(typeof Root.Signed.accept, "Signed.accept is a function").toBe("function");
  expect(Root.Signed.accept, "Signed.accept").toBe(Signed.accept);
  expect(Object.keys(Root.Kept).toSorted(), "Kept's two names").toEqual(["Json", "Kept"]);
  expect(Root.Kept.Kept, "Kept.Kept").toBe(KeptFile.Kept);
  expect(Root.Kept.Json, "Kept.Json").toBe(KeptFile.Json);

  expect(Root.ProjectId, "the project id").toBe(Ids.ProjectId);
  expect(Root.HumanId, "the human id").toBe(Ids.HumanId);
  expect(Root.PasskeyId).toBe(Ids.PasskeyId);
  expect(Root.PresenceRefused).toBe(Errors.PresenceRefused);
  expect(Object.keys(Root.Presence).toSorted()).toEqual([
    "Assertion",
    "Holders",
    "Policy",
    "Present",
    "Registration",
    "RegistrationResponse",
    "check",
    "fingerprint",
    "message",
    "read",
    "registered",
  ]);
  expect(Root.KeyId, "the key id").toBe(Ids.KeyId);
  expect(Root.Kind, "the kind").toBe(Key.Kind);
  expect(Root.Project, "the project").toBe(Project.Project);
  expect(Root.ChangeRefused, "the refusal").toBe(Errors.ChangeRefused);
  expect(Root.Signed.make, "Signed.make").toBe(Signed.make);
  expect(Root.Signed.Signed, "Signed.Signed").toBe(Signed.Signed);
  expect(Root.Change.text, "Change.text").toBe(Change.text);
  expect(Root.Change.read, "Change.read").toBe(Change.read);
  expect(Root.AgentId, "the agent id").toBe(Ids.AgentId);
  expect(Root.AgentName, "the agent name").toBe(Ids.AgentName);
  expect(Root.Sender, "the sender").toBe(SenderFile.Sender);
  expect(Root.readOrigin, "the slot reader").toBe(Sent.readOrigin);
  expect(Root.SignInRefused, "the sign-in refusal").toBe(Errors.SignInRefused);
  expect(Root.UnknownKey, "the unknown key").toBe(Errors.UnknownKey);
  expect(Root.SignIn.check, "SignIn.check").toBe(SignIn.check);
  expect(Root.SignIn.prove, "SignIn.prove").toBe(SignIn.prove);
  expect(Root.SignIn.Challenge, "SignIn.Challenge").toBe(SignIn.Challenge);
  expect(Root.SignIn.Proof, "SignIn.Proof").toBe(SignIn.Proof);
  expect(Root.SignIn.fromBytes, "SignIn.fromBytes").toBe(SignIn.fromBytes);

  // The types the root gives: this line does not compile without them.
  const types: [
    Root.Agent?,
    Root.Key?,
    Root.Human?,
    Root.Invite?,
    Root.Signer<never, never>?,
    Root.Sender?,
    Root.Link?,
  ] = [];
  expect(
    types,
    "the types Agent, Key, Human, Invite, Signer, Sender and Link are the root's",
  ).toEqual([]);

  // Nothing of internal/: none of its functions, at the root or one level into any of its names.
  const reached = Object.values(Root).flatMap((each) =>
    Predicate.isObject(each) ? [each, ...Object.values(each)] : [each],
  );

  for (const [file, internal] of [
    ["accept.ts", Accept],
    ["ed25519.ts", Curve],
    ["held.ts", Held],
    ["words.ts", Words],
  ] as const) {
    for (const [name, inner] of Object.entries(internal)) {
      expect(
        reached.includes(inner),
        `internal/${file}'s ${name} is not reachable from the root`,
      ).toBe(false);
    }
  }
});

/** The package's product files: the source files that are not tests or test support, as paths from the source folder. */
const sources = (): ReadonlyArray<string> =>
  readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"),
  );

/** One import or re-export of a file: where from, the names it takes (`*` for a namespace or a whole re-export, or `default`), and whether it is a dynamic
 * import whose module is no quoted string. */
interface Import {
  readonly from: string;
  readonly names: ReadonlyArray<string>;
  readonly dynamic: boolean;
}

/** What an import entry takes: its name, `*` for a namespace or a whole re-export, or `default`. */
const taken = (name: { readonly kind: string; readonly name: string | null }): string =>
  name.kind === "Name" && name.name !== null
    ? name.name
    : name.kind === "Default"
      ? "default"
      : "*";

/** A parsed product file: its imports and re-exports, and every name its code reads as a variable. */
interface Parsed {
  readonly imports: ReadonlyArray<Import>;
  readonly references: ReadonlyArray<string>;
}

/** The nodes whose name, when not computed, is a property's name and no reference: `a.process`, `{ crypto: 1 }`, a class member. */
const NAMED = new Set(["MemberExpression", "Property", "PropertyDefinition", "MethodDefinition"]);

/** The names of the global object itself: a property read on one of these is a read of the global of that name. */
const GLOBAL_OBJECTS = ["globalThis", "self", "window", "global"];

/** The global a member expression reads through the global object, as `globalThis.crypto` or `self["crypto"]`, or `undefined`. */
const globalRead = (node: object): string | undefined => {
  if (
    !Predicate.hasProperty(node, "type") ||
    node.type !== "MemberExpression" ||
    !Predicate.hasProperty(node, "object")
  ) {
    return undefined;
  }

  const target = node.object;
  const onGlobal =
    Predicate.isObject(target) &&
    Predicate.hasProperty(target, "type") &&
    target.type === "Identifier" &&
    Predicate.hasProperty(target, "name") &&
    GLOBAL_OBJECTS.includes(String(target.name));
  const property = Predicate.hasProperty(node, "property") ? node.property : undefined;

  if (!onGlobal || !Predicate.isObject(property)) {
    return undefined;
  }

  if (
    Predicate.hasProperty(property, "type") &&
    property.type === "Identifier" &&
    Predicate.hasProperty(property, "name")
  ) {
    return Predicate.hasProperty(node, "computed") && node.computed === true
      ? undefined
      : String(property.name);
  }

  return Predicate.hasProperty(property, "value") && Predicate.isString(property.value)
    ? property.value
    : undefined;
};

/**
 * Every name a syntax tree reads as a variable, found by walking every node. A property's name is skipped: `g.process` reads `g`, not the
 * global `process` (Stryker's instrumentation writes `g.process.env`, CI run 46367227089). A property read on the global object itself,
 * as `globalThis.crypto`, is a read of that global.
 */
const referencesIn = (node: unknown, found: Array<string>): Array<string> => {
  if (Array.isArray(node)) {
    for (const each of node) {
      referencesIn(each, found);
    }
  } else if (Predicate.isObject(node)) {
    if (
      Predicate.hasProperty(node, "type") &&
      node.type === "Identifier" &&
      Predicate.hasProperty(node, "name")
    ) {
      found.push(String(node.name));
    }

    const throughGlobal = globalRead(node);

    if (throughGlobal !== undefined) {
      found.push(throughGlobal);
    }

    const named =
      Predicate.hasProperty(node, "type") &&
      NAMED.has(String(node.type)) &&
      Predicate.hasProperty(node, "computed") &&
      node.computed === false;

    for (const [key, value] of Object.entries(node)) {
      if (!(named && (key === "property" || key === "key"))) {
        referencesIn(value, found);
      }
    }
  }

  return found;
};

/** One file of the source folder, read by a real TypeScript parser (oxc's: TypeScript 7 ships none callable in process). */
const parse = (file: string): Parsed => {
  const text = readFileSync(join(root, "src", file), "utf8");
  const { module, program, errors } = parseSync(file, text);

  expect(errors, `${file} parses`).toEqual([]);

  return {
    imports: [
      ...module.staticImports.map((each) => ({
        from: each.moduleRequest.value,
        names: each.entries.map((entry) => taken(entry.importName)),
        dynamic: false,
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
            : [
                {
                  from: entry.moduleRequest.value,
                  names: [taken(entry.importName)],
                  dynamic: false,
                },
              ],
        ),
      ),
    ],
    references: referencesIn(program, []),
  };
};

const isNode = (from: string): boolean => from.startsWith("node:") || builtinModules.includes(from);

/** The globals a product file never reads: the platform's crypto, a console, the process and Node's byte buffer. */
const GLOBALS = [part("cry", "pto"), part("con", "sole"), part("pro", "cess"), part("Buf", "fer")];

/** The Ledger's names the core may take: its three failures, by name. */
const LEDGER_NAMES = ["BadRow", "StorageFailed", "Unreachable"];

/** The local files the /ledger and /program entry points may import: Identity's core, with the sign-in its Ledger sign-in checks by (ticket 2091), never /memory, /test or test support. */
const CORE = [
  "./Change.ts",
  "./Errors.ts",
  "./Ids.ts",
  "./internal/ed25519.ts",
  "./internal/held.ts",
  "./internal/words.ts",
  "./Kept.ts",
  "./Membership.ts",
  "./MembershipLog.ts",
  "./Project.ts",
  "./Sender.ts",
  "./Sent.ts",
  "./Signed.ts",
  "./SignIn.ts",
];

// L1. Plant: import `Diagnostics` in `Linking.ts`; import `effect/cli` in `Linking.ts`; import `Failure` in `Errors.ts`; write
// `import * as Ledger from "@kalfa/ledger"`; import `BadRow` in `Membership.ts`; import `@kalfa/ledger/memory`
// or `MemoryLog.ts` in `MembershipLedger.ts`.
it("L1 scenario: only Program.ts takes Program by name alongside Effect and Identity core, and other product files import no package of this repository but the Ledger's root, by name, only in Errors.ts (only Unreachable, StorageFailed and BadRow) and in MembershipLedger.ts (which imports no /memory, /test or test support), and Diagnostics' Diagnostic and Diagnostics entries and effect/cli only in cli.ts, which no other product file imports; no telemetry, no Node module and no effect/crypto, every dynamic import names a quoted module, and no product file reads the global crypto, console, process or Buffer", () => {
  // scenario: the package's product files at head; no generated input says what a file imports.
  const files = sources();

  expect(files, "the files the law reads").toEqual(
    expect.arrayContaining([
      "index.ts",
      "Accounts.ts",
      "AccountsTest.ts",
      "cli.ts",
      "Device.ts",
      "Errors.ts",
      "Ids.ts",
      "Linking.ts",
      "LinkTest.ts",
      "Membership.ts",
      "MembershipLedger.ts",
      "MembershipLog.ts",
      "MembershipTest.ts",
      "Memory.ts",
      "MemoryAccounts.ts",
      "MemoryLog.ts",
      "Program.ts",
      "Presence.ts",
      "Project.ts",
      join("internal", "webauthn.ts"),
      "Sheet.ts",
      "Test.ts",
      "Signed.ts",
      "Sent.ts",
      join("internal", "ed25519.ts"),
      join("internal", "held.ts"),
      join("internal", "words.ts"),
    ]),
  );

  for (const file of files) {
    const { imports, references } = parse(file);

    for (const { from, names, dynamic } of imports) {
      const where = `${file} imports ${names.join(", ")} from ${from}`;

      expect(dynamic, `${where}: a dynamic import names its module as a quoted string`).toBe(false);
      expect(isNode(from), `${where}: no Node module`).toBe(false);
      expect(from.startsWith("@opentelemetry/"), `${where}: no telemetry`).toBe(false);
      expect(
        from === "effect/crypto" || from.startsWith("effect/crypto/"),
        `${where}: no effect/crypto`,
      ).toBe(false);
      expect(
        from !== "./cli.ts" || file === "cli.ts",
        `${where}: no product file reaches the command`,
      ).toBe(true);

      if (from === "effect/cli" || from.startsWith("effect/cli/")) {
        expect(file, `${where}: only the command imports effect/cli`).toBe("cli.ts");
      }

      if (from === DIAGNOSTICS || from.startsWith(`${DIAGNOSTICS}/`)) {
        expect(file, `${where}: only the command reports through Diagnostics`).toBe("cli.ts");
        expect(
          [`${DIAGNOSTICS}/Diagnostic`, `${DIAGNOSTICS}/Diagnostics`],
          `${where}: its Diagnostic and Diagnostics entries`,
        ).toContain(from);
        continue;
      }

      if (file === "Program.ts") {
        if (from === PROGRAM) {
          expect(names, where).toEqual(["Program"]);
        } else {
          expect(["effect", ...CORE], where).toContain(from);
        }
        continue;
      }

      if (!OURS.some((scope) => from.startsWith(scope))) {
        continue;
      }

      // The `/github` entry point's one import of the GitHub client: L4 reads it.
      if (file === "GitHubAccounts.ts" && from === GITHUB) {
        continue;
      }

      expect(
        ["Errors.ts", "MembershipLedger.ts"],
        `${where}: Errors.ts and the /ledger entry point are the files that import the Ledger`,
      ).toContain(file);
      expect(from, `${where}: this file imports only the Ledger root from this repository`).toBe(
        LEDGER,
      );
      expect(
        names.includes("*") || names.includes("default"),
        `${where}: the Ledger's root by name`,
      ).toBe(false);

      if (file === "Errors.ts") {
        expect(
          names.filter((name) => !LEDGER_NAMES.includes(name)),
          `${where}: the Ledger's three failures by name, and nothing else`,
        ).toEqual([]);
      }
    }

    if (file === "MembershipLedger.ts") {
      expect(
        imports
          .map(({ from }) => from)
          .filter((from) => from.startsWith(".") && !CORE.some((core) => from === core)),
        `${file} imports Identity's core files and none of /memory, /test or test support`,
      ).toEqual([]);
    }

    expect(
      references.filter((name) => GLOBALS.includes(name)),
      `${file} reads no global crypto, console, process or Buffer`,
    ).toEqual([]);
  }
});

// L1 pinned. Plant: walk a non-computed property's name as a reference (Stryker's `g.process` reads as the global); skip every member
// expression whole (`process.env` reads as nothing); skip a property read on the global object (`globalThis.crypto` reads as nothing).
it("L1 pinned: a property's name is no global read, as Stryker's instrumentation writes `g.process.env`, and a free `process`, `crypto`, `console` or `Buffer` is one, as is one read on globalThis, self, window or global", () => {
  // pinned: CI run 46367227089, Stryker's dry run failed L1 on the `g.process.env` its preamble writes into every product file.
  const read = (text: string) =>
    referencesIn(parseSync("pinned.ts", text).program, []).filter((name) => GLOBALS.includes(name));

  expect(
    read(
      "var g = globalThis; if (g.process && g.process.env) { g.console = { crypto: g.Buffer }; } class A { process = 1; crypto() {} }",
    ),
    "property names and keys",
  ).toEqual([]);
  expect(
    read(
      "const a = process.env; crypto.subtle; console.log(1); const b = { k: Buffer }; const c = x[process];",
    ),
    "free reads",
  ).toEqual(["process", "crypto", "console", "Buffer", "process"]);
  // The review's case: `globalThis.crypto.subtle` in internal/ed25519.ts read as nothing once property names were skipped.
  expect(
    read(
      'globalThis.crypto.subtle; self.console.log(1); window.Buffer; global.process.env; globalThis["crypto"]; const k = { globalThis: 1 }.crypto;',
    ),
    "reads on the global object",
  ).toEqual(["crypto", "console", "Buffer", "process", "crypto"]);
});

// L2. Plant: import `@noble/curves/ed25519.js` in `Project.ts`; import `@scure/bip39` in `Sheet.ts`; import `@noble/curves/ed25519.js` in
// `internal/words.ts`.
it("L2 scenario: only internal/ed25519 and webauthn use curves, only internal/words and webauthn use hashes, only words uses bip39, each package checked on its own", () => {
  // scenario: as L1. Test support may take scure's word list as data: it is no product file.
  const importers = (scope: string) =>
    sources()
      .filter((file) =>
        parse(file).imports.some(({ from }) => from === scope || from.startsWith(`${scope}/`)),
      )
      .toSorted();

  expect(importers(NOBLE_CURVES), "the two curve modules").toEqual([
    join("internal", "ed25519.ts"),
    join("internal", "webauthn.ts"),
  ]);
  expect(importers(NOBLE_HASHES), "the two hash modules").toEqual([
    join("internal", "webauthn.ts"),
    join("internal", "words.ts"),
  ]);
  expect(importers(SCURE_BIP39), "the one file that holds the word list").toEqual([
    join("internal", "words.ts"),
  ]);
});

/** A file's local imports that are test support, as paths from the source folder. */
const supportImports = (file: string): ReadonlyArray<string> =>
  parse(file)
    .imports.filter(({ from }) => from.startsWith("./") && from.endsWith(".test-support.ts"))
    .map(({ from }) => from.slice(2));

// L3. Plant: import `@kalfa/diagnostics/TestDiagnostics` in `Link.test-support.ts`; import `BadRow` from `@kalfa/ledger` in `MembershipTest.ts`; import
// `Log.test-support.ts` from `MembershipTest.ts`; import `@kalfa/ledger` in
// `AccountsTest.ts`.
it("L3 scenario: /memory and /test stand alone: Memory.ts, Test.ts, the files they re-export (MemoryLog.ts, MemoryAccounts.ts, MembershipTest.ts, AccountsTest.ts and LinkTest.ts) and every test-support file they reach through local imports import no package of this repository", () => {
  // scenario: as L1, followed through the test-support files the entry points import. The two entry files re-export these four files and no other.
  const ENTRIES = ["Memory.ts", "Test.ts"];
  const REEXPORTED = [
    "AccountsTest.ts",
    "LinkTest.ts",
    "MembershipTest.ts",
    "MemoryAccounts.ts",
    "MemoryLog.ts",
  ];
  const local = (file: string) =>
    parse(file)
      .imports.filter(({ from }) => from.startsWith("./"))
      .map(({ from }) => from.slice(2));

  expect(
    [...new Set(ENTRIES.flatMap(local))].toSorted(),
    "the entry files re-export these five files and no other",
  ).toEqual(REEXPORTED);

  const reached = new Set<string>([...ENTRIES, ...REEXPORTED]);
  const queue = [...reached];

  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const next of supportImports(file)) {
      if (!reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }

  expect([...reached].toSorted(), "the files the law reads").toEqual([
    "Accounts.test-support.ts",
    "AccountsTest.ts",
    "Agents.test-support.ts",
    "History.test-support.ts",
    "Invite.test-support.ts",
    "Keys.test-support.ts",
    "Link.test-support.ts",
    "LinkTest.ts",
    "Links.test-support.ts",
    "MembershipTest.ts",
    "Memory.ts",
    "MemoryAccounts.ts",
    "MemoryLog.ts",
    "Recovery.test-support.ts",
    "SignIn.test-support.ts",
    "Test.ts",
  ]);

  for (const file of reached) {
    for (const { from, names } of parse(file).imports) {
      expect(
        OURS.some((scope) => from.startsWith(scope)),
        `${file} imports ${names.join(", ")} from ${from}: no package of this repository`,
      ).toBe(false);
    }
  }
});

/** The local files the `/github` entry point may import: the port, its failures and its ids. */
const GITHUB_LOCAL = ["./Accounts.ts", "./Errors.ts", "./Ids.ts"];

// L4. Plant: import `@kalfa/github/live` in `GitHubAccounts.ts`; import `./MemoryAccounts.ts` in it; import it in `Linking.ts`; declare
// `GitHub.route("POST /login/oauth/access_token", ...)` in it.
it("L4 scenario: GitHubAccounts.ts is the only product file that imports the GitHub client, and only its root; it imports only effect, the client and Accounts.ts, Errors.ts and Ids.ts, declares exactly one route and names no /login/ path, and no other product file imports it", () => {
  // scenario: the package's product files at head; no generated input says what a file imports.
  const ENTRY = "GitHubAccounts.ts";

  for (const file of sources()) {
    for (const { from, names } of parse(file).imports) {
      const where = `${file} imports ${names.join(", ")} from ${from}`;

      if (from === GITHUB || from.startsWith(`${GITHUB}/`)) {
        expect(file, `${where}: only the /github entry point imports the GitHub client`).toBe(
          ENTRY,
        );
        expect(from, `${where}: only its root`).toBe(GITHUB);
      }

      expect(
        from !== `./${ENTRY}`,
        `${where}: no product file reaches the /github entry point`,
      ).toBe(true);
    }
  }

  const text = readFileSync(join(root, "src", ENTRY), "utf8");

  expect(
    parse(ENTRY)
      .imports.map(({ from }) => from)
      .filter((from) => from !== "effect" && from !== GITHUB && !GITHUB_LOCAL.includes(from)),
    `${ENTRY} imports only effect, the GitHub client and the core's port, failures and ids`,
  ).toEqual([]);
  expect(text.match(/\broute\(/gu)?.length ?? 0, `${ENTRY} declares exactly one route`).toBe(1);
  expect(text.includes("/login/"), `${ENTRY} names no /login/ path`).toBe(false);
});
