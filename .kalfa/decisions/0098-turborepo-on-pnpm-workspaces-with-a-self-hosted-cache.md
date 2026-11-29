# Turborepo on pnpm workspaces, with a self-hosted cache and CI config in the environment

The repo's CI picks what to run with its own code (change classifiers, shard tables, lane splits and time tables), and large root configs make most changes look global: on 2026-11-28 (Pacific) a pull request paid for a full test run for editing trigger lines in `vitest.config.ts`, and `.oxlintrc.json` (9,805 lines) changed 28 times in 7 days. We decided to configure each tool the way its own docs say for a monorepo and delete the custom tooling that rebuilds what a tool already does: each package gets its own small configs and its own `test`, `lint` and `typecheck` tasks, and Turborepo on top of pnpm workspaces picks the tasks a change reaches (`turbo run <task> --affected`) and replays unchanged ones from a remote cache, so a root change is rare and a full run after one is honest.

We use no Vercel service, only Vercel's open-source tools: the remote cache is self-hosted on Cloudflare (R2 behind Turborepo's remote cache API), where the repo already deploys, and it is attached by a URL and a token from the environment, so running with no remote cache is a change of environment, not of code.

CI follows the twelve-factor rules. Config that varies between the laptop, an agent box and CI, or gets tuned, comes from the environment: in CI one JSON repository variable, `CI_CONFIG`, read with `fromJSON(vars.CI_CONFIG)` and checked against a schema kept in the repo, so a workflow file holds no tunable number and tuning one needs no commit. Turborepo's own settings are environment variables by design. A dependency pin (the Node version, an action's version) and a `cron:` line stay in the repo.

## Considered Options

- **Keep growing our own selection code.** Rejected: every new package or test kind needed new rules in it, and its root changes ran everything.
- **Vercel's hosted remote cache.** Rejected: no Vercel service, and Cloudflare is already where the repo deploys.

## Consequences

- A repository variable change leaves no git history: the organization's audit log is its record. Cloud sessions cannot set repository variables, so a person or a machine with that access sets `CI_CONFIG`.
- Per-file timing tables kept in git go away. If timing data is still needed, CI keeps it in its own cache, not in a commit.
