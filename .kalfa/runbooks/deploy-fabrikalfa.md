---
summary: Deploy the fabrikalfa Worker from a cloud session with Alchemy, check that its /health names the commit you deployed, and know where Alchemy's state is kept.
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
  proxy. `CLOUDFLARE_ACCOUNT_ID` is set on the cloud environment. The script runs
  `FABRIKALFA_COMMIT=$(git rev-parse HEAD) alchemy deploy alchemy.run.ts --stage prod --adopt --yes`. A good run ends
  with `Done: 1 succeeded` and prints `{ url: 'https://fabrikalfa.<account-subdomain>.workers.dev' }`. The first
  deploy's plan said `1 to create`. A deploy with no local state, as a fresh container has, says `1 to adopted` and
  uploads over the live Worker. Each took about 7 seconds. A missing or malformed commit fails the deploy with a `ConfigError` before anything is uploaded.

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

- [ ] **4. Know where the state is.** Alchemy keeps its state in `fabrikalfa/.alchemy/state`. It is gitignored and gone
  with the container, so each deploy starts with none, and `--adopt` takes the Worker over by its name. That loses
  three things:

  - A resource taken out of the stack is not deleted from Cloudflare, since state never knew it. Delete it by hand.
  - `alchemy destroy` from a new container finds nothing to destroy.
  - Two sessions deploying at once are not kept apart. Deploy from one session at a time.

  With one Worker and no other resource, none of these bites yet. Durable Object migrations are read from Cloudflare,
  not from state, so a later Durable Object is safe. Secrets set outside Alchemy, in the dashboard, survive a deploy.

  To keep state between containers, the token needs one more permission, Account, Secrets Store, Edit. Then the
  stack's `state: Alchemy.localState()` in `fabrikalfa/alchemy.run.ts` becomes `state: Cloudflare.state()`.

- [ ] **5. Never print** the account ID or the account subdomain in a public place, such as an issue, a commit or a
  pull request. Write `<account-id>` and `<account-subdomain>` instead.
