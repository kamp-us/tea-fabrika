import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import * as scheduled from "./scheduled.mjs";

it.each(["flat", "nested"])("SR4 scenario: replay the staged bytes through the scheduled CLI (%s)", async (layout) => {
  const { stage } = await import("./stage-vitest-results.ts");
  const temp = mkdtempSync(join(realpathSync(tmpdir()), "vitest-results-replay-"));
  try {
    const workspace = join(temp, "checkout");
    const pkg = "kalfa/config";
    const path = `${pkg}/src/Example.test.ts`;
    const fallback = `${pkg}/src/Import.spec.ts`;
    const put = (path: string, text: string) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    };
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: workspace,
        stdio: "ignore",
        env: {
          PATH: process.env["PATH"],
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_AUTHOR_NAME: "Fixture",
          GIT_AUTHOR_EMAIL: "fixture@example.invalid",
          GIT_COMMITTER_NAME: "Fixture",
          GIT_COMMITTER_EMAIL: "fixture@example.invalid",
        },
      });
    for (const source of [`${pkg}/package.json`, `${pkg}/vitest.config.ts`, path, fallback])
      put(join(workspace, source), "");
    git("init", "--quiet", "--template=");
    git("add", ".");
    git("commit", "--quiet", "-m", "Synthetic tracked test paths");
    const rawPath = join(workspace, pkg, ".turbo/test-report.json");
    const raw = JSON.stringify({
      testResults: [
        {
          name: join(workspace, path),
          status: "failed",
          startTime: 10,
          endTime: 16,
          assertionResults: [
            { status: "passed", duration: 1.5 },
            { status: "skipped" },
            { status: "failed", duration: 3, fullName: "arbitrarySecretText", failureMessages: ["/synthetic/host\n`"] },
          ],
        },
        { name: fallback, status: "failed", assertionResults: [] },
      ],
    });
    put(rawPath, raw);
    const output = join(temp, "output");
    stage({ GITHUB_WORKSPACE: workspace, RUNNER_TEMP: temp, GITHUB_OUTPUT: output });
    const match = /^path=(.+\/vitest-results\.json)\n$/.exec(readFileSync(output, "utf8"));
    const stagePath = match?.[1] ?? "";
    expect(dirname(stagePath)).toMatch(/^.+\/vitest-results-[^/.]+$/);
    expect(readdirSync(dirname(stagePath))).toEqual(["vitest-results.json"]);
    const staged = readFileSync(stagePath, "utf8");
    const expected = {
      files: [
        {
          path,
          status: "failed",
          durationMs: 6,
          cases: [
            { ordinal: 1, status: "passed", durationMs: 1.5 },
            { ordinal: 2, status: "skipped", durationMs: null },
            { ordinal: 3, status: "failed", durationMs: 3 },
          ],
        },
        { path: fallback, status: "failed", durationMs: null, cases: [] },
      ],
    };
    expect(JSON.parse(staged)).toEqual(expected);
    expect(readFileSync(rawPath, "utf8")).toBe(raw);
    const folder = join(temp, layout);
    const legs = layout === "flat" ? [""] : ["results-integration", "results-test"];
    for (const leg of legs) put(join(folder, leg, "vitest-results.json"), staged);
    put(join(folder, "other.json"), raw);
    put(join(folder, "results-extra", "vitest-results.json"), staged);
    if (layout === "nested") symlinkSync(stagePath, join(folder, "vitest-results.json"));
    symlinkSync(dirname(stagePath), join(folder, "results-visual"), "dir");
    expect(scheduled.readReports(folder)).toEqual(legs.map(() => expected));

    // The CLI gets only synthetic settings. The preload never delegates to real fetch.
    const preload = join(temp, "fake-api.mjs");
    const issue = join(temp, "issue.json");
    put(
      preload,
      `
import { writeFileSync } from "node:fs";
const prefix = "https://api.example.invalid/repos/owner/repo/";
globalThis.fetch = async (url, { method, body }) => {
  if (!url.startsWith(prefix)) throw new Error("Unexpected API origin");
  const path = url.slice(prefix.length);
  let answer;
  if (method === "GET" && path === "actions/runs/1/jobs?filter=latest&per_page=100") answer = { jobs: [] };
  else if (method === "GET" && path.startsWith("actions/workflows/scheduled.yaml/runs?")) answer = { workflow_runs: [] };
  else if (method === "GET" && path.startsWith("issues?")) answer = [];
  else if (method === "POST" && path === "labels") answer = {};
  else if (method === "POST" && path === "issues") {
    writeFileSync(process.env.ISSUE, body, { flag: "wx" });
    answer = {};
  } else throw new Error("Unexpected API request");
  return { ok: true, status: 200, json: async () => answer };
};
`,
    );
    const result = spawnSync(process.execPath, ["--import", preload, ".github/ci/scheduled.mjs"], {
      cwd: join(import.meta.dirname, "../.."),
      encoding: "utf8",
      env: {
        ISSUE: issue,
        RESULTS: folder,
        NEEDS: '{"tests":{"result":"success"}}',
        GITHUB_REF: "refs/heads/main",
        GITHUB_TOKEN: "fake",
        GITHUB_RUN_ID: "1",
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/scheduled.yaml@refs/heads/main",
        GITHUB_API_URL: "https://api.example.invalid",
      },
    });
    expect(result.status, result.error?.message ?? result.stderr).toBe(1);
    const posted = readFileSync(issue, "utf8");
    expect(JSON.parse(posted)).toEqual({
      title: scheduled.TITLE,
      labels: [scheduled.LABEL],
      body: expect.stringContaining(`- \`${path} > case 3\`\n- \`${fallback}\``),
    });
    expect(posted).not.toMatch(/arbitrarySecretText|synthetic\/host/);
    expect(posted.match(/Example\.test\.ts > case 3/g)).toHaveLength(1);

    const alias = join(temp, "parent-alias");
    symlinkSync(temp, alias, "dir");
    expect(scheduled.readReports(join(alias, layout))).toEqual([]);
    const ancestor = join(temp, "ancestor-alias");
    symlinkSync(dirname(temp), ancestor, "dir");
    expect(scheduled.readReports(join(ancestor, basename(temp), layout))).toEqual([]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
