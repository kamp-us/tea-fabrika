import { describe, expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
// T1, the owner's try: a host commit and access grants on the real GitHub, run once by a person who holds the GitHub App's private
// key. No agent holds it. The package's default Vitest config leaves out `*.integration.test.*`; CI's integration leg runs the
// package's `test:integration`, which collects this file too, and with the two key variables unset there the whole file skips.
//
// From the repo root, once, through the package's integration config (the key is the App's private key as PKCS#8 text;
// kalfa/github/docs/how-to/log-in-as-an-app.md says how to convert it):
//
//   KALFA_TRY_APP_ID=<the App's id> \
//   KALFA_TRY_APP_KEY="$(cat <path to the App's PKCS#8 key file>)" \
//   KALFA_TRY_REPOSITORY=kamp-us/tea-fabrika \
//     pnpm --dir kalfa/codehost exec vitest run --config vitest.integration.config.ts src/github/CodeHostGitHub.try.integration.test.ts
//
// It asks three grants and keeps what GitHub opened, then makes commits on a throwaway branch `try/codehost-2665-<8 hex>` with a
// grant of `push` alone, checks each outcome the plan expects with `expect.soft`, reads the commits back, and deletes the branch
// whatever happened. For a workflow file (steps 8 and 8b) it expects nothing and records what GitHub said: once with the grant, and
// once with an installation token that also holds `workflows: write`. No workflow runs on a push to a branch other than `main`. At the end it writes one JSON summary with Vitest's `annotate`: actions, outcomes, commit ids, branch and file
// names, the account name and true or false. It holds no token, no key and no expiry time, and a check before it is written holds
// that. The key and the id are read from the environment and handed only to `Login.App`, as a `Redacted`.
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as Settings from "@kalfa/github/Settings";
import {
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Random,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Base64 } from "effect/encoding";
import { FetchHttpClient } from "effect/http";

import * as AccessGrant from "../AccessGrant.ts";
import { withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as HostCommit from "../HostCommit.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import * as CodeHostSettings from "../Settings.ts";
import * as Write from "../Write.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { RepoInstallation } from "./Routes.ts";

const APP_ID = process.env["KALFA_TRY_APP_ID"];
const APP_KEY = process.env["KALFA_TRY_APP_KEY"];
const REPOSITORY = process.env["KALFA_TRY_REPOSITORY"] ?? "kamp-us/tea-fabrika";
/**
 * The steps are cut at 5 minutes, and Vitest gives up 2 minutes after that, so the branch's delete, which runs when the steps end or
 * are cut, always runs before Vitest gives up. Vitest's own default is 60 seconds, too short for about 100 requests in a row.
 */
const CUT = Duration.minutes(5);
const GIVE_UP = Duration.minutes(7);

const MISSING = APP_ID === undefined || APP_ID === "" || APP_KEY === undefined || APP_KEY === "";

// ---------------------------------------------------------------------------------------------------------
// The try's own routes: reads and moves the product never makes, sent with the grant's secret
// ---------------------------------------------------------------------------------------------------------

const ReadRef = GitHub.route("GET /repos/{owner}/{repo}/git/ref/{ref}", {
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});

const ForceRef = GitHub.route("PATCH /repos/{owner}/{repo}/git/refs/{ref}", {
  payload: Schema.Struct({ sha: Schema.String, force: Schema.Boolean }),
  success: Schema.Struct({ object: Schema.Struct({ sha: Schema.String }) }),
});

const DeleteRef = GitHub.route("DELETE /repos/{owner}/{repo}/git/refs/{ref}", {});

const ReadCommit = GitHub.route("GET /repos/{owner}/{repo}/git/commits/{commit_sha}", {
  success: Schema.Struct({
    message: Schema.String,
    tree: Schema.Struct({ sha: Schema.String }),
    parents: Schema.Array(Schema.Struct({ sha: Schema.String })),
    author: Schema.Struct({ name: Schema.String }),
    committer: Schema.Struct({ name: Schema.String }),
  }),
});

const ReadTree = GitHub.route("GET /repos/{owner}/{repo}/git/trees/{tree_sha}", {
  query: { recursive: Schema.String },
  success: Schema.Struct({
    tree: Schema.Array(
      Schema.Struct({ path: Schema.String, mode: Schema.String, sha: Schema.String }),
    ),
  }),
});

const ReadBlob = GitHub.route("GET /repos/{owner}/{repo}/git/blobs/{file_sha}", {
  success: Schema.Struct({ content: Schema.String }),
});

const ReadContent = GitHub.route("GET /repos/{owner}/{repo}/contents/{path}", {
  query: { ref: Schema.String },
  success: Schema.Struct({ content: Schema.String }),
});

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

/** The app's proof for the try's own asks: it allows every action asked. */
class TryProof extends Context.Service<TryProof, AccessGrant.Proof>()(
  "@kalfa/codehost/github/try/TryProof",
) {}

const encoder = new TextEncoder();

const path = (text: string): Path => Schema.decodeUnknownSync(Path)(text);

const branchName = (text: string): Ref.BranchName => Schema.decodeUnknownSync(Ref.BranchName)(text);

const commitId = (text: string): CommitId => Schema.decodeUnknownSync(CommitId)(text);

/** The bytes the try writes that are not UTF-8: «2665», a space, NUL, a space, 0xff, 0xfe. */
const BYTES = Uint8Array.from([...encoder.encode("«2665» "), 0, 0x20, 0xff, 0xfe]);

const MESSAGE =
  "try: a host commit through the Git Data API (2665)\n\nwritten by CodeHostGitHub.try.integration.test.ts\n";

/** What a write gave, as plain data with no cause: "a commit" with its id, or the error's tag and plain fields. */
const outcomeOf = (
  answer: Result.Result<CommitId, { readonly _tag: string }>,
): Readonly<Record<string, unknown>> =>
  Result.isSuccess(answer)
    ? { outcome: "a commit", id: answer.success }
    : {
        outcome: answer.failure._tag,
        ...Object.fromEntries(
          (["id", "path", "holds", "ref", "other"] as const).flatMap((key) =>
            Predicate.hasProperty(answer.failure, key) ? [[key, String(answer.failure[key])]] : [],
          ),
        ),
      };

/** A ClientError's status and GitHub's message, when `reason` is one. */
const clientError = (reason: unknown): Readonly<Record<string, unknown>> =>
  Schema.is(GitHub.ClientError)(reason) ? { status: reason.status, message: reason.message } : {};

/**
 * What GitHub said under a write's failure: the route that failed, the reason's tag, and for a ClientError its status and GitHub's
 * message; for a refused login, what refused it. It reads the hidden cause on purpose, as `Client.ts` allows, and a failure that is
 * the client's own (a login that failed as the layer was built) the same way. GitHub's message names a file or an App, never a token,
 * and the summary's check for secrets runs over it.
 */
const causeOf = (failure: unknown): Readonly<Record<string, unknown>> => {
  const cause =
    Predicate.hasProperty(failure, "cause") && Redacted.isRedacted(failure.cause)
      ? Redacted.value(failure.cause)
      : failure;

  if (Schema.is(GitHub.RateLimited)(cause)) {
    return { operation: cause.operation, reason: "RateLimited" };
  }

  if (!Schema.is(GitHub.GitHubError)(cause)) {
    return {};
  }

  const { operation, reason } = cause;
  const login = Schema.is(GitHub.LoginFailed)(reason)
    ? {
        login: reason.login,
        ...(Predicate.hasProperty(reason.cause, "_tag")
          ? { loginCause: String(reason.cause._tag) }
          : {}),
        ...(Schema.is(GitHub.GitHubError)(reason.cause) ? clientError(reason.cause.reason) : {}),
      }
    : {};

  return { operation, reason: reason._tag, ...clientError(reason), ...login };
};

/** A write's outcome and, when it failed, what GitHub said under it. */
const recorded = (
  answer: Result.Result<CommitId, { readonly _tag: string }>,
): Readonly<Record<string, unknown>> => ({
  ...outcomeOf(answer),
  ...(Result.isFailure(answer) ? causeOf(answer.failure) : {}),
});

describe.skipIf(MISSING)(
  `T1 the owner's try on the real GitHub${MISSING ? ": set KALFA_TRY_APP_ID and KALFA_TRY_APP_KEY to run the try" : ""}`,
  () => {
    it(
      "T1 scenario: three grants come back as asked, and commits on a throwaway branch give what the fake gives, then the branch is deleted",
      async ({ annotate }) => {
        // scenario: one real repository, one run by the owner; no generated input reaches the real GitHub.
        const repository = Schema.decodeUnknownSync(RepositoryPath)(REPOSITORY);
        const slash = repository.indexOf("/");
        const where = { owner: repository.slice(0, slash), repo: repository.slice(slash + 1) };
        const key = Redacted.make(APP_KEY ?? "");
        const settings = {
          apiUrl: Schema.decodeUnknownSync(Settings.ApiUrl)("https://api.github.com"),
          webUrl: Schema.decodeUnknownSync(Settings.WebUrl)("https://github.com"),
          pollInterval: Schema.decodeUnknownSync(Settings.PollInterval)("30 seconds"),
          redirects: Schema.decodeUnknownSync(Settings.Redirects)(20),
          // Well inside the 5 minute cut: a rate limit longer than this fails the step, and the branch is still deleted.
          longestWait: Schema.decodeUnknownSync(Settings.LongestWait)("1 minute"),
          rememberedAnswers: Option.getOrThrow(Settings.rememberedAnswers.default),
        };
        const live = GitHubLive.layer({
          login: new GitHub.Login.App({ appId: Number(APP_ID), key }),
          settings,
        }).pipe(Layer.provide(FetchHttpClient.layer), Layer.orDie);
        // Step 8b's login: one installation, this repository, and `workflows: write` beside `contents: write`. Its token lives inside
        // the layer, and the try never reads it. A login GitHub refuses fails the step, and is recorded.
        const withWorkflows = (installationId: number) =>
          GitHubLive.layer({
            login: new GitHub.Login.Installation({
              appId: Number(APP_ID),
              key,
              installationId,
              repositories: [where.repo],
              permissions: { contents: "write", workflows: "write" },
            }),
            settings,
          }).pipe(Layer.provide(FetchHttpClient.layer));
        const grantValues = {
          lasts: Schema.decodeUnknownSync(CodeHostSettings.Lasts)("1 hour"),
          wider: true,
        };
        const secrets: Array<string> = [];
        // Set by the release, once the branch is gone: it runs after the steps, whether they passed, failed or were cut short.
        const branch = { deleted: false };

        const askGrant = (actions: readonly [AccessGrant.Action, ...Array<AccessGrant.Action>]) => {
          const asked = AccessGrant.ask(repository, actions, { proof: TryProof });

          return AccessGrant.AccessGrants.use((grants) => grants.grant(asked)).pipe(
            Effect.provideService(TryProof, {
              object: AccessGrant.object(repository),
              actions: asked.actions,
            }),
            Effect.provide(CodeHostGitHub.grants(grantValues)),
            Effect.tap((grant) => Effect.sync(() => secrets.push(Redacted.value(grant.secret)))),
            Effect.result,
          );
        };

        const summary = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const now = yield* DateTime.now;

              // 1. Three grants: what was asked, what GitHub opened, for which repositories and account, and whether it ends within the hour.
              const asks = [["read", "comment"], ["read", "push"], ["push"]] as const;
              const grants = [];
              let push: AccessGrant.AccessGrant | undefined;

              for (const actions of asks) {
                const answer = yield* askGrant(actions);

                if (Result.isSuccess(answer)) {
                  const { given } = answer.success;

                  grants.push({
                    asked: actions,
                    gives: given.gives,
                    opened: given.actions,
                    repository: given.repository,
                    account: given.account.name,
                    endsWithinTheHour: DateTime.isLessThanOrEqualTo(
                      given.expires,
                      DateTime.add(now, { hours: 1 }),
                    ),
                  });

                  if (actions.length === 1) {
                    push = answer.success;
                  }
                } else {
                  grants.push({ asked: actions, refused: answer.failure._tag });
                }
              }

              expect
                .soft(
                  grants.every((each) => !("refused" in each)),
                  "every grant was given",
                )
                .toBe(true);

              if (push === undefined) {
                return { grants, steps: [], readBack: {} };
              }

              const grant = push;
              const token = grant.secret;
              const host = CodeHostGitHub.granted(grant, withMost(1000));
              const commit = (ask: HostCommit.HostCommit) =>
                CodeHost.CommitWriter.use((writer) => writer.write(Write.Write.commit(ask))).pipe(
                  Effect.provide(host),
                  Effect.result,
                );

              // 2. The branch, deleted on the way out whatever happens.
              const main = yield* GitHub.call(
                ReadRef,
                { params: { ...where, ref: "heads/main" } },
                { token },
              );
              const hex = (yield* Effect.forEach(Array.from({ length: 8 }), () =>
                Random.nextIntBetween(0, 16),
              ))
                .map((each) => each.toString(16))
                .join("");
              const name = branchName(`try/codehost-2665-${hex}`);

              yield* Effect.addFinalizer(() =>
                GitHub.call(
                  DeleteRef,
                  { params: { ...where, ref: `heads/${name}` } },
                  { token },
                ).pipe(
                  Effect.ignore,
                  Effect.andThen(
                    GitHub.call(
                      ReadRef,
                      { params: { ...where, ref: `heads/${name}` } },
                      { token },
                    ).pipe(Effect.result),
                  ),
                  // Only GitHub's 404 says the branch is gone: any other answer, a failure included, says nothing of it.
                  Effect.map((read) => {
                    branch.deleted =
                      Result.isFailure(read) &&
                      Predicate.isTagged(read.failure, "GitHubError") &&
                      Predicate.isTagged(read.failure.reason, "ClientError") &&
                      read.failure.reason.status === 404;
                  }),
                ),
              );

              const at = commitId(main.object.sha);
              const ask = (
                on: HostCommit.HostCommit["on"],
                changes: ReadonlyArray<readonly [string, Uint8Array | "absent"]>,
              ) =>
                new HostCommit.HostCommit({
                  repository,
                  on,
                  changes: new Map(changes.map(([each, change]) => [path(each), change] as const)),
                  message: MESSAGE,
                });
              const steps: Array<Readonly<Record<string, unknown>>> = [];
              const step = (
                label: string,
                expected: string,
                answer: Result.Result<CommitId, { readonly _tag: string }>,
              ) => {
                const seen = outcomeOf(answer);

                steps.push({ label, expected, ...seen });
                expect.soft(seen["outcome"], label).toBe(expected);
              };

              // 3. A new branch at main: a folder two deep, two files, bytes that are not UTF-8, and an executable replaced.
              const first = yield* commit(
                ask(new HostCommit.NewBranch({ branch: name, parent: at }), [
                  ["try-2665/a/b/only.txt", encoder.encode("only\n")],
                  ["try-2665/f.txt", encoder.encode("f\n")],
                  ["try-2665/bytes.bin", BYTES],
                  ["frozen/bin/tsh", encoder.encode("#!/bin/sh\necho try 2665\n")],
                ]),
              );
              step("3 NewBranch at main", "a commit", first);

              if (Result.isFailure(first)) {
                return { grants, steps, readBack: {}, branch: name };
              }

              // 4. On the branch: both folders go, a file made a folder, and absent on nothing.
              const secondAsk = ask(
                new HostCommit.OnBranch({ branch: name, parent: first.success }),
                [
                  ["try-2665/a/b/only.txt", "absent"],
                  ["try-2665/f.txt", "absent"],
                  ["try-2665/f.txt/inner", encoder.encode("inner\n")],
                  ["try-2665/none.txt", "absent"],
                ],
              );
              const second = yield* commit(secondAsk);
              step("4 OnBranch at commit 1", "a commit", second);

              // 5. The same ask again: the branch is past its parent.
              step("5 the ask of 4 again", "RefMoved", yield* commit(secondAsk));

              const tip = Result.getOrElse(second, () => first.success);
              const onTip = new HostCommit.OnBranch({ branch: name, parent: tip });

              // 6. A file replaced with its own bytes.
              step(
                "6 bytes.bin with its own bytes",
                "NoChange",
                yield* commit(ask(onTip, [["try-2665/bytes.bin", BYTES]])),
              );

              // 7. A link replaced, and a folder removed: refused before any write.
              step(
                "7 a link replaced",
                "NotAFile",
                yield* commit(ask(onTip, [[".claude/skills/adr", encoder.encode("x\n")]])),
              );
              step(
                "7 a folder removed",
                "NotAFile",
                yield* commit(ask(onTip, [["kalfa", "absent"]])),
              );

              // 8. A workflow file: the lean is HostRefused, since `contents: write` may not open `.github/workflows/`.
              const workflow = ".github/workflows/text-rules.yaml";
              const held = yield* GitHub.call(
                ReadContent,
                { params: { ...where, path: workflow }, query: { ref: "main" } },
                { token },
              );
              const text = Result.getOrElse(
                Base64.decode(held.content.replaceAll("\n", "")),
                () => new Uint8Array(),
              );
              const eighth = yield* commit(
                ask(onTip, [
                  [workflow, Uint8Array.from([...text, ...encoder.encode("# try 2665\n")])],
                ]),
              );
              steps.push({
                label: "8 a workflow file replaced",
                expected: "recorded",
                ...recorded(eighth),
              });

              // 8b. The same file, changed again, with a token that also holds `workflows: write`: a commit says the App holds
              // Workflows and GitHub opens the file with it; a refused login says the installation was never given Workflows.
              const tip8 = Result.isSuccess(eighth) ? eighth.success : tip;
              const eighthB = yield* GitHub.call(RepoInstallation, { params: where }).pipe(
                Effect.flatMap((found) =>
                  CodeHost.CommitWriter.use((writer) =>
                    writer.write(
                      Write.Write.commit(
                        ask(new HostCommit.OnBranch({ branch: name, parent: tip8 }), [
                          [workflow, Uint8Array.from([...text, ...encoder.encode("# try 2809\n")])],
                        ]),
                      ),
                    ),
                  ).pipe(
                    Effect.provide(
                      CodeHostGitHub.layer(withMost(1000)).pipe(
                        Layer.provide(withWorkflows(found.id)),
                      ),
                    ),
                  ),
                ),
                Effect.result,
              );
              steps.push({
                label: "8b the workflow file with workflows: write",
                expected: "recorded",
                ...recorded(eighthB),
              });

              const now2 = Result.isSuccess(eighthB) ? eighthB.success : tip8;

              // 9. A person moves the branch back to main, by force: the lease refuses the next write.
              yield* GitHub.call(
                ForceRef,
                { params: { ...where, ref: `heads/${name}` }, payload: { sha: at, force: true } },
                { token },
              );
              step(
                "9 OnBranch after a person moved the branch back",
                "RefMoved",
                yield* commit(
                  ask(new HostCommit.OnBranch({ branch: name, parent: now2 }), [
                    ["try-2665/x.txt", BYTES],
                  ]),
                ),
              );

              // 10. A new branch that exists, and one below it.
              step(
                "10 NewBranch of the try branch",
                "RefMoved",
                yield* commit(
                  ask(new HostCommit.NewBranch({ branch: name, parent: at }), [
                    ["try-2665/y.txt", BYTES],
                  ]),
                ),
              );
              step(
                "10 NewBranch below the try branch",
                "RefInTheWay",
                yield* commit(
                  ask(
                    new HostCommit.NewBranch({ branch: branchName(`${name}/below`), parent: at }),
                    [["try-2665/z.txt", BYTES]],
                  ),
                ),
              );

              // 11. Read back what GitHub holds.
              const readCommit = (id: string) =>
                GitHub.call(ReadCommit, { params: { ...where, commit_sha: id } }, { token });
              const files = (tree: string) =>
                GitHub.call(
                  ReadTree,
                  { params: { ...where, tree_sha: tree }, query: { recursive: "1" } },
                  { token },
                ).pipe(
                  Effect.map(
                    (found) => new Map(found.tree.map((each) => [each.path, each] as const)),
                  ),
                );
              const one = yield* readCommit(first.success);
              const two = Result.isSuccess(second)
                ? Option.some(yield* readCommit(second.success))
                : Option.none();
              const oneFiles = yield* files(one.tree.sha);
              const twoFiles = Option.isSome(two) ? yield* files(two.value.tree.sha) : new Map();
              const bytesSha = oneFiles.get("try-2665/bytes.bin")?.sha ?? "";
              const blob = yield* GitHub.call(
                ReadBlob,
                { params: { ...where, file_sha: bytesSha } },
                { token },
              );
              const stored = Result.getOrElse(
                Base64.decode(blob.content.replaceAll("\n", "")),
                () => new Uint8Array(),
              );
              const bot = grant.given.account.name;

              const readBack = {
                commit1OneParent: one.parents.length === 1 && one.parents[0]?.sha === at,
                commit1Message: one.message === MESSAGE,
                commit1Author: one.author.name === bot,
                commit1Committer: one.committer.name,
                commit2OneParent: Option.isSome(two) && two.value.parents.length === 1,
                commit2Message: Option.isSome(two) && two.value.message === MESSAGE,
                tshStill100755: oneFiles.get("frozen/bin/tsh")?.mode === "100755",
                newFiles100644: [
                  "try-2665/a/b/only.txt",
                  "try-2665/f.txt",
                  "try-2665/bytes.bin",
                ].every((each) => oneFiles.get(each)?.mode === "100644"),
                aGoneInCommit2:
                  Option.isSome(two) &&
                  ![...twoFiles.keys()].some((each) => each.startsWith("try-2665/a")),
                fileMadeAFolder: twoFiles.get("try-2665/f.txt/inner")?.mode === "100644",
                bytesExact: [...stored].join() === [...BYTES].join(),
              };

              for (const [check, value] of Object.entries(readBack)) {
                if (typeof value === "boolean") {
                  expect.soft(value, check).toBe(true);
                }
              }

              return { grants, steps, readBack, branch: name };
            }),
          ).pipe(Effect.provide(live), Effect.timeout(CUT)),
        );

        const text = JSON.stringify(
          { repository: REPOSITORY, ...summary, branchDeleted: branch.deleted },
          null,
          2,
        );
        const keyLines = (APP_KEY ?? "").split("\n").filter((line) => line.length > 20);

        // The summary holds no grant secret and no line of the key, so it is safe to paste into the pull request.
        expect(
          [...secrets, ...keyLines].filter((needle) => text.includes(needle)),
          "the summary holds no secret",
        ).toEqual([]);
        expect
          .soft(branch.deleted || !("branch" in summary), "the try branch is deleted")
          .toBe(true);

        await annotate(
          `T1 summary, to paste into the pull request under "Tried on GitHub":\n${text}`,
        );
      },
      Duration.toMillis(GIVE_UP),
    );
  },
);
