---
summary: Deploy the fabrikalfa Worker with Alchemy, verify its commit at /health, and hand off a live bot rollout.
---

# Deploy fabrikalfa

fabrikalfa is the app that runs this repo's own work, in `fabrikalfa/app/`. Its Worker answers `GET /health` with
`{"status":"up","commit":"<commit>"}`. A deploy sets that commit from `git rev-parse HEAD`, so the answer says which
commit is live. This records the deploy first run for real on 2026-11-30, from a cloud session
([issue 2666](https://github.com/kamp-us/tea-fabrika/issues/2666)).

For a live bot rollout, use [the rollout handoff](#hand-off-a-live-bot-rollout) before applying.

- [ ] **1. Before.** Check out the commit to deploy, normally `main` after a merge, with a clean tree:

  ```sh
  git status --porcelain   # prints nothing
  git rev-parse HEAD       # the commit the Worker will name
  ```

  The deploy reads the commit from git, not from the files, so a dirty tree would deploy code that does not match the
  commit it names.

- [ ] **2. Deploy.** From `fabrikalfa/app/`, in a cloud session:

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
  the store Worker in place, and the log says `Updating Cloudflare State Store`. The live store is at version 8,
  which Alchemy `2.0.0-beta.85` expects, so a deploy with this Alchemy leaves it alone. That Worker serves every stack in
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
      `fabrikalfa/app/src/worker.integration.test.ts`, keeps its state in its own `.alchemy/state` and never touches the store.

  Deploy from one session at a time: the store's source shows no lock, so two deploys at once are not known to be safe.
  Durable Object migrations are read from Cloudflare, not from state. Secrets set outside Alchemy, in the dashboard,
  survive a deploy. So do the ones set with `npx wrangler secret put <name> --name fabrikalfa`: the App's key,
  `GITHUB_APP_KEY` (PKCS#8 PEM text), each asker's token hash, such as `ASKER_OWNER_SHA256`, named in
  `fabrikalfa/app/.fabrikalfa/fabrikalfa.toml`, and the digest key, `BOT_WRITE_DIGEST_KEY` (32 random bytes as base64
  text). No agent sets or sees them.

  The digest key tells an exact retry of a bot write from a changed one without keeping what was written. While it is
  missing or malformed, every bot write answers 503 with `no_digest_key`, keeps nothing and sends nothing. After it
  changes, a retry of an earlier request answers 409 with `request_changed` and sends nothing, so change it only when no
  retry is expected.

- [ ] **5. Never print** the account ID or the account subdomain in a public place, such as an issue, a commit or a
      pull request. Write `<account-id>` and `<account-subdomain>` instead.

## Hand off a live bot rollout

Before telling the owner they can leave, put the following in the rollout ticket or pull request. Name the people or
roles that will be available at each step and record what each person is waiting for.

| Who                 | When they are needed                                                                                                                            | What waits if they are unavailable                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner               | Approve the scope of this rollout, including its live proof and the existing App permissions it relies on. Link the decision.                   | Work outside the recorded approval waits for the owner. A pending apply prompt or signed proof is a handoff to the person responsible for that step. |
| Deployment operator | Apply the exact reviewed commit in an authorized, ordinary interactive terminal where Alchemy shows its plan and accepts the operator's answer. | Apply waits for that terminal and operator. An agent may prepare the handoff and, in an authorized context, preview the release.                     |
| Bearer holder       | After health confirms the reviewed commit, send the approved signed request. Only the holder reads and uses the existing bearer.                | The signed proof waits. The holder keeps the bearer in their secret store and uses it with command tracing off.                                      |

Reuse the recorded decision while its scope still holds. The owner who approved the rollout may also be the operator,
the bearer holder, or both. State when they need to return for either role before they leave. The handoff contains
the decision link, full reviewed commit, check links, target stack and stage, expected preview, approved proof target,
and the current health result. Keep credentials and the account hostname out of the handoff.

1. **Check before preview.** Verify the recorded scope covers the rollout, the clean checkout matches the reviewed
   SHA, its required checks passed, and the existing App installation covers the target repository with the approved
   permissions. Stop if any of those checks fail or a permission change would be needed. Read `GET /health` using
   step 3 above. If it already returns 200,
   `status: up`, and the exact reviewed commit, skip to the proof handoff in step 4. If health cannot be read or its
   response is malformed, resolve that before proceeding.
2. **Preview the change.** In the authorized Cloudflare context from `fabrikalfa/app/`, set `FABRIKALFA_COMMIT` to that
   SHA and run `pnpm exec alchemy plan alchemy.run.ts --stage prod`. For the bot rollout, expect only an in-place update
   of the `fabrikalfa` Worker with its reviewed settings and commit, with no Ledger migration. A no-op with a different
   commit at health needs investigation. Stop on unexpected changes, including adoption, drift repair, a state store
   upgrade or bootstrap, or a Ledger migration. A live preview may use Alchemy's state store authentication Worker.
3. **Hand off apply.** Give the operator the SHA and expected preview. The operator checks health again before apply,
   since another operator may have already deployed the commit. If health now confirms the reviewed commit, skip to
   step 4. If health still shows the prior commit, the operator runs `git status --porcelain` and `git rev-parse HEAD`
   from `fabrikalfa/app/` in the terminal that will run apply. Both commands must succeed. The first must print nothing
   and the second must print the full SHA from the handoff. If either check fails, apply and proof wait for the
   operator to get to a clean checkout of the reviewed commit and repeat the checks.

   Use the SHA from that verified checkout as `FABRIKALFA_COMMIT` when running
   `pnpm exec alchemy deploy alchemy.run.ts --stage prod` in the same terminal with authorized Cloudflare access. Keep
   the interactive prompt and Alchemy's guards enabled. The routine deploy script
   passes `--yes`, so use the interactive command above for a rollout. Stop if health is unreadable or names an
   unexpected commit, if there is no apply prompt, or if the apply plan differs from the preview. Stop on an unclear
   apply result and check health before considering another apply.

4. **Hand off the proof.** Verify `GET /health` returns 200, `status: up`, and the exact reviewed SHA, whether apply ran
   or health already matched. If health is missing, reports an error, or names a different commit after apply, stop
   before any signed request. Share the confirmed SHA and approved proof target with the bearer holder. Record the
   safe proof result and link. If the proof result is uncertain, check the target and ledger before retrying.

The [first rollout decision](https://github.com/kamp-us/tea-fabrika/issues/2669#issuecomment-7331135372) and its
[health result](https://github.com/kamp-us/tea-fabrika/pull/3065#issuecomment-7333959716) show what to hand off.

### Rehearse the handoff offline

Read the roles and steps above with these sample responses in place of the release tools. Use
`1111111111111111111111111111111111111111` as the reviewed SHA and
`2222222222222222222222222222222222222222` as the prior SHA. Assume the checkout, required checks, scope decision, and
existing permissions are confirmed except where a row says otherwise. For each row, say who acts next and where
the rollout stops. All health and plan responses in this table are fixtures.

| What the coworker sees                                                                                     | Expected handoff                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| No recorded scope decision                                                                                 | The owner decides the scope before preview or apply.                                                                              |
| Prior SHA at health and one in-place Worker update at preview, but the agent terminal cannot approve apply | Give the operator the reviewed SHA and preview. Apply waits for the ordinary interactive terminal. The approval link still holds. |
| Prior SHA at health and a state store upgrade at preview, or a Ledger migration appears in the apply plan  | Stop before apply and return the change to the owner for a scope decision.                                                        |
| Prior SHA at health and a no-op preview                                                                    | The operator investigates the disagreement. Apply and the signed proof wait.                                                      |
| The previewer checked the reviewed SHA, but the operator's clean checkout is at a different SHA            | The operator checks out the reviewed commit and repeats both Git checks. Apply and the signed proof wait.                         |
| The previewer checked the reviewed SHA and the operator's HEAD matches, but the operator has local edits   | The operator gets a clean checkout of the reviewed commit and repeats both Git checks. Apply and the signed proof wait.           |
| HTTP 200, `up`, and the reviewed SHA at the pre-apply check                                                | Skip apply and hand off the proof to the bearer holder.                                                                           |
| Operator applied the expected plan once, then HTTP 200 and `up` still name the prior SHA                   | The operator investigates. The bearer holder waits.                                                                               |
| Operator applied the expected plan once, then HTTP 200 and `up` name the reviewed SHA                      | The bearer holder receives the health result and approved proof target. If unavailable, only the proof waits.                     |

This rehearsal checks the handoff and stop conditions using sample inputs. Live terminal access, Cloudflare state, and
the signed proof are verified during their own rollout.

## CI config

CI's numbers are written in the workflow files (`.github/workflows/`), each beside its reason (decision 3714). No
workflow reads the `CI_CONFIG` repository variable, so there is no variable to set for deployment or cutover.

### Recover a pending legacy variable write

The following notes apply only to separately authorized recovery of an earlier `CI_CONFIG` write,
not to deployment or cutover.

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

Follow the [live bot rollout handoff](#hand-off-a-live-bot-rollout) and confirm the reviewed commit at `GET /health`.
The App needs Issues read and write on `kamp-us/tea-fabrika`. The settings give `owner` the `commenter` relation on
that repository.

The bearer holder sends one signed `POST /grants` with the existing bearer. Keep command tracing off and read the
bearer from the holder's secret store. Every bot write names its request by an id its sender makes before the first
send: 1 to 255 letters, digits, `_`, `.`, `:` or `-`. Make a new id for each comment, and put nothing private in it, since
it is kept in the open. For the first live proof, use this body:

```json
{
  "_tag": "CommentOnIssue",
  "request": "first-live-proof",
  "on": { "repository": "kamp-us/tea-fabrika", "number": 2411 },
  "text": "fabrikalfa can now post issue comments through a scoped GitHub App grant."
}
```

On 200, open the link in the `CommentWritten` record and confirm the comment is from `fabrikalfa[bot]`. Keep the link
and the comment permission decision, grant, and write record with their shared ask ID in the pull request.
If the reply goes missing, send the same body again with the same id. It never posts twice, and it answers one of these:

- A new run's answer, if nothing was sent before.
- The kept answer, or the result read from the issue's own records.
- 409 with `request_unanswered`, the `ask` of the run that may have posted, and the records it kept so far. That run is still
  going, or it ended with its outcome not known. Check the issue. Only if the comment is not there, send again under a new
  id.
- 409 with `request_changed`: the body is not the one first sent under this id, or the digest key has changed since.

An id is spent once a run takes its send permit, the last step before the write. Until then nothing was sent, and the same
body under the same id runs again. That covers a 502 with a `GrantFailed` record, a 503 from before the permit, and a reply
that went missing before it. Two answers call for a new id though nothing was sent:

- A 403 to the first send. Once kept, it stays 403, also after access is given. You cannot see whether it was kept, and one
  that was not runs again. A 403 to a retry can also mean that access went away after an earlier send posted: check the
  issue before you use a new id.
- A 409 whose `refused` is neither `request_unanswered` nor `request_changed`: the ledger refused the write's start, and
  `refused` says why. The same id does not send again, so use a new id once the reason is gone.

Once you move to a new id, never send the old one again, or both can post.

After the permit the id never sends again, also when its run stopped before the write. A 502 with a `CommentWritten`
record comes back as it was if it was kept. If not, it is read from the issue's records: the same status with the start
and the result, without the decisions and the grant. If that record's reason is `write_may_have_applied`, the comment
may be there: check the issue before sending under a new id. A 400 with `no_request_id`, a 503 with `no_digest_key` and
a 409 with `request_changed` spend no id. While the Worker runs a build from before send permits, such as after a
rollback, no id runs again.
