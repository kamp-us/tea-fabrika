// P1, P2, P4 and R1's docs half: what the package's own files say. It stands alone (decision on small libraries usable alone):
// it names one other package of this repository, the settings engine, and no other, it reads GitHub's types from one pinned
// package and logs in as an App through another, and no file in it names the repository. They read the package's own files and the workspace file
// at head, and ask git which files are the package's, so they run on every pull request. The words P2 looks for are written in pieces, so this file
// does not hold them whole.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "@effect/vitest";
import { Option, Schema } from "effect";
import * as GitHub from "./GitHub.ts";
import { RUN_TIME_ONLY } from "./Octokit.test-support.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 0098 and 0047).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const root = join(import.meta.dirname, "..");

const workspaceFile = join(root, "..", "..", "pnpm-workspace.yaml");

const Manifest = Schema.Struct({
  files: Schema.Array(Schema.String),
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  optionalDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  exports: Schema.Record(Schema.String, Schema.Unknown),
  publishConfig: Schema.Struct({ exports: Schema.Record(Schema.String, Schema.Unknown) }),
});

const read = (file: string): string => readFileSync(file, "utf8");

const manifest = () => Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(read(join(root, "package.json")));

/** The version the workspace's catalog holds for a package of Octokit's, as written there. */
const catalogVersion = (name: "openapi-types" | "auth-app"): string | undefined =>
  new RegExp(`^\\s*'@octokit\\/${name}':\\s*(\\S+)\\s*$`, "m").exec(read(workspaceFile))?.[1];

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

// P1, slice 1, widened in slice 3 to the `./test` export, in 1945's second slice to `@kalfa/config` and the `./Settings` and
// `./live` exports, in 2661 to `@octokit/auth-app`, and in 1954 to the `./AccessToken` export. Plant: leave `./live` out of `publishConfig.exports`, and its dist pair
// line fails; add the shared test package to the dev dependencies, and it is named in the failure; move `@kalfa/config` to the
// peer dependencies; write a range mark before a catalog version (`^8.3.1`), and the exact-version line fails; add another
// repo package to the dependencies, and it is named.
it("P1 scenario: the manifest has two dependencies, the settings engine and auth-app from the catalog at 8.3.1 exact, and one peer, takes GitHub's types from the catalog, names no other repo package, exports the root, the settings, the live Layer, the token ask and its test module", () => {
  // scenario: the package's own manifest, the workspace file and the README at head; no generated input says what a manifest holds.
  const found = manifest();

  const named = [
    ...Object.keys(found.dependencies ?? {}),
    ...Object.keys(devOnly(found.devDependencies)),
    ...Object.keys(found.peerDependencies),
    ...Object.keys(found.optionalDependencies ?? {}),
  ];

  expect(
    named.filter(
      (name) =>
        name !== part("@kal", "fa/config") &&
        [part("@kal", "fa/"), part("@kam", "pus/")].some((scope) => name.startsWith(scope)),
    ),
    "no other package of this repository",
  ).toEqual([]);
  expect(found.dependencies, "the settings engine and auth-app are the two dependencies").toEqual({
    [part("@kal", "fa/config")]: "workspace:*",
    "@octokit/auth-app": "catalog:",
  });
  expect(
    [devOnly(found.devDependencies), found.peerDependencies, found.optionalDependencies ?? {}].flatMap((each) =>
      Object.keys(each).filter((name) => name === part("@kal", "fa/config")),
    ),
    "and only a dependency",
  ).toEqual([]);
  expect(Object.keys(found.peerDependencies), "effect is the one peer").toEqual(["effect"]);
  expect(devOnly(found.devDependencies)["@octokit/openapi-types"], "the types come through the catalog").toBe(
    "catalog:",
  );
  expect(Object.keys(found.exports).toSorted()).toEqual([
    ".",
    "./AccessToken",
    "./Settings",
    "./live",
    "./package.json",
    "./test",
  ]);
  expect(found.exports["./AccessToken"], "the token ask is its own export").toBe("./src/AccessToken.ts");
  expect(found.exports["./test"], "the test module is its own export").toBe("./src/TestGitHub.ts");
  expect(found.exports["./Settings"], "the settings are their own export").toBe("./src/Settings.ts");
  expect(found.exports["./live"], "the live Layer is its own export").toBe("./src/GitHubLive.ts");
  expect(found.publishConfig.exports["."]).toEqual({ types: "./dist/GitHub.d.ts", default: "./dist/GitHub.js" });
  expect(found.publishConfig.exports["./Settings"], "the settings have their own dist pair").toEqual({
    types: "./dist/Settings.d.ts",
    default: "./dist/Settings.js",
  });
  expect(found.publishConfig.exports["./live"], "and so has the live Layer").toEqual({
    types: "./dist/GitHubLive.d.ts",
    default: "./dist/GitHubLive.js",
  });
  expect(found.publishConfig.exports["./test"], "and has its own dist pair").toEqual({
    types: "./dist/TestGitHub.d.ts",
    default: "./dist/TestGitHub.js",
  });
  expect(found.publishConfig.exports["./AccessToken"], "and so has the token ask").toEqual({
    types: "./dist/AccessToken.d.ts",
    default: "./dist/AccessToken.js",
  });
  expect(Object.keys(found.publishConfig.exports).toSorted(), "the published exports match").toEqual([
    ".",
    "./AccessToken",
    "./Settings",
    "./live",
    "./package.json",
    "./test",
  ]);

  const version = catalogVersion("openapi-types");

  expect(version, "the catalog names the types package").toBeDefined();
  expect(version, "an exact version, no range mark").toMatch(/^\d+\.\d+\.\d+$/);
  expect(read(join(root, "README.md")), "the README names the version the types come from").toContain(version ?? "");
  expect(
    read(join(root, "docs", "reference", "types.md")).match(/\d+\.\d+\.\d+/gu),
    "the types reference names only that version",
  ).toEqual([version, version]);
  expect(catalogVersion("auth-app"), "auth-app is pinned exact, at the version the login's cast names").toBe("8.3.1");
});

/**
 * The package's files as git lists them, tracked or new and never ignored. `-z` keeps a name with a space or a quote
 * whole. A file deleted but not yet committed is still listed, so a name that is gone is skipped.
 */
const files = (): ReadonlyArray<string> =>
  execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((path) => path !== "" && existsSync(join(root, path)) && statSync(join(root, path)).isFile())
    .toSorted();

// What the package must not name, so it holds nothing specific to the repo it sits in.
const WORDS = [part("fab", "rika"), part("kam", "pus"), part("kamp", "-us"), part(".kal", "fa/")];

// P2. Plant: write the repo's own name into the README, and that file is named in the failure; drop
// `--exclude-standard`, and node_modules is in the list.
// P2 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take P2 off pull requests.
it("P2 scenario: no file of the package names this repo or its records, in any letter case", () => {
  // scenario: the package's own files at head; no generated input says what a file holds.
  const found = files();

  expect(found, "the package has its manifest").toContain("package.json");
  // git writes `/` on every system.
  expect(found, "and its entry point").toContain("src/GitHub.ts");
  // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
  // folder every run has, so a list that skipped git's ignores would hold it.
  expect(found.filter((file) => file.startsWith("node_modules/"))).toEqual([]);

  const hits = found.flatMap((file) =>
    WORDS.filter((word) => read(join(root, file)).toLowerCase().includes(word)).map(
      (word) => `${relative(root, join(root, file))}: ${word}`,
    ),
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

// P4 (ticket 3211). Plant: delete docs/explanation/index.md, and its path is in the failure; drop "docs" from the manifest's
// `files`, and the tarball line fails; delete the README's link to the reference, and that link is in the failure.
it("P4 scenario: docs/ holds the four kinds, each with an index the README links, and ships in the tarball", () => {
  // scenario: the package's own manifest, README and docs at head; no generated input says what a package ships.
  const indexes = KINDS.map((kind) => `docs/${kind}/index.md`);
  const readme = read(join(root, "README.md"));

  expect(indexes.filter((index) => !existsSync(join(root, index)))).toEqual([]);
  expect(indexes.filter((index) => !readme.includes(`(./${index})`))).toEqual([]);
  expect(manifest().files, "docs/ ships in the tarball").toContain("docs");
});

/** The source files of the package, tests and test support left out. */
const sources = (): ReadonlyArray<string> =>
  files().filter((path) => path.startsWith("src/") && !path.endsWith(".test.ts") && !path.endsWith(".test-support.ts"));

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

  const accepted = (wire: object) => Option.isSome(Schema.decodeUnknownOption(GitHub.GitHubError)(wire));
  const encode = Schema.encodeSync(GitHub.GitHubError);

  expect(accepted(encode(clientError)), "a 4xx").toBe(true);
  expect(accepted(encode(inputRefused)), "an input that cannot be encoded").toBe(true);
  expect(accepted(encode(answerRefused)), "an answer that cannot be read").toBe(true);
  expect(accepted(encode(serverError)), "a 5xx").toBe(true);
  expect(accepted(encode(unavailable)), "no answer at all").toBe(true);

  const loginFailed = new GitHub.GitHubError({
    operation: "GET /app",
    reason: new GitHub.LoginFailed({ login: "app", cause: new GitHub.KeyRefused({ message: "m" }) }),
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

    expect(accepted({ ...encode(clientError), reason: foreign }), `${tag} is not a reason of this ticket`).toBe(false);
  }

  const word = part("Un", "reachable");

  expect(sources().length, "the package has source files").toBeGreaterThan(1);
  expect(sources().filter((path) => read(join(root, path)).includes(word))).toEqual([]);
});
