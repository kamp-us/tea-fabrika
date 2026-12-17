# Turborepo on pnpm workspaces, with a self-hosted cache and versioned CI settings

The repo's CI picks what to run with its own code (change classifiers, shard tables, lane splits and time tables), and large root configs make most changes look global: on 2026-11-28 (Pacific) a pull request paid for a full test run for editing trigger lines in `vitest.config.ts`, and `.oxlintrc.json` (9,805 lines) changed 28 times in 7 days. We decided to configure each tool the way its own docs say for a monorepo and delete the custom tooling that rebuilds what a tool already does: each package gets its own small configs and its own `test`, `lint` and `typecheck` tasks, and Turborepo on top of pnpm workspaces picks the tasks a change reaches (`turbo run <task> --affected`) and replays unchanged ones from a remote cache, so a root change is rare and a full run after one is honest.

We use no Vercel service, only Vercel's open-source tools: the remote cache is self-hosted on Cloudflare (R2 behind Turborepo's remote cache API), where the repo already deploys, and it is attached by a URL and a token from the environment, so running with no remote cache is a change of environment, not of code.

Settings that vary between the laptop, an agent box and CI, or get tuned, come from the environment. The exception to this rule is CI's own numbers, reviewed and versioned in place of the `CI_CONFIG` repository variable ([ADR 3173](./3173-ci-settings-are-reviewed-and-versioned.md)): since [ADR 3714](./3714-ci-numbers-live-in-the-workflow-that-uses-them.md) they are written in the workflow files. Turborepo's own settings are environment variables by design. A dependency pin (the Node version, an action's version) and a `cron:` line stay in the repo.

## Considered Options

- **Keep growing our own selection code.** Rejected: every new package or test kind needed new rules in it, and its root changes ran everything.
- **Vercel's hosted remote cache.** Rejected: no Vercel service, and Cloudflare is already where the repo deploys.

## Consequences

- oxlint is the one exception to a `lint` task per package: it runs once from the root, `pnpm lint:oxlint`, and each
  file takes its nearest config (spec https://github.com/kamp-us/tea-fabrika/issues/3649).
- Changes to CI's numbers are reviewed and recorded in Git (see [ADR 3173](./3173-ci-settings-are-reviewed-and-versioned.md); since [ADR 3714](./3714-ci-numbers-live-in-the-workflow-that-uses-them.md), in the workflow files).
- Per-file timing tables kept in git go away. If timing data is still needed, CI keeps it in its own cache, not in a commit.
