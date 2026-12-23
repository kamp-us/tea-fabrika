// K2 and K3: what the package's own entry points give. K2 reads the root entry point, K3 what every entry point but
// `/github` (K4) and `/github/webhook` (DE4), in their own tests, and the internal write file export. They run in memory on every pull request.
// What the package publishes, and which packages of this repository it may import, is held by its build
// (tsdown.config.ts) and the layer rules, not here.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import * as AccessGrant from "./AccessGrant.ts";
import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as ChangeRequests from "./ChangeRequests.ts";
import * as Check from "./Check.ts";
import { withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import * as Comment from "./Comment.ts";
import * as Errors from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import * as HostCommit from "./HostCommit.ts";
import * as HostSettings from "./HostSettings.ts";
import * as Codehost from "./index.ts";
import * as InternalWrite from "./internal/write.ts";
import * as Issue from "./Issue.ts";
import * as LocalEntry from "./local/index.ts";
import { host, localSettings, world } from "./local/LocalHost.test-support.ts";
import * as MemoryHostEntry from "./MemoryHost.ts";
import * as Read from "./Read.ts";
import * as RepositoryPath from "./RepositoryPath.ts";
import * as Review from "./Review.ts";
import * as Settings from "./Settings.ts";
import * as Write from "./Write.ts";

// K3 reads only the manifest's `exports`, so it covers a new entry point and pins nothing else of the manifest.
const Exports = Schema.Struct({ exports: Schema.Record(Schema.String, Schema.String) });

const exportsAtHead = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Exports))(
    readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
  ).exports;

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
// `internal/write.ts`; export `writerOf` from `/memory`; export the memory host's `open` or its `Controls` class from `/memory`; add an
// entry point to the manifest with no row here; export the local host's store or catch-up from `/local`.
it("K3 scenario: every entry point of the manifest gives exactly its own names, the root's CodeHost the reading service, the writer tags, repository variables, and make, Write only the constructors, and the internal write file the write classes, Write and writerOf, and no reader", () => {
  // scenario: a module's export list is one fixed value; no generated input says what a module exports.
  const entries: Readonly<Record<string, readonly [module: object, names: ReadonlyArray<string>]>> =
    {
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
          "RefRule",
          "RefRuleSettings",
          "RepositoryPath",
          "Review",
          "Settings",
          "Subject",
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
          "addComment",
          "addReview",
          "answer",
          "answerGrants",
          "change",
          "changeComment",
          "changeIssue",
          "clear",
          "closes",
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
          "revoke",
          "setCheck",
          "setHostSettings",
          "trouble",
          "update",
          "watch",
        ],
      ],
      "./local": [
        LocalEntry,
        [
          "PatchSet",
          "PatchSetNumber",
          "PatchSets",
          "Queue",
          "RefRules",
          "Reviews",
          "layer",
          "pollInterval",
        ],
      ],
    };

  // `/github` is checked by K4 in `github/CodeHostGitHub.test.ts` and `/github/webhook` by DE4 in `github/Described.test.ts`: the core's tests do not import the GitHub adapter.
  expect(
    Object.keys(exportsAtHead())
      .filter((each) => each !== "./package.json")
      .toSorted(),
    "every entry point of the manifest is checked, here, by K4 or by DE4",
  ).toEqual([...Object.keys(entries), "./github", "./github/webhook"].toSorted());

  for (const [entry, [module, names]] of Object.entries(entries)) {
    expect(
      Object.keys(module).toSorted(),
      `${entry}: exactly its own names, and no writer`,
    ).toEqual(names.toSorted());
  }

  expect(
    Object.keys(Codehost.CodeHost).toSorted(),
    "the root's CodeHost: no writer a program could write past the app's with",
  ).toEqual(
    [
      "CloseNoteWriter",
      "CloseWriter",
      "CodeHost",
      "CommentWriter",
      "CommitWriter",
      "DeleteBranchWriter",
      "OpenWriter",
      "PostCheckWriter",
      "QueueWriter",
      "RepositoryVariables",
      "Watching",
      "WithdrawWriter",
      "make",
    ].toSorted(),
  );
  expect(Object.keys(Codehost.Write).toSorted(), "the root's Write: the class alone").toEqual([
    "Write",
  ]);
  expect(
    Object.keys(InternalWrite).toSorted(),
    "the internal write file: no reader of what a value holds",
  ).toEqual(
    [
      "CloseNoteWrite",
      "CloseWrite",
      "CommentWrite",
      "CommitWrite",
      "DeleteBranchWrite",
      "OpenWrite",
      "PostCheckWrite",
      "QueueWrite",
      "WithdrawWrite",
      "Write",
      "writerOf",
    ].toSorted(),
  );
});

it("CR8 scenario: the change request calls expose only their ask and four operations", () => {
  expect(Object.keys(Codehost.ChangeRequests).toSorted()).toEqual([
    "OpenAsk",
    "close",
    "noteClose",
    "open",
    "openOrFind",
  ]);
  expect(Codehost.ChangeRequests.OpenAsk).toBe(ChangeRequest.OpenAsk);
});

it("PC8 scenario: the Check namespace exposes the post schema and helper but no write machinery", () => {
  expect(Object.keys(Codehost.Check).toSorted()).toEqual([
    "Check",
    "CheckName",
    "CheckPost",
    "CheckSet",
    "CheckState",
    "CheckSummary",
    "postCheck",
  ]);
});

it("HS8 scenario: the root exposes the host settings value and patch, without settings controls or a vendor route", () => {
  expect(Object.keys(Codehost.HostSettings).toSorted()).toEqual(["HostSettings", "Patch"]);
  expect(Object.keys(Codehost.Read)).toEqual(["Read"]);
});

// CW7. Replaces the CW7 that kept `watch` off the root while only the memory host had one: every host now watches. GitHub's layer is
// checked in `github/CodeHostGitHub.watch.test.ts`, since the core's tests do not import the GitHub adapter. Plant: give the local
// layer a service built without `make` and without `watch`; leave `Watching` off `CodeHost.ts`; drop `watch` from `/memory`.
it.effect(
  "CW7 scenario: the root service watches: Watching is on the root's CodeHost module, the memory and local layers each give a watch, and the memory entry point keeps its own",
  () =>
    Effect.gen(function* () {
      expect(MemoryHostEntry.watch, "the memory entry point keeps its own watch").toBeTypeOf(
        "function",
      );
      expect(Codehost.CodeHost.Watching, "the root's CodeHost module gives Watching").toBe(
        CodeHost.Watching,
      );
      expect(Codehost.CodeHost.Watching.Polled).toBeTypeOf("function");
      expect(Codehost.CodeHost.Watching.Pushed).toBeTypeOf("function");
      const memory = yield* CodeHost.CodeHost.pipe(
        Effect.provide(MemoryHostEntry.layer(MemoryHostEntry.empty, withMost(10))),
      );
      expect(memory.watch, "the memory layer").toBeTypeOf("function");
      const local = yield* CodeHost.CodeHost.pipe(
        Effect.provide(
          Layer.provide(host(localSettings(withMost(10))), world({ repositories: [] })),
        ),
      );
      expect(local.watch, "the local layer").toBeTypeOf("function");
    }),
);
