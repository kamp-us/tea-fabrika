import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parse } from "yaml";

// Today's tooling. Covers the two workflow files that release the published kalfa packages (ticket 3198): publish.yaml,
// which runs `changeset publish` on main under npm trusted publishing (R1 to R3), and check.yaml's `release` job, which
// holds the release note check and the one pkg.pr.new test release (R4, R5). actionlint and zizmor check the files'
// syntax and permissions in general; these laws hold what this release needs: no token, the environment npm's
// registration pins, main only, and no test release from a fork. Like CJ1 and CJ2, the input is the one real file, so
// there is no class of inputs to draw; each plant is an edit to that file, named in the commit body.

const repo = join(import.meta.dirname, "..", "..");

const PUBLISH = ".github/workflows/publish.yaml";

type Step = {
  readonly name?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, unknown>>;
};

type Job = {
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly environment?: string | { readonly name?: string };
  readonly permissions?: unknown;
  readonly steps?: readonly Step[];
};

type Trigger = { readonly branches?: unknown; readonly paths?: unknown } | null;

type Workflow = {
  readonly on?: Readonly<Record<string, Trigger>>;
  readonly permissions?: unknown;
  readonly concurrency?: { readonly group?: string; readonly "cancel-in-progress"?: unknown };
  readonly jobs?: Readonly<Record<string, Job>>;
};

const read = (path: string): Workflow => parse(readFileSync(join(repo, path), "utf8")) ?? {};

/** A job's `needs`, as a list: GitHub takes one name or a list. */
const needsOf = (job: Job | undefined): string[] => [job?.needs ?? []].flat();

/** Every step of every job in every workflow file, with the file and job it sits in. */
const everyStep = () =>
  globSync(".github/workflows/*.{yaml,yml}", { cwd: repo }).flatMap((path) =>
    Object.entries(read(path).jobs ?? {}).flatMap(([job, fields]) =>
      (fields.steps ?? []).map((step) => ({ path, job, step })),
    ),
  );

it("R1: publish.yaml runs on a push to main that changes a published package.json, and on a dispatch, never else", () => {
  // Plant: rename the file to release.yaml, add a `pull_request` trigger, drop `branches`, or leave `paths` at
  // `kalfa/*/package.json` alone (P1: the published records package sits under fabrikalfa/).
  const workflow = read(PUBLISH);
  const on = workflow.on ?? {};

  expect(Object.keys(on).toSorted()).toEqual(["push", "workflow_dispatch"]);
  expect(on["push"]?.branches).toEqual(["main"]);
  expect(on["push"]?.paths).toEqual(["kalfa/*/package.json", "fabrikalfa/*/package.json"]);
});

it("R2: publish.yaml holds no token: id-token on the one job alone, no secret anywhere, no credentials left in git", () => {
  // Plant: add `NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}`, move `id-token: write` to the workflow, or add
  // `contents: write`.
  const workflow = read(PUBLISH);

  expect(workflow.permissions).toEqual({});
  expect(workflow.jobs?.["publish"]?.permissions).toEqual({ contents: "read", "id-token": "write" });
  // The parsed file, comments gone: no value anywhere names a secret or an npm token.
  expect(JSON.stringify(workflow)).not.toMatch(/secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN/);

  const checkouts = Object.values(workflow.jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .filter((step) => step.uses?.startsWith("actions/checkout@"));

  expect(checkouts.length).toBeGreaterThan(0);
  for (const checkout of checkouts) {
    expect(checkout.with?.["persist-credentials"]).toBe(false);
  }
});

it("R3: the publish job runs in environment npm, on main alone, one run at a time, and ends with changeset publish", () => {
  // Plant: drop `environment`, drop the job's `if`, set `cancel-in-progress: true`, or drop `--no-git-tag`.
  const workflow = read(PUBLISH);
  const job = workflow.jobs?.["publish"];
  const environment = typeof job?.environment === "string" ? job.environment : job?.environment?.name;

  expect(environment).toBe("npm");
  expect(job?.if).toBe("github.ref == 'refs/heads/main'");
  expect(workflow.concurrency?.group).toBe("publish");
  expect(workflow.concurrency?.["cancel-in-progress"]).toBe(false);
  expect(job?.steps?.at(-1)?.run?.trim()).toBe("pnpm exec changeset publish --no-git-tag");
});

it("R4: check.yaml's release job needs config alone and checks for a release note against the event's base", () => {
  // Plant: make it `needs: [config, turbo]`, drop `--since`, or set the note step's `if` to pull requests only.
  const job = read(".github/workflows/check.yaml").jobs?.["release"];
  const notes = (job?.steps ?? []).filter((step) => step.run?.includes("changeset status"));
  const checkout = (job?.steps ?? []).find((step) => step.uses?.startsWith("actions/checkout@"));

  expect(needsOf(job)).toEqual(["config"]);
  // `--since` diffs against the base commit, so the checkout holds every commit.
  expect(checkout?.with?.["fetch-depth"]).toBe(0);
  expect(notes).toHaveLength(1);
  expect(notes[0]?.run?.trim()).toBe('pnpm exec changeset status --since="$BASE"');
  expect(notes[0]?.if).toBe("github.event_name != 'push'");
  expect(notes[0]?.env?.["BASE"]).toBe(
    "${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha }}",
  );
});

it("R5: one step of all workflows runs pkg.pr.new, in check.yaml's release job, on this repo's pull requests alone", () => {
  // Plant: drop `--pnpm`, add a second call, drop the fork clause, or leave the packs at `'./kalfa/*'` alone (P2).
  const found = everyStep().filter(({ step }) => step.run?.includes("pkg-pr-new"));

  expect(found).toHaveLength(1);
  expect(found[0]?.path).toBe(".github/workflows/check.yaml");
  expect(found[0]?.job).toBe("release");
  expect(found[0]?.step.run?.trim()).toBe(
    "pnpm exec pkg-pr-new publish --pnpm --comment=off './kalfa/*' './fabrikalfa/*'",
  );
  expect(found[0]?.step.if).toBe(
    "github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository",
  );
});

it("R6: check.yaml's release job runs pull request code, so it holds no secret, no id-token and no git credentials", () => {
  // Plant: add `env: NPM_TOKEN: ${{ secrets.NPM_TOKEN }}` to the test release step, or `id-token: write` on the job.
  const workflow = read(".github/workflows/check.yaml");
  const job = workflow.jobs?.["release"];
  const checkouts = (job?.steps ?? []).filter((step) => step.uses?.startsWith("actions/checkout@"));
  // A job with no `permissions` of its own gets the workflow's.
  const permissions = job?.permissions ?? workflow.permissions ?? {};

  expect(job).toBeDefined();
  // The parsed job, comments gone: no value names a secret, and no permission grants an OIDC token.
  expect(JSON.stringify(job)).not.toMatch(/secrets\./);
  expect(JSON.stringify(permissions)).not.toMatch(/id-token|write-all/);
  expect(checkouts.length).toBeGreaterThan(0);
  for (const checkout of checkouts) {
    expect(checkout.with?.["persist-credentials"]).toBe(false);
  }
});
