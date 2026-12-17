// P1, P2, P4 and R1's docs half: what the package's own files say. It stands alone (decision on small libraries usable alone):
// no file in it names the repository, and its docs name the one version of GitHub's types the catalog pins. What it
// imports and exports is held by its build: tsdown fails when a built file imports anything but the package's own
// dependencies and peers, and publint and attw read the tarball. They read the package's own files and the workspace
// file at head, and ask git which files are the package's, so they run on every pull request. The words P2 looks for
// are written in pieces, so this file does not hold them whole.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import * as GitHub from "./GitHub.ts";
import { RUN_TIME_ONLY } from "./Octokit.test-support.ts";

const root = join(import.meta.dirname, "..");

const workspaceFile = join(root, "..", "..", "pnpm-workspace.yaml");

const read = (file: string): string => readFileSync(file, "utf8");

/** The version the workspace's catalog holds for a package of Octokit's, as written there, in either quote. */
const catalogVersion = (name: "openapi-types" | "auth-app"): string | undefined =>
  new RegExp(`^\\s*(['"])@octokit\\/${name}\\1:\\s*(\\S+)\\s*$`, "m").exec(
    read(workspaceFile),
  )?.[2];

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1, cut down in 3202 to what it holds outside the manifest: the build now holds what the package imports and
// exports. Plant: write a range mark before a catalog version (`^29.0.1`), and the exact-version line fails; change
// the version the README names, and the README line fails.
it("P1 scenario: GitHub's types and auth-app are pinned exact in the catalog, and the README and the types reference name the types' version", () => {
  // scenario: the workspace file, the README and the types reference at head; no generated input says what a catalog holds.
  const version = catalogVersion("openapi-types");

  expect(version, "the catalog names the types package").toBeDefined();
  expect(version, "an exact version, no range mark").toMatch(/^\d+\.\d+\.\d+$/);
  expect(
    read(join(root, "README.md")),
    "the README names the version the types come from",
  ).toContain(version ?? "");
  expect(
    read(join(root, "docs", "reference", "types.md")).match(/\d+\.\d+\.\d+/gu),
    "the types reference names only that version",
  ).toEqual([version, version]);
  expect(
    catalogVersion("auth-app"),
    "auth-app is pinned exact, at the version the login's cast names",
  ).toBe("8.3.1");
});

/**
 * The package's files as git lists them, tracked or new and never ignored. `-z` keeps a name with a space or a quote
 * whole. A file deleted but not yet committed is still listed, so a name that is gone is skipped.
 */
const files = (): ReadonlyArray<string> =>
  execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(
      (path) => path !== "" && existsSync(join(root, path)) && statSync(join(root, path)).isFile(),
    )
    .toSorted();

// What the package must not name, so it holds nothing specific to the repo it sits in.
const WORDS = [part("fab", "rika"), part("kam", "pus"), part("kamp", "-us"), part(".kal", "fa/")];

// A file's text as P2 reads it. Three fields name this repo by design: the manifest's `repository`, since npm's trusted
// publishing refuses a package whose `repository.url` is not this repo; the manifest's `homepage`, so npm's Homepage
// link opens the package's own folder; and the license's one copyright line, which names the holder. Every other line of both files is read, a second copyright line too.
const textOf = (file: string, text: string): string => {
  if (file === "package.json")
    return JSON.stringify({ ...JSON.parse(text), repository: undefined, homepage: undefined });
  if (file !== "LICENSE") return text;
  const lines = text.split("\n");
  const copyright = lines.indexOf(part("Copyright (c) 2026 kamp", "-us"));

  return lines.filter((_, index) => index !== copyright).join("\n");
};

// P2. Plant: write the repo's own name into the README, and that file is named in the failure; write it into the
// manifest's `description`, and package.json is named (so `textOf` skips one field, not the whole manifest); write it
// into a line of LICENSE that is not the copyright line, or add a second copyright line, and LICENSE is named; delete LICENSE, and the list lacks it;
// drop `--exclude-standard`, and node_modules is in the list.
// P2 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take P2 off pull requests.
it("P2 scenario: no file of the package names this repo or its records, in any letter case, the manifest's repository and homepage and the license's copyright aside", () => {
  // scenario: the package's own files at head; no generated input says what a file holds.
  const found = files();

  expect(found, "the package has its manifest").toContain("package.json");
  // git writes `/` on every system.
  expect(found, "and its entry point").toContain("src/GitHub.ts");
  // The license ships, so the arm of `textOf` that skips its copyright line is read on every run.
  expect(found, "and its license").toContain("LICENSE");
  // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
  // folder every run has, so a list that skipped git's ignores would hold it.
  expect(found.filter((file) => file.startsWith("node_modules/"))).toEqual([]);

  const hits = found.flatMap((file) =>
    WORDS.filter((word) =>
      textOf(file, read(join(root, file)))
        .toLowerCase()
        .includes(word),
    ).map((word) => `${relative(root, join(root, file))}: ${word}`),
  );

  expect(hits).toEqual([]);
});

// R1, the docs' half. Plant: leave one route out of the types reference's list, and that route is named in the failure.
it("R1 scenario: the docs carry each route that is checked only at run time", () => {
  // scenario: the package's own types reference at head, and the list R1 pins in Octokit.types.test.ts; no generated input says what a page holds.
  const page = read(join(root, "docs", "reference", "types.md"));

  expect(RUN_TIME_ONLY.filter((route) => !page.includes(route))).toEqual([]);
});

const KINDS = ["tutorials", "how-to", "reference", "explanation"];

// P4 (ticket 3211; in 3202 the tarball line went to the build, as `files` is the manifest). Plant: delete
// docs/explanation/index.md, and its path is in the failure; delete the README's link to the reference, and that
// link is in the failure.
it("P4 scenario: docs/ holds the four kinds, each with an index the README links", () => {
  // scenario: the package's own README and docs at head; no generated input says what a package ships.
  const indexes = KINDS.map((kind) => `docs/${kind}/index.md`);
  const readme = read(join(root, "README.md"));

  expect(indexes.filter((index) => !existsSync(join(root, index)))).toEqual([]);
  expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
});

/** The source files of the package, tests and test support left out. */
const sources = (): ReadonlyArray<string> =>
  files().filter(
    (path) =>
      path.startsWith("src/") && !path.endsWith(".test.ts") && !path.endsWith(".test-support.ts"),
  );

// P3, widened in 1945 to the four reasons in 2661 to LoginFailed, and in 1952 to GraphQLErrors. Plant: add a reason class named `Unreachable` to the union,
// and a reason of that tag is read; write the word in a source file; leave `Unavailable` or `LoginFailed` out of the union, and
// its reason is refused.
it("P3 scenario: GitHubError's reason is ClientError, ServerError, Unavailable, Undecodable, LoginFailed or GraphQLErrors and nothing else, and no source file names Unreachable", () => {
  // scenario: the module's own Schema and the package's source at head; no generated input says which tags a union holds.
  const clientError = new GitHub.GitHubError({
    operation: "GET /zen",
    reason: new GitHub.ClientError({ status: 404 }),
  });

  const inputRefused = new GitHub.GitHubError({
    operation: "GET /zen",
    reason: new GitHub.Undecodable({ side: "input", message: "m" }),
  });

  const answerRefused = new GitHub.GitHubError({
    operation: "GET /zen",
    reason: new GitHub.Undecodable({ side: "answer", message: "m" }),
  });

  const serverError = new GitHub.GitHubError({
    operation: "GET /zen",
    reason: new GitHub.ServerError({ status: 502, mayHaveApplied: false }),
  });

  const unavailable = new GitHub.GitHubError({
    operation: "POST /repos/{owner}/{repo}/issues",
    reason: new GitHub.Unavailable({ mayHaveApplied: true, cause: new TypeError("fetch failed") }),
  });

  const accepted = (wire: object) =>
    Option.isSome(Schema.decodeUnknownOption(GitHub.GitHubError)(wire));
  const encode = Schema.encodeSync(GitHub.GitHubError);

  expect(accepted(encode(clientError)), "a 4xx").toBe(true);
  expect(accepted(encode(inputRefused)), "an input that cannot be encoded").toBe(true);
  expect(accepted(encode(answerRefused)), "an answer that cannot be read").toBe(true);
  expect(accepted(encode(serverError)), "a 5xx").toBe(true);
  expect(accepted(encode(unavailable)), "no answer at all").toBe(true);

  const loginFailed = new GitHub.GitHubError({
    operation: "GET /app",
    reason: new GitHub.LoginFailed({
      login: "app",
      cause: new GitHub.KeyRefused({ message: "m" }),
    }),
  });

  expect(accepted(encode(loginFailed)), "a login that failed").toBe(true);
  expect(
    accepted({
      ...encode(clientError),
      operation: "ReadNode",
      reason: { _tag: "GraphQLErrors", errors: [{ message: "mock refusal", path: ["node", 1] }] },
    }),
    "a GraphQL error envelope",
  ).toBe(true);

  for (const tag of ["Unreachable", "Timeout", "NotFound", "RateLimited", "KeyRefused"]) {
    const foreign = Schema.TaggedStruct(tag, { status: Schema.Int, message: Schema.String }).make({
      status: 500,
      message: "m",
    });

    expect(
      accepted({ ...encode(clientError), reason: foreign }),
      `${tag} is not a reason of this ticket`,
    ).toBe(false);
  }

  const word = part("Un", "reachable");

  expect(sources().length, "the package has source files").toBeGreaterThan(1);
  expect(sources().filter((path) => read(join(root, path)).includes(word))).toEqual([]);
});
