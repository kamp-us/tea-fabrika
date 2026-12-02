// K1 to K3: what the package's own files say. K1 reads the manifest at head, K2 the root entry point, K3 what every entry point but `/github` (K4, in its own tests) and the internal write file export. They run in memory on every pull request.
// The package stands alone (decision on small libraries usable alone): it depends on three other packages of this repository, source control, the
// settings engine and diagnostics (for the hidden cause of an error), and takes GitHub's client only as an optional peer, for its `/github` entry point
// (decision 0048). The words K1 looks for are written
// in pieces, so this file does not hold them whole.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as AccessGrant from "./AccessGrant.ts";
import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as ChangeRequests from "./ChangeRequests.ts";
import * as Check from "./Check.ts";
import * as CodeHost from "./CodeHost.ts";
import * as CodeHostTestEntry from "./CodeHostTest.ts";
import * as Comment from "./Comment.ts";
import * as Errors from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import * as HostCommit from "./HostCommit.ts";
import * as HostSettings from "./HostSettings.ts";
import * as Codehost from "./index.ts";
import * as InternalWrite from "./internal/write.ts";
import * as Issue from "./Issue.ts";
import * as MemoryHostEntry from "./MemoryHost.ts";
import * as Read from "./Read.ts";
import * as RepositoryPath from "./RepositoryPath.ts";
import * as Review from "./Review.ts";
import * as Settings from "./Settings.ts";
import * as Write from "./Write.ts";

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
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.Record(Schema.String, Schema.Struct({ optional: Schema.optionalKey(Schema.Boolean) })),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.String),
});

const manifest = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(readFileSync(join(root, "package.json"), "utf8"));

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// K1. Plant: drop `@kalfa/diagnostics` from the dependencies; add `@kalfa/github` to the dependencies; make the `@kalfa/github` peer required; drop `./github` from the exports; drop `./test` from the
// exports; make `vitest` a required peer; point `./memory` at another file; move `@kalfa/git` to the dev dependencies; make the package public;
// add `@kalfa/permissions` as a dev dependency.
it("K1 scenario: the manifest is a private package whose only kalfa dependencies are source control, the settings engine and diagnostics, with GitHub's client only as an optional peer and a dev dependency, effect as a peer and the test tools as optional peers, and the root, memory, test, github and manifest exports, each to a file that exists", () => {
  // scenario: the package's own manifest at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(devOnly(found.devDependencies)),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  const github = part("@kal", "fa/github");

  expect(found.name).toBe(part("@kal", "fa/codehost"));
  expect(found.private, "private").toBe(true);
  expect(
    named.filter(
      (name) =>
        name !== part("@kal", "fa/git") &&
        name !== part("@kal", "fa/config") &&
        name !== part("@kal", "fa/diagnostics") &&
        name !== github &&
        [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope)),
    ),
    "no other package of this repository",
  ).toEqual([]);
  expect(found.dependencies, "source control, the settings engine and diagnostics are the dependencies").toEqual({
    [part("@kal", "fa/config")]: "workspace:*",
    [part("@kal", "fa/diagnostics")]: "workspace:*",
    [part("@kal", "fa/git")]: "workspace:*",
  });
  expect(
    [devOnly(found.devDependencies), found.peerDependencies, found.optionalDependencies ?? {}].flatMap((each) =>
      Object.keys(each).filter((name) =>
        [part("@kal", "fa/config"), part("@kal", "fa/diagnostics"), part("@kal", "fa/git")].includes(name),
      ),
    ),
    "and only a dependency",
  ).toEqual([]);
  expect(
    Object.keys(found.peerDependencies).toSorted(),
    "effect, GitHub's client and the two test tools are the peers",
  ).toEqual(["@effect/vitest", github, "effect", "vitest"]);
  expect(found.peerDependencies[github], "GitHub's client, from this repository").toBe("workspace:*");
  expect(found.peerDependenciesMeta[github], "GitHub's client is optional: only `/github` needs it").toEqual({
    optional: true,
  });
  expect(found.devDependencies[github], "and a dev dependency, for the laws").toBe("workspace:*");
  expect(
    [found.dependencies ?? {}, found.optionalDependencies ?? {}].flatMap((each) => Object.keys(each)),
    "and nothing else",
  ).not.toContain(github);
  expect(found.peerDependenciesMeta["@effect/vitest"], "the test runner is optional").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["vitest"], "and so is vitest").toEqual({ optional: true });
  expect(found.peerDependenciesMeta["effect"]?.optional, "effect is not").not.toBe(true);
  // An access grant takes the app's proof by its object, so the package needs neither Permissions nor the Ledger (decision 0057).
  expect(
    [found.dependencies ?? {}, found.devDependencies, found.peerDependencies, found.optionalDependencies ?? {}]
      .flatMap((each) => Object.keys(each))
      .filter((name) => name === part("@kal", "fa/permissions") || name === part("@kal", "fa/ledger")),
    "no Permissions and no Ledger, in any kind of dependency",
  ).toEqual([]);
  expect(found.exports, "the entry points, each to its source file").toEqual({
    ".": "./src/index.ts",
    "./memory": "./src/MemoryHost.ts",
    "./test": "./src/CodeHostTest.ts",
    "./github": "./src/github/CodeHostGitHub.ts",
    "./package.json": "./package.json",
  });

  for (const target of Object.values(found.exports)) {
    expect(existsSync(join(root, target)), `${target} is a file`).toBe(true);
  }
});

// K2. Plant: leave `Errors` out of the root; export a copy of `Read` and not the module itself; leave `Write` out of the root; export a copy of
// `Comment`; leave `Issue` out of the root; export a copy of `AccessGrant`; leave `Author` out of the root, or export a copy of it.
it("K2 scenario: the root entry point gives the modules of the core, the very ones their files make", () => {
  // scenario: the root entry point at head; no generated input says what a module re-exports.
  expect(Codehost.Check, "the checks").toBe(Check);
  expect(Codehost.Review, "the reviews").toBe(Review);
  expect(Codehost.CodeHost, "the service").toBe(CodeHost);
  expect(Codehost.Read, "the reads").toBe(Read);
  expect(Codehost.ChangeRequest, "the change requests").toBe(ChangeRequest);
  expect(Codehost.ChangeRequests, "the change request calls").toBe(ChangeRequests);
  expect(Codehost.HostAccount, "the host account").toBe(HostAccount);
  expect(Codehost.RepositoryPath, "the repository path").toBe(RepositoryPath);
  expect(Codehost.Errors, "the errors").toBe(Errors);
  expect(Codehost.Settings, "the settings").toBe(Settings);
  expect(Codehost.Write, "the writes").toBe(Write);
  expect(Codehost.HostCommit, "the host commit").toBe(HostCommit);
  expect(Codehost.HostSettings, "the host settings model").toBe(HostSettings);
  expect(Codehost.Comment, "the comment").toBe(Comment);
  expect(Codehost.Issue, "the issue").toBe(Issue);
  expect(Codehost.AccessGrant, "the access grant").toBe(AccessGrant);
  expect(Codehost.Author, "the author").toBe(Author);
});

// K3. Plant: export a shared writer from `CodeHost.ts`; export `writerOf` at the top of the root entry point; export the reader of a write's ask from
// `internal/write.ts`; export `writerOf` from `/memory` or `/test`; export the memory host's `open` or its `Controls` class from `/memory`.
it("K3 scenario: every entry point of the manifest gives exactly its own names, the root's CodeHost the reading service, the writer tags, repository variables, and make, Write only the constructors, and the internal write file the write classes, Write and writerOf, and no reader", () => {
  // scenario: a module's export list is one fixed value; no generated input says what a module exports.
  const entries: Readonly<Record<string, readonly [module: object, names: ReadonlyArray<string>]>> = {
    ".": [
      Codehost,
      [
        "AccessGrant",
        "Author",
        "ChangeRequest",
        "ChangeRequests",
        "Check",
        "CodeHost",
        "Comment",
        "Errors",
        "HostAccount",
        "HostCommit",
        "HostSettings",
        "Issue",
        "Read",
        "RepositoryPath",
        "Review",
        "Settings",
        "Write",
      ],
    ],
    "./memory": [
      MemoryHostEntry,
      [
        "BadHost",
        "MemoryHost",
        "Unclear",
        "add",
        "addReview",
        "answer",
        "answerGrants",
        "change",
        "clear",
        "comment",
        "commit",
        "dismissReview",
        "empty",
        "fail",
        "failGrants",
        "file",
        "get",
        "give",
        "grantAs",
        "grants",
        "handOut",
        "hold",
        "hostSettings",
        "install",
        "layer",
        "markMerged",
        "point",
        "putHostSettings",
        "revoke",
        "setCheck",
        "setHostSettings",
        "trouble",
        "update",
        "watch",
      ],
    ],
    "./test": [
      CodeHostTestEntry,
      [
        "CHANGE_REQUEST_LAWS",
        "COMMENT_LAWS",
        "COMMIT_LAWS",
        "GRANT_LAWS",
        "HOST_SETTINGS_LAWS",
        "LAWS",
        "POST_CHECK_LAWS",
        "PUT_HOST_SETTINGS_LAWS",
        "REVIEW_CHECK_LAWS",
        "WATCH_LAWS",
        "accessGrants",
        "changeRequests",
        "comments",
        "hostCommits",
        "hostSettings",
        "lawsRun",
        "postChecks",
        "putHostSettings",
        "reviewChecks",
        "suite",
        "watches",
      ],
    ],
  };

  // `/github` is checked by K4 in `github/CodeHostGitHub.test.ts`: the core's tests do not import the GitHub adapter.
  expect(
    Object.keys(manifest().exports)
      .filter((each) => each !== "./package.json")
      .toSorted(),
    "every entry point of the manifest is checked, here or by K4",
  ).toEqual([...Object.keys(entries), "./github"].toSorted());

  for (const [entry, [module, names]] of Object.entries(entries)) {
    expect(Object.keys(module).toSorted(), `${entry}: exactly its own names, and no writer`).toEqual(names.toSorted());
  }

  expect(
    Object.keys(Codehost.CodeHost).toSorted(),
    "the root's CodeHost: no writer a program could write past the app's with",
  ).toEqual(
    [
      "CloseWriter",
      "CodeHost",
      "CommentWriter",
      "CommitWriter",
      "HostSettingsWriter",
      "OpenWriter",
      "PostCheckWriter",
      "RepositoryVariables",
      "make",
    ].toSorted(),
  );
  expect(Object.keys(Codehost.Write).toSorted(), "the root's Write: the class alone").toEqual(["Write"]);
  expect(Object.keys(InternalWrite).toSorted(), "the internal write file: no reader of what a value holds").toEqual(
    [
      "CloseWrite",
      "CommentWrite",
      "CommitWrite",
      "OpenWrite",
      "PostCheckWrite",
      "PutHostSettingsWrite",
      "Write",
      "writerOf",
    ].toSorted(),
  );
});

it("CR8 scenario: the change request calls expose only their ask and three operations", () => {
  expect(Object.keys(Codehost.ChangeRequests).toSorted()).toEqual(["OpenAsk", "close", "open", "openOrFind"]);
  expect(Codehost.ChangeRequests.OpenAsk).toBe(ChangeRequest.OpenAsk);
});

it("PC8 scenario: the Check namespace exposes the post schema and helper but no write machinery", () => {
  expect(Object.keys(Codehost.Check).toSorted()).toEqual([
    "Check",
    "CheckName",
    "CheckPost",
    "CheckSet",
    "CheckState",
    "postCheck",
  ]);
});

it("HS8 scenario: the root exposes the settings value, patch, writer and bare refusal without settings controls or a vendor route", () => {
  expect(Object.keys(Codehost.HostSettings).toSorted()).toEqual(["HostSettings", "Patch", "putHostSettings"]);
  expect(Object.keys(Codehost.Read)).toEqual(["Read"]);
  expect(Object.keys(Codehost.Write.Write).toSorted()).toEqual([
    "close",
    "comment",
    "commit",
    "open",
    "postCheck",
    "putHostSettings",
  ]);
  expect(Codehost.Errors.SettingRefused).toBeTypeOf("function");
  expect(Object.keys(Codehost.Errors.SettingRefused.fields)).toEqual(["_tag"]);
});

it("CW7 scenario: the mock watch is exposed only on the memory entry point", () => {
  expect(MemoryHostEntry.watch).toBeTypeOf("function");
  expect(Codehost).not.toHaveProperty("watch");
  expect(Codehost.CodeHost).not.toHaveProperty("watch");
});
