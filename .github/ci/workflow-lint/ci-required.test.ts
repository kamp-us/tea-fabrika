import { type Plant, rejects, step } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers ci-required.ts, the one required check, since monorepo M8 the judge of the
// one turbo job. Each plant is given to every generated valid workflow alone (wiring.test-support.ts), so an unrelated
// error cannot mask it.

const plants: Plant[] = [
  // The ci-required job: it waits on the turbo job, never skips, and its judge cannot be bypassed.
  ["ci-required does not need turbo", (w) => void (w.jobs["ci-required"].needs = [])],
  ["ci-required needs another job as a bare name, not a list", (w) => void (w.jobs["ci-required"].needs = "lint")],
  [
    "a new job ci-required does not need",
    (w) => void Object.assign(w.jobs, { lint: { "timeout-minutes": 5, steps: [{ run: "pnpm lint" }] } }),
  ],
  ...["!cancelled()", "success()", ""].map((condition): Plant => [
    `ci-required runs only on ${condition || "no condition"}`,
    (w) => void (w.jobs["ci-required"].if = condition),
  ]),
  ["ci-required ignores its failure", (w) => void Object.assign(w.jobs["ci-required"], { "continue-on-error": true })],
  [
    "ci-required judge ignores its failure",
    (w) => void Object.assign(step(w, "ci-required", "judge"), { "continue-on-error": true }),
  ],
  ["ci-required bypassed", (w) => void (step(w, "ci-required", "judge")["run"] = "echo pass")],
  [
    "ci-required reads needs.*.result only",
    (w) => void (step(w, "ci-required", "judge")["env"] = { NEEDS: `\${{ toJSON(needs.*.result) }}` }),
  ],
  ["ci-required second step", (w) => void w.jobs["ci-required"].steps.push({ run: "exit 0" })],
  [
    "ci-required cancels the run",
    (w) =>
      void w.jobs["ci-required"].steps.push({
        name: "stop",
        run: 'gh run cancel "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY"',
      }),
  ],
  [
    "turbo cancels the run by the REST call",
    (w) =>
      void w.jobs.turbo.steps.push({
        name: "stop",
        if: "failure()",
        run: 'gh api -X POST "repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/cancel"',
      }),
  ],
  ["the workflow's token may write", (w) => void (w.permissions = { contents: "read", actions: "write" })],
  [
    "a checkout keeps the token",
    (w) => void (step(w, "ci-required", "checkout")["with"] = { "sparse-checkout": ".github/ci" }),
  ],
];

rejects(plants);
