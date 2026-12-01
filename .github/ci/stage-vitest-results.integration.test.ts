import { execFileSync } from "node:child_process";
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
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import * as scheduled from "./scheduled.mjs";

it("SR4 scenario: replay the staged bytes through the flat and multiple-leg download layouts", async () => {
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
    const calls: unknown[] = [];
    const send: NonNullable<Parameters<typeof scheduled.main>[2]> = (url, request) => {
      if (request.method === "POST" && url.endsWith("/issues")) calls.push(JSON.parse(request.body ?? ""));
      const result = url.includes("/actions/runs/")
        ? { jobs: [] }
        : url.includes("/actions/workflows/")
          ? { workflow_runs: [] }
          : [];
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(result) });
    };
    for (const layout of ["flat", "nested"]) {
      const folder = join(temp, layout);
      const legs = layout === "flat" ? [""] : ["results-integration", "results-test"];
      for (const leg of legs) put(join(folder, leg, "vitest-results.json"), staged);
      put(join(folder, "other.json"), raw);
      put(join(folder, "results-extra", "vitest-results.json"), staged);
      if (layout === "nested") symlinkSync(stagePath, join(folder, "vitest-results.json"));
      symlinkSync(dirname(stagePath), join(folder, "results-visual"), "dir");
      expect(scheduled.readReports(folder)).toEqual(legs.map(() => expected));
      calls.length = 0;
      const result = await scheduled.mainFromDownloads(
        {
          RESULTS: folder,
          NEEDS: '{"tests":{"result":"success"}}',
          GITHUB_REF: "refs/heads/main",
          GITHUB_TOKEN: "fake",
          GITHUB_RUN_ID: "1",
          GITHUB_REPOSITORY: "owner/repo",
          GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/scheduled.yaml@refs/heads/main",
          GITHUB_API_URL: "https://api.example.invalid",
        },
        send,
      );
      expect(result).toEqual({ line: "scheduled: red, open", code: 1 });
      expect(calls).toEqual([
        {
          title: scheduled.TITLE,
          labels: [scheduled.LABEL],
          body: expect.stringContaining(`- \`${path} > case 3\`\n- \`${fallback}\``),
        },
      ]);
      expect(JSON.stringify(calls)).not.toMatch(/arbitrarySecretText|synthetic\/host/);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
