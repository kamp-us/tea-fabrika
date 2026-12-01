import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runsFor } from "@kalfa/quality/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { parse } from "yaml";
import * as scheduled from "./scheduled.mjs";

const reportEnv = {
  GITHUB_TOKEN: "token-made-up",
  GITHUB_REPOSITORY: "owner/repo",
  GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/scheduled.yaml@refs/heads/main",
  GITHUB_REF: "refs/heads/main",
  GITHUB_API_URL: "https://api.example.invalid",
  GITHUB_RUN_ID: "7",
};

const fake = () => {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const send: NonNullable<Parameters<typeof scheduled.main>[2]> = (url, { method, body }) => {
    calls.push({ method, url, body: body === undefined ? undefined : JSON.parse(body) });
    const answer = url.includes("/actions/runs/")
      ? { jobs: [] }
      : url.includes("/actions/workflows/")
        ? { workflow_runs: [] }
        : [];
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(answer) });
  };
  return { calls, send };
};

it("SR4: only guarded flat or named-leg evidence reaches the scheduled verdict", async () => {
  const download = "/runner/results";
  await fc.assert(
    fc.asyncProperty(
      fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/),
      fc.integer({ min: 1, max: 30 }),
      async (name, ordinal) => {
        const path = `kalfa/config/src/${name}.test.ts`;
        const fallback = `kalfa/config/src/${name}-import.spec.ts`;
        const row = { path, status: "failed", durationMs: 6, cases: [{ ordinal, status: "failed", durationMs: 1.5 }] };
        const files = [row, { path: fallback, status: "failed", durationMs: null, cases: [] }];
        const noise = { title: "arbitraryTokenText", failureMessages: ["/synthetic/host\n`"] };
        const noisyBytes = JSON.stringify({
          files: files.map((file) => ({ ...file, ...noise, cases: file.cases.map((test) => ({ ...test, ...noise })) })),
          ...noise,
        });
        const leaf = "vitest-results.json";
        const opened: string[] = [];
        const entries = new Map<string, "directory" | "file" | "other">();
        const contents = new Map<string, string>();
        const put = (path: string, text = noisyBytes, kind: "file" | "other" = "file") => {
          entries.set(`${download}/${path}`, kind);
          contents.set(`${download}/${path}`, text);
        };
        const io = {
          kind: (path: string) => entries.get(path),
          readText: (path: string) => {
            opened.push(path);
            return contents.get(path) ?? "";
          },
        };
        expect(scheduled.readReports("", io)).toEqual([]);
        entries.set("/", "directory");
        entries.set("/runner", "directory");
        expect(scheduled.readReports(download, io)).toEqual([]);
        entries.set(download, "other");
        put(leaf);
        expect(scheduled.readReports(download, io)).toEqual([]);
        expect(opened).toEqual([]);
        entries.delete(`${download}/${leaf}`);
        entries.set(download, "directory");
        expect(scheduled.readReports(download, io)).toEqual([]);
        for (const path of [
          "unrelated.json",
          `.hidden/${leaf}`,
          `unrelated/${leaf}`,
          `results-extra/${leaf}`,
          `results-test/nested/${leaf}`,
        ])
          put(path);
        put("raw.json", JSON.stringify({ testResults: [{ name: path, status: "failed" }] }));
        for (const bad of [
          { ...row, path: `/workspace/${path}` },
          { ...row, path: `./${path}` },
          { ...row, path: `${path}/../${name}.test.ts` },
          { ...row, path: `${path}\n` },
          { ...row, path: `${path}\`` },
          { ...row, path: `C:${path}` },
          { ...row, path: `.hidden/${path}` },
          { ...row, path: `${path}.bak/README.md` },
          { ...row, status: "todo" },
          { ...row, durationMs: -1 },
          { ...row, durationMs: "1" },
          { ...row, durationMs: undefined },
          { ...row, cases: null },
          ...[0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, "1"].map((bad) => ({
            ...row,
            cases: [{ ordinal: bad, status: "failed", durationMs: null }],
          })),
          { ...row, cases: [{ ordinal, status: "unknown", durationMs: 0 }] },
          { ...row, cases: [{ ordinal, status: "failed", durationMs: -1 }] },
          { ...row, cases: [{ ordinal, status: "failed" }] },
        ]) {
          put(leaf, JSON.stringify({ files: [bad] }));
          expect(scheduled.readReports(download, io), JSON.stringify(bad)).toEqual([]);
        }
        put(leaf, '{"files":[{"path":' + JSON.stringify(path) + ',"status":"failed","durationMs":1e400,"cases":[]}]}');
        expect(scheduled.readReports(download, io)).toEqual([]);
        put(leaf, "{");
        expect(scheduled.readReports(download, io)).toEqual([]);
        put(leaf, noisyBytes, "other");
        put(`results-visual/${leaf}`);
        entries.set(`${download}/results-visual`, "other");
        opened.length = 0;
        expect(scheduled.readReports(download, io)).toEqual([]);
        expect(opened).toEqual([]);
        const here = { ...reportEnv, RESULTS: download, NEEDS: JSON.stringify({ tests: { result: "success" } }) };
        const empty = fake();
        expect(await scheduled.mainFromDownloads(here, empty.send, io)).toEqual({
          line: "scheduled: green, nothing to report",
          code: 0,
        });
        const redJob = fake();
        expect(
          (await scheduled.mainFromDownloads({ ...here, NEEDS: '{"tests":{"result":"failure"}}' }, redJob.send, io))
            .code,
        ).toBe(1);
        expect(redJob.calls.find((call) => call.method === "POST" && call.url.endsWith("/issues"))?.body).toMatchObject(
          { body: expect.stringContaining("No test report names a failure") },
        );
        put(leaf);
        expect(scheduled.readReports(download, io)).toEqual([{ files }]);
        const { stage } = await import("./stage-vitest-results.ts");
        const checkout = "/work/repo";
        const raw = JSON.stringify({
          testResults: [
            {
              name: path,
              status: "failed",
              startTime: 10,
              endTime: 16,
              assertionResults: [
                ...Array.from({ length: ordinal - 1 }, () => null),
                { status: "failed", duration: 1.5, fullName: noise.title },
              ],
            },
            { name: fallback, status: "failed", assertionResults: [] },
          ],
        });
        let staged = "";
        stage(
          { GITHUB_WORKSPACE: checkout, RUNNER_TEMP: "/runner", GITHUB_OUTPUT: "/runner/output" },
          {
            canonicalRoot: () => checkout,
            trackedTree: () =>
              ["kalfa/config/package.json", "kalfa/config/vitest.config.ts", path, fallback]
                .map((path) => `100644 blob ${"0".repeat(40)}\t${path}\0`)
                .join(""),
            kind: (path) => (path.endsWith("test-report.json") ? "file" : "directory"),
            readText: () => raw,
            publish: (_temp, bytes) => {
              staged = bytes;
            },
          },
        );
        for (const prefix of ["", "results-test/", "results-integration/", "results-visual/"]) {
          entries.delete(`${download}/${leaf}`);
          if (prefix !== "") entries.set(`${download}/${prefix.slice(0, -1)}`, "directory");
          put(`${prefix}${leaf}`, staged);
          opened.length = 0;
          expect(scheduled.readReports(download, io)).toEqual([{ files }]);
          expect(opened).toEqual([`${download}/${prefix}${leaf}`]);
          entries.set("/runner", "other");
          opened.length = 0;
          expect(scheduled.readReports(download, io)).toEqual([]);
          expect(opened).toEqual([]);
          entries.set("/runner", "directory");
          const { send, calls } = fake();
          expect(await scheduled.mainFromDownloads(here, send, io)).toEqual({ line: "scheduled: red, open", code: 1 });
          const issue = calls.find((call) => call.method === "POST" && call.url.endsWith("/issues"));
          expect(issue?.body).toMatchObject({
            body: expect.stringContaining(`- \`${path} > case ${ordinal}\`\n- \`${fallback}\``),
          });
          expect(JSON.stringify(issue?.body)).not.toMatch(/arbitraryTokenText|synthetic/);
          if (prefix !== "") entries.delete(`${download}/${prefix.slice(0, -1)}`);
        }
      },
    ),
    { seed: 3131, numRuns: runsFor({ fast: 30, full: 150 }) },
  );
});

it("SR5 format: the schedule stages after the archive and uploads only its visible results file", () => {
  const workflow = parse(readFileSync(join(import.meta.dirname, "../workflows/scheduled.yaml"), "utf8"));
  const steps: { name?: string; id?: string }[] = workflow.jobs.tests.steps;
  const at = steps.findIndex((step) => step.name === "package archive");
  expect(at).toBeGreaterThan(0);
  expect(steps.find((step) => step.id === "install")).toEqual({ id: "install", run: "pnpm install --frozen-lockfile" });
  expect(steps.slice(at + 1)).toEqual([
    {
      name: "stage Vitest results",
      id: "vitest-results",
      if: "${{ !cancelled() && steps.install.outcome == 'success' }}",
      "continue-on-error": true,
      run: expect.stringContaining("stage-vitest-results.ts"),
    },
    {
      name: "results",
      if: "${{ !cancelled() && steps.vitest-results.outputs.path != '' }}",
      uses: "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9",
      with: {
        name: "results-${{ matrix.shard }}",
        path: "${{ steps.vitest-results.outputs.path }}",
        "if-no-files-found": "ignore",
        "retention-days": 7,
      },
    },
  ]);
  expect(workflow.jobs.report.steps.find((step: { name?: string }) => step.name === "results")).toEqual({
    name: "results",
    uses: "actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333",
    "continue-on-error": true,
    with: { pattern: "results-*", path: "${{ runner.temp }}/results" },
  });
});
