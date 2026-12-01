---
summary: Deploy the fabrikalfa Worker from a cloud session with Alchemy, check that its /health names the commit you deployed, and know that Alchemy keeps its state in the account's state store.
---

# Deploy fabrikalfa

fabrikalfa is the app that runs this repo's own work, in `fabrikalfa/`. Its Worker answers `GET /health` with
`{"status":"up","commit":"<commit>"}`. A deploy sets that commit from `git rev-parse HEAD`, so the answer says which
commit is live. This records the deploy first run for real on 2026-11-30, from a cloud session
([issue 2666](https://github.com/kamp-us/tea-fabrika/issues/2666)).

- [ ] **1. Before.** Check out the commit to deploy, normally `main` after a merge, with a clean tree:

  ```sh
  git status --porcelain   # prints nothing
  git rev-parse HEAD       # the commit the Worker will name
  ```

  The deploy reads the commit from git, not from the files, so a dirty tree would deploy code that does not match the
  commit it names.

- [ ] **2. Deploy.** From `fabrikalfa/`, in a cloud session:

  ```sh
  CI=true NODE_USE_ENV_PROXY=1 CLOUDFLARE_API_TOKEN=dummy_dummy_dummy_dummy_dummy_dummy_0000 pnpm run deploy
  ```

  The token given is a dummy: the proxy adds the real one for `api.cloudflare.com`
  ([rotate-cloudflare-token.md](./rotate-cloudflare-token.md)). `NODE_USE_ENV_PROXY=1` makes Node's `fetch` use the
  proxy. `CLOUDFLARE_ACCOUNT_ID` is set on the cloud environment. `CI=true` keeps two things out of the log and the
  container: Alchemy writes no state store credentials file and prints no store URL, which names the account subdomain.
  The script runs `FABRIKALFA_COMMIT=$(git rev-parse HEAD) alchemy deploy alchemy.run.ts --stage prod --yes`. A good
  run ends with `Done: 1 succeeded` and prints `{ url: 'https://fabrikalfa.<account-subdomain>.workers.dev' }`. A normal
  run's plan says `1 to update`, or no change. A missing or malformed commit fails the deploy with a `ConfigError`
  before anything is uploaded.

  **Once only: adopt.** The first deploy that keeps state in the account's store finds no row for the live Worker. Run
  that one as `pnpm run deploy --adopt` (pnpm adds the flag after the script's `--yes`). Its plan says `1 to adopted`
  and it uploads over the live Worker. Every later deploy runs without `--adopt`.

  **The store host.** A cloud session needs host `alchemy-state-store.<account-subdomain>.workers.dev` on the
  environment's allowed hosts. The store's reads and writes go there, and so does the short-lived preview Worker Alchemy
  uses to read the store's token. It is on this repo's environment.

  **The store may be updated.** When this Alchemy expects a newer store than the live one, a run with `--yes` updates
  the store Worker in place, and the log says `Updating Cloudflare State Store`. The live store is at version 7 and
  Alchemy `2.0.0-beta.85` expects 8, so the first deploy after this change updates it. That Worker serves every stack in
  the account that uses the default store, turbo-cache's too.

- [ ] **3. Check.**

  ```sh
  curl -s -i https://fabrikalfa.<account-subdomain>.workers.dev/health
  ```

  A good answer is `200` with `content-type: application/json`, `cache-control: no-store` and
  `{"status":"up","commit":"<commit>"}`, where the commit equals step 1's. `HEAD /health` is `200`, another method on
  `/health` is `405`, and any other path is `404`.

  A cloud session reaches that host only once it is on the environment's allowed hosts. The session asks for it through
  the environment's approval prompt, and the owner says yes or no there. The host is on this repo's environment since
  the first deploy.

- [ ] **4. Know where the state is.** Alchemy keeps state in the account's `alchemy-state-store` Worker, under stack
  `fabrikalfa`, stage `prod`, so it outlives the container. A resource taken out of the stack is deleted on the next
  deploy, and `alchemy destroy` works from any container. A local dev run, such as the laws in
  `fabrikalfa/src/worker.integration.test.ts`, keeps its state in its own `.alchemy/state` and never touches the store.

  Deploy from one session at a time: the store's source shows no lock, so two deploys at once are not known to be safe.
  Durable Object migrations are read from Cloudflare, not from state. Secrets set outside Alchemy, in the dashboard,
  survive a deploy. So do the ones set with `npx wrangler secret put <name> --name fabrikalfa`: the App's key,
  `GITHUB_APP_KEY` (PKCS#8 PEM text), and each asker's token hash, such as `ASKER_OWNER_SHA256`, named in
  `fabrikalfa/.fabrikalfa/fabrikalfa.toml`. No agent sets or sees them.

- [ ] **5. Never print** the account ID or the account subdomain in a public place, such as an issue, a commit or a
  pull request. Write `<account-id>` and `<account-subdomain>` instead.

## Enable CI_CONFIG writes

The owner enables the App's repository Variables read and write permission and accepts the
installation request. Before granting any asker access, verify that GitHub mints a token for exactly
`kamp-us/tea-fabrika` with `variables: write` and `metadata: read`. Revoke the test token after that
check. Stop rollout if the explicit permission is rejected or GitHub gives any other scope.

The owner names one asker for rollout. Add its `variable_writer` relation on
`repository:kamp-us/tea-fabrika` in `fabrikalfa/.fabrikalfa/fabrikalfa.toml`. Use the same bearer setup
as for a read grant. The signed `POST /grants` body has tag `SetRepositoryVariable`, repository
`kamp-us/tea-fabrika`, name `CI_CONFIG`, and the replacement JSON text in `value`.

For the strict validator migration, start from the current value. Keep every supported key and its
value. Remove only the stale keys, validate the replacement, and confirm the recorded hash and a
green CI config run. Keep one writer during rollout because GitHub offers no conditional update.
Remove the CLI's temporary allowance after the cleanup is verified.
[Strict validator PR](https://github.com/kamp-us/tea-fabrika/pull/2797)

A pending or unknown result stops later writes with 409 and returns the blocking ask ID. Inspect the
ledger and confirm the original host request has finished. Read the current GitHub value and hash its
exact UTF-8 bytes, or confirm the variable is absent. A matching hash shows what GitHub holds at that
time.

The owner signs a `POST /grants` with tag `ResolveRepositoryVariable`, repository
`kamp-us/tea-fabrika`, name `CI_CONFIG`, the returned ask ID in `blocked`, and one of these in
`observed`:

- `{ "_tag": "Present", "hash": "<64 lowercase hex digits>" }`
- `{ "_tag": "Missing" }`

A 200 means the ledger kept the resolution. A 409 means the requested ask is no longer the current
block. The request uses the ledger only.

## Verify issue comments

Deploy the clean, reviewed commit and confirm it at `GET /health`. The App needs Issues read and write on
`kamp-us/tea-fabrika`. The settings give `owner` the `commenter` relation on that repository.

The owner sends one signed `POST /grants` with the existing bearer. Keep command tracing off and read the bearer from
the owner's secret store. For the first live proof, use this body:

```json
{
  "_tag": "CommentOnIssue",
  "on": { "repository": "kamp-us/tea-fabrika", "number": 2411 },
  "text": "fabrikalfa can now post issue comments through a scoped GitHub App grant."
}
```

On 200, open the link in the `CommentWritten` record and confirm the comment is from `fabrikalfa[bot]`. Keep the link
and the comment permission decision, grant, and write record with their shared ask ID in the pull request.
If the reply goes missing or the result is uncertain, check the issue before sending another ask. Each new ask can post
a second comment.
