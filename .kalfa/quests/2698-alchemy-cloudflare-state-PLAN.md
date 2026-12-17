# Plan: fabrikalfa and turbo-cache keep Alchemy state in Cloudflare (ticket 2698)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2698. Version: today's tooling (`fabrikalfa/`, `next/apps/turbo-cache`),
not `next/` product code. Alchemy is `2.0.0-beta.85` in `pnpm-lock.yaml` (alchemy and `@alchemy.run/cloudflare`, the latter
patched, but the patch does not touch `src/StateStore/`).

**Doubt at the top (80%).** The brief says to set `state: Cloudflare.state()` in both stacks. For fabrikalfa, doing only that
breaks law H6 in `fabrikalfa/src/worker.integration.test.ts`, or worse, makes it write a `local` stage into the real store.
The stack's own `state` layer wins over the `Effect.provide(localState())` the test wraps around `deploy`: `Stack.make`
builds the stack's layer and merges it last (`alchemy/src/Stack.ts`, `build` and `make`, lines 286 to 365). So this plan
has fabrikalfa's stack pick its store by Alchemy's own dev flag: local state under `dev` (local workerd runs, the laws),
`Cloudflare.state()` with no options for a real deploy. turbo-cache has no dev law and gets plain `Cloudflare.state()`.
The lead can say no and take the brief's shape as written, but then H6 needs another way to stay off the account.

## How others do it

- **Alchemy's own default.** `Cloudflare.state()` keeps state in the account's `alchemy-state-store` Worker
  (`@alchemy.run/cloudflare/src/StateStore/State.ts`, `state`, line 79; default name `STATE_STORE_SCRIPT_NAME`). Alchemy's
  own error text names it the required default (`alchemy/src/Stack.ts` line 300). State is keyed by stack and stage
  (`alchemy/src/State/HttpStateApi.ts`, lines 59 to 78), so `fabrikalfa/prod` and `turbo-cache/prod` sit apart in one store.
- **Local for dev, remote for deploys.** Alchemy v1's docs put this split in the app file: the remote store only in CI,
  the file store elsewhere. v2 makes it a Layer, and `AlchemyContext.dev` is the flag Alchemy itself sets for `alchemy dev`
  and for the laws' `deploy({ dev: true })` (`alchemy/src/AlchemyContext.ts`, `alchemy/src/EvalStack.ts` line 38). Terraform
  and Pulumi do the same: a local backend while you try things, a remote backend for the real stack.
- **Moving live resources under new state is an import.** Terraform says `terraform import`, Pulumi says `pulumi import`;
  Alchemy says `--adopt` (`alchemy/src/AdoptPolicy.ts`): with no state row, it reads the live resource and records it.
  Done once, then state knows it. Alchemy also has `alchemy state migrate` (`alchemy/src/Alchemist/State.ts` line 205), but
  that moves rows from a store that still has them; a fresh container's local store has none, so `--adopt` is the tool.

What the source says a run does, read in `State.ts`:

1. `resolveAccountId`, then `observeServedVersion` asks Cloudflare which store version is live.
2. No cached credentials, so `loginWithCloudflare`: lists the account's Secrets Store (needs Secrets Store access), uploads a
   short-lived edge preview Worker that binds the store's token secret, and reads it over HTTPS (`readSecretViaEdge`,
   line 902). The edge preview's reply comes from the store's workers.dev host.
3. With `CI=true` it writes no credentials file (line 640) and prints no store URL (line 655). Without `CI`, it writes them
   under the Alchemy home and prints `url: https://alchemy-state-store.<account-subdomain>.workers.dev`. So `CI=true` stays
   in every documented deploy line: it keeps the subdomain out of the log.
4. If the store is older than this Alchemy expects, `upgradeOutdated` redeploys it in place when `--yes` is passed
   (`alchemy/src/State/Provisioning.ts` line 66; `--yes` sets `updateStateStore`, `alchemy/src/Cli/commands/deploy.ts`
   line 161). Both deploy scripts pass `--yes`. Without it, a CI run fails with a `StateStoreError` naming
   `alchemy state bootstrap`.

## The shape

`fabrikalfa/alchemy.run.ts` (sketch; the builder settles the exact types against beta.85):

```ts
// fabrikalfa's stack: the Worker of `src/worker.ts`, deployed by `pnpm run deploy` here (runbook: .kalfa/runbooks/deploy-fabrikalfa.md).
// State lives in the account's Alchemy state store (`Cloudflare.state()`), so it outlives the container. A dev run, such as the laws in
// `src/worker.integration.test.ts`, keeps local state instead, so it never reads or writes the account.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect, Layer } from "effect";

import { Worker } from "./src/worker.ts";

const state = Layer.unwrap(
  Effect.gen(function* () {
    const context = yield* Alchemy.AlchemyContext;

    return context.dev ? Alchemy.localState() : Cloudflare.state();
  }),
);

export default Alchemy.Stack(
  "fabrikalfa",
  { providers: Cloudflare.providers(), state },
  Effect.gen(function* () {
    const worker = yield* Worker;

    return { url: worker.url };
  }),
);
```

If the two branches do not unify, annotate `state` as `Layer.Layer<State, never, StackServices>` (both types from `alchemy`;
`StackServices` holds `AlchemyContext`, `alchemy/src/Stack.ts` line 35). Read the service the v4 way `node_modules/effect/AGENTS.md` shows.

`next/apps/turbo-cache/alchemy.run.ts`: `state: Cloudflare.state()`, and the header's two state lines say state lives in
the account's store and outlives the box.

Both `package.json` `deploy` scripts drop `--adopt` and keep `--yes`:

```json
"deploy": "FABRIKALFA_COMMIT=$(git rev-parse HEAD) alchemy deploy alchemy.run.ts --stage prod --yes"
"deploy": "alchemy deploy alchemy.run.ts --stage prod --yes"
```

The one-time adopt is `pnpm run deploy --adopt`: pnpm appends arguments after the script name, so the command ends in
`--yes --adopt`.

## One value traced through

The first fabrikalfa deploy after merge, from a fresh cloud container:

1. The lead runs `CI=true NODE_USE_ENV_PROXY=1 CLOUDFLARE_API_TOKEN=<dummy> pnpm run deploy --adopt` in `fabrikalfa/`.
2. The Alchemy CLI builds the stack with `dev: false`, so `state` is `Cloudflare.state()`.
3. Its init sees the store live, finds no credentials file, and reads the store token through the edge preview. The proxy
   adds the real API token for `api.cloudflare.com`; the store host is on the environment's allowed hosts.
4. The plan finds no `fabrikalfa/prod` row for the Worker. `--adopt` reads the live Worker and records it: the run says
   `1 to adopted` and uploads over it, as today.
5. The row is now in the store. A second deploy from another fresh container, with plain `pnpm run deploy`, reads that row
   and says `1 to update` (or no change), never `adopted`. That pair is the ticket's done-when.

The same stack under the laws: `deploy({ stage: "local", dev: true })` makes `context.dev` true, `state` is
`localState()`, and rows land in the test home's `.alchemy/state`.

## Laws

| Id  | Kind                                                               | Law                                                                                                                                                             | Generated inputs                                                         | Plant (product code that turns it red)                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | test, in `fabrikalfa/src/worker.integration.test.ts` (H6 extended) | Deployed locally with a good `FABRIKALFA_COMMIT`, besides answering `/health` with it, the deploy kept its state in the test home: `<dotAlchemy>/state` exists. | Yes: the existing `commit` draw, one run (each draw is a workerd start). | `fabrikalfa/alchemy.run.ts` sets `state: Cloudflare.state()` for every run, dropping the dev branch. With no Cloudflare variables, init dies and H6 is red; even if it got through, no local state dir is written.                |
| L2  | test, same file                                                    | The local deploy reaches no Cloudflare account: `deployLocal`'s `withEnv` unsets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for the run.                | No: a fixed setting of the harness, not an input class.                  | Same plant as L1. With the variables unset, the planted `Cloudflare.state()` fails at `resolveAccountId` instead of writing a `local` stage into the real store from a cloud session. This makes L1's plant safe to run anywhere. |

H7's existing check that `<dotAlchemy>/state` does not exist after a refused deploy stays. It is only meaningful once L1
proves the dir is where state goes.

In `deployLocal`, drop the `Effect.provide(localState())` and its import: the stack's own layer shadows it, so it does
nothing and misleads a reader. Keep it, with a one-line comment why, only if dropping it fails `typecheck`.

What no test here can see, and why no stand-in will do:

- That a real deploy reads and writes the Cloudflare store. Proving it means a real deploy, and the brief rules out a test
  that deploys. The lead proves it after merge: two deploys from two fresh cloud sessions, the second without `--adopt`.
- That the deploy scripts dropped `--adopt`. A test that reads `package.json` text would only restate the line; the
  second real deploy above is the check that matters.

No `## Generators` section: L1 reuses H6's one draw, and L2 has no input class.

## Docs

- `.kalfa/runbooks/deploy-fabrikalfa.md`:
  - Step 2: the deploy line stays (with `CI=true`); the script quoted drops `--adopt`. Say a normal run's plan shows an
    update, not an adopt. Add the one-time adopt: the first deploy under the store, over the live Worker, is
    `pnpm run deploy --adopt`, and only then. Say why `CI=true` matters: no credentials file and no store URL in the log.
  - A cloud session needs host `alchemy-state-store.<account-subdomain>.workers.dev` on the environment's allowed hosts.
    The store's reads and writes and the edge preview's secret read both go there. It is on this repo's environment.
  - Say a run with `--yes` may update the store Worker in place when Alchemy is newer than the store; the log then says
    `Updating Cloudflare State Store`. That Worker serves every stack in the account that uses the default store.
  - Step 4 is rewritten: state lives in the account's `alchemy-state-store` Worker, under stack `fabrikalfa`, stage `prod`.
    A removed resource is deleted on the next deploy, and `alchemy destroy` works from any container. Keep "deploy from one
    session at a time": I found no lock in the HTTP store's source, so two deploys at once are not known to be safe.
    Drop the paragraph that asks for Secrets Store Edit as a future step; it is now the token table's line.
- `.kalfa/runbooks/rotate-cloudflare-token.md`: step 1 says "exactly these four permissions", and the table gains
  `| Account | Secrets Store | Edit |`. One line on why: the deploy reads the state store's token from Secrets Store.
- `kalfa/turbo-cache/README.md`, Deploy section: the token list gains Secrets Store Edit; the state line says state lives in
  the account's store; the normal deploy passes no `--adopt`; the first deploy under the store is `pnpm run deploy --adopt`
  once, with `TURBO_TOKEN_SHA256` set as always; a cloud session needs the store host allowed.
- No new domain words: "state store" is Alchemy's word, and no caller of fabrikalfa or turbo-cache sees it. No glossary
  change.

Every doc writes `<account-id>` and `<account-subdomain>`, never the real values.

## Files

| File                                         | Change                                       | Product lines expected |
| -------------------------------------------- | -------------------------------------------- | ---------------------- |
| `fabrikalfa/alchemy.run.ts`                  | dev pick of `state`, header comment          | about 10               |
| `fabrikalfa/package.json`                    | drop `--adopt` from `deploy`                 | 1                      |
| `next/apps/turbo-cache/alchemy.run.ts`       | `Cloudflare.state()`, header comment         | about 3                |
| `next/apps/turbo-cache/package.json`         | drop `--adopt` from `deploy`                 | 1                      |
| `fabrikalfa/src/worker.integration.test.ts`  | L1, L2; drop the dead `localState()` provide | 0 (test, about 8)      |
| `.kalfa/runbooks/deploy-fabrikalfa.md`       | steps 2 and 4, store host, adopt once        | 0 (prose, about 25)    |
| `.kalfa/runbooks/rotate-cloudflare-token.md` | fourth permission                            | 0 (prose, about 3)     |
| `kalfa/turbo-cache/README.md`                | Deploy section                               | 0 (prose, about 8)     |

Out of scope: turbo's client config (lane 2695), root typecheck and CI config (lane 2682). Nothing here touches either.

## Size

One slice, about one agent hour, landing whole:

1. Both stacks, both scripts, the two laws and the three docs. Checks: `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run typecheck --filter=@kampus/fabrikalfa --filter=@kampus/turbo-cache`, and L1 and L2 by
   path with `vitest run fabrikalfa/src/worker.integration.test.ts` in the cloud session (it starts workerd, so never on
   the laptop). Then the end checks from `AGENTS.md`.

The real deploys are not in this slice: the lead runs them after merge, adopt once per stack, then a plain deploy from a
second fresh session.

## Calls

- fabrikalfa picks its store by `AlchemyContext.dev`, not by stage name or `CI` (80%). Why: it is Alchemy's own flag for
  "this run is local", it is what the laws already set, and it keeps `alchemy dev` off the account too. A stage check
  (`stage === "prod"`) would send any non-prod real deploy to local state and lose it. Cost: about 6 lines and one more
  thing a reader must follow.
- turbo-cache gets plain `Cloudflare.state()` with no dev branch (75%). Why: no law or dev run uses it; solve the problem
  we have. Cost: an `alchemy dev` there one day would write a dev stage into the real store, which is harmless and visible.
- Keep `--yes` in both scripts (85%). It also allows a store upgrade in place, which is what an unattended deploy needs;
  the doc says so.

## Findings

- The `Effect.provide(localState())` in `fabrikalfa/src/worker.integration.test.ts` `deployLocal` has never done
  anything: the stack's own `state` layer wins (`alchemy/src/Stack.ts`, `make` merges the stack's context last). It
  passed only because the stack also said `localState()`. This plan removes it as part of L1.
- The live `alchemy-state-store` Worker was made outside this repo's stacks, and its version is unknown. If it is older
  than beta.85 expects, the first deploy with `--yes` redeploys it. If another tool on the account uses that store with an
  older Alchemy, that tool may then break. Not checked: reading the live version needs the account.

## Unresolved questions

- OK to add dev branch in fabrikalfa stack (beyond brief's bare `Cloudflare.state()`)?
