---
summary: A SQLite replay trial of starting land again for ticket 7 after planning, a push, review, queueing or merge.
---

# Starting land again for ticket 7

[The ruling](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895504437) leaves the starting step to the flow. A second `land` reads current evidence and does what remains. The existing job's recovery and a new job's selection are different operations.

Ticket 7 asks for a keyboard-accessible Help link and a screenshot. The trial follows the code change for that link. The first criterion has opening o1. The plan starts at commit a1. A verified write opens change 41 with patch b1. Another verified write advances it to b2. The plan on the ticket comes from a prior [standalone planning job](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895457262).

The evidence needed comes from the [reservation rules](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672), [session rules](https://github.com/kamp-us/tea-fabrika/issues/3771#issuecomment-7881221509), [push checks](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644), [CI](https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435), [Delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681) and [Tracker](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813). The trial makes no model, GitHub or CI calls.

## Rerun

From the repo root with dependencies installed and Node 26. The script runs a real SQLite Ledger, closing and reopening its database on each call. The small entries represent simulated reports from those services. These entries are illustrative fixtures.

```sh
(
cd kalfa/ledger
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EntryId, Ledger, Revision } from '@kalfa/ledger'
import * as SQLite from '@kalfa/ledger/sqlite'
import { Effect, Option, Result } from 'effect'

const dir = mkdtempSync(join(tmpdir(), 'land-ticket-'))
let path = join(dir, 'ledger.db')
const read = (tx, stream, key) => {
  const found = tx.get(stream, EntryId.make(key))
  return Option.isSome(found) ? found.value.body : undefined
}
const last = (tx, stream) => {
  const head = tx.head(stream).revision
  return head ? tx.read(stream, Revision.make(head - 1)).entries[0].body : undefined
}
const put = (tx, stream, key, body) =>
  Result.getOrThrow(tx.append(stream, EntryId.make(key), { type: 'Fact', body }))
const run = async (fn) => {
  const db = new DatabaseSync(path)
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const ledger = yield* Ledger
      return yield* ledger.transaction(fn)
    }).pipe(Effect.provide(SQLite.layer(SQLite.fromNodeSqlite(db)))))
  } finally { db.close() }
}
const same = (left, right) => left === right
const work = { project: 'p', ticket: 7, criterion: 'c1', opening: 'o1' }
const inputs = { requirements: 'requirements1', brief: 'brief1' }
const fits = (value, ticket) => value && ticket &&
  ['project', 'ticket', 'criterion', 'opening'].every(k => same(value[k], ticket[k]))
const samePatch = (value, head) => value && head &&
  fits(value, head) && value.change === head.change && value.patch === head.patch

const select = tx => {
  const ticket = last(tx, 'ticket')
  const plan = last(tx, 'plan')
  const host = last(tx, 'host')
  const write = host && read(tx, 'writes', host.patch)
  const turn = write && read(tx, 'turns', write.turn)
  const possible = last(tx, 'pending')
  const linked = samePatch(write, host) && fits(turn, host) &&
    turn.change === host.change && turn.request === write.request && write.writer === 'writer41'
  if (possible) {
    const recovered = linked && fits(possible, host) && possible.turn === write.turn &&
      possible.request === write.request && possible.change === host.change
    const ended = read(tx, 'ended', possible.turn)
    if (!ended || ended.run !== possible.run || ended.request !== possible.request ||
        !fits(ended, possible) || ended.status !== 'ended') {
      return recovered ? 'wait for end of confirmed writer turn' : 'wait for earlier turn'
    }
  }
  if (host && !linked) return 'wait for branch evidence'
  if (host && (host.project !== ticket.project || host.ticket !== ticket.ticket ||
      host.criterion !== ticket.criterion)) return 'wait for wrong work'
  if (host?.state === 'merged') {
    if (fits(host, ticket)) {
      const evidence = read(tx, 'evidence', 'land-' + host.patch + '-' + host.opening)
      return samePatch(evidence, host) ? 'landing done, screenshot remains' : 'record landing evidence'
    }
    // This is a new opening. The old change is finished.
    return 'plan for new opening'
  }
  if (host?.state === 'closed') return 'closed, decide new work'
  if (host && !fits(host, ticket)) return 'wait for changed requirements'
  if (host?.state === 'queued') return 'watch queue'
  if (!fits(plan, ticket) || plan.requirements !== ticket.requirements ||
      plan.brief !== ticket.brief || !plan.id) return 'plan'
  if (!host) return 'build'
  // Reuse only the exact current shared CI/review facts.
  const policy = last(tx, 'policy')
  const ci = last(tx, 'ci')
  if (!samePatch(ci, host) || ci.jobs !== policy.jobs) return 'check CI'
  if (ci.verdict === 'red') return 'consider CI fix'
  if (ci.verdict === 'canceled') return 'stop canceled CI'
  if (ci.verdict !== 'green') return 'wait for CI'
  const review = last(tx, 'review')
  if (!samePatch(review, host) || review.rule !== policy.reviewRule ||
      review.inputs !== policy.reviewInputs || review.plan !== plan.id ||
      review.requirements !== ticket.requirements || review.brief !== ticket.brief) return 'review'
  if (review.verdict === 'changes requested') return 'consider review fix'
  if (review.verdict === 'pending') return 'wait for review'
  if (review.verdict !== 'pass') return 'review'
  return 'deliver with current approvals'
}

const reviewed = (tx, patch, verdict) => {
  const policy = last(tx, 'policy')
  const ticket = last(tx, 'ticket')
  return {
    ...work, change: 41, patch, verdict, rule: policy.reviewRule,
    inputs: policy.reviewInputs, plan: last(tx, 'plan').id,
    requirements: ticket.requirements, brief: ticket.brief,
  }
}
const launch = (tx, request) => {
  const access = last(tx, 'access')
  if (!access?.land) return 'access missing'
  const old = read(tx, 'starts', request.id)
  if (old) { assert.deepEqual(old.request, request); return old.decision }
  const active = last(tx, 'active')
  const decision = active?.live
    ? active.alias === request.alias ? 'alias occupied' : 'reservation busy'
    : select(tx)
  put(tx, 'starts', request.id, { request, decision })
  if (active?.live) return decision
  // Fresh run: the old plan is shared. The new starter, cap, and grants
  // belong to this request. Private sessions and approval tokens are absent.
  put(tx, 'active', request.id, {
    alias: request.alias, live: true, run: request.id,
    payer: access.payer, grantVersion: access.version, budget: request.budget,
  })
  return decision
}
const end = tx => {
  const active = last(tx, 'active')
  put(tx, 'active', active.run + '-end', { ...active, live: false })
}
const request = (id, alias = 't7', budget = 1000) => ({ id, alias, budget })
const outcome = (label, actual, expected) => {
  assert.equal(actual, expected)
  console.log(label + ':', actual)
}
const publish = (tx, patch, turn, suffix) => {
  if (!read(tx, 'turns', turn)) put(tx, 'turns', turn, { ...work, change: 41, request: suffix })
  put(tx, 'writes', patch, { ...work, change: 41, patch, turn, writer: 'writer41', request: suffix })
  put(tx, 'host', patch, { ...work, change: 41, patch, state: 'open' })
}

try {
  await run(tx => {
    put(tx, 'ticket', 'initial', { ...work, ...inputs, screenshot: 'open' })
    put(tx, 'policy', 'initial', { jobs: 'lint,test', reviewRule: 'v1', reviewInputs: 'review1' })
    put(tx, 'access', 'plan-only', { plan: true, land: false, payer: 'owner', version: 1 })
    put(tx, 'plan', 'p1', { ...work, ...inputs, id: 'plan1', base: 'a1', receipt: 'verified-plan' })
    outcome('plan-only grants no land', launch(tx, request('plan-job')), 'access missing')
    put(tx, 'access', 'land-grant', { land: true, payer: 'owner', version: 2 })
    outcome('first land after plan', launch(tx, request('run1')), 'build')
    outcome('same send replay', launch(tx, request('run1')), 'build')
    outcome('same alias, different send', launch(tx, request('run2')), 'alias occupied')
    outcome('different alias, same work', launch(tx, request('run3', 'other')), 'reservation busy')
    // Paid handoff: save the identity and possible cost before the reply is lost.
    const pending = { ...work, turn: 'b-turn', run: 'run1', request: 'ask1', change: 41 }
    put(tx, 'turns', pending.turn, { ...work, change: 41, request: pending.request })
    put(tx, 'pending', 'attempt1', pending)
    put(tx, 'cost', 'b-turn', { run: 'run1', cents: 120 })
  })
  await run(tx => {
    // Same running job resumes using its saved identity. No new charge.
    outcome('resume run1 with lost turn reply', select(tx), 'wait for earlier turn')
    assert.equal(last(tx, 'active').run, 'run1')
    assert.equal(tx.head('cost').revision, 1)
    end(tx)
    // A replacement can reserve, but cannot ignore the outstanding charge.
    outcome('new run after unknown turn', launch(tx, request('recovery')), 'wait for earlier turn')
    assert.equal(last(tx, 'active').run, 'recovery')
    // Host has a branch, but no matching writer receipt.
    put(tx, 'host', 'other-write', { ...work, change: 41, patch: 'wrong', state: 'open' })
    outcome('unlinked host branch', select(tx), 'wait for earlier turn')
    // A matching named turn, writer and request on a wrong ticket still fail
    // against the independently saved original admission.
    const wrong = { ...work, ticket: 8, change: 41, patch: 'other' }
    put(tx, 'writes', 'other', { ...wrong, turn: 'b-turn', writer: 'writer41', request: 'ask1' })
    put(tx, 'host', 'other-ticket', { ...wrong, state: 'open' })
    outcome('well-shaped write for wrong work', select(tx), 'wait for earlier turn')
    // The old event merely records the old result. Its receiving run is absent.
    put(tx, 'old-events', 'late-pushed', { ...work, run: 'run1', turn: 'b-turn', patch: 'b1' })
    outcome('old event alone', select(tx), 'wait for earlier turn')
    // Independent current host reading and exact writer evidence establish the
    // branch effect, but cannot settle the paid turn.
    publish(tx, 'b1', 'b-turn', 'ask1')
    outcome('confirmed write, missing end', select(tx), 'wait for end of confirmed writer turn')
    put(tx, 'ci', 'b1', { ...work, change: 41, patch: 'b1', jobs: 'lint,test', verdict: 'green' })
    outcome('green b1 but no end evidence', select(tx), 'wait for end of confirmed writer turn')
    assert.equal(tx.head('cost').revision, 1)
  })
  await run(tx => {
    const pending = last(tx, 'pending')
    put(tx, 'ended', pending.turn, { ...pending, status: 'ended' })
    outcome('independent end evidence and green CI', select(tx), 'review')
    put(tx, 'review', 'b1', reviewed(tx, 'b1', 'pass'))
    outcome('review passed b1', select(tx), 'deliver with current approvals')
    end(tx)
  })
  await run(tx => {
    outcome('same head and current shared checks', launch(tx, request('same-head')), 'deliver with current approvals')
    end(tx)
    put(tx, 'plan', 'plan2', { ...last(tx, 'plan'), id: 'plan2' })
    outcome('same head, changed plan alone', launch(tx, request('new-plan')), 'review')
    put(tx, 'review', 'b1-plan2-pass', reviewed(tx, 'b1', 'pass'))
    outcome('review of current plan', select(tx), 'deliver with current approvals')
    put(tx, 'review', 'b1-dismissed', reviewed(tx, 'b1', 'dismissed'))
    outcome('same head, review dismissed', select(tx), 'review')
    put(tx, 'review', 'b1-pending', reviewed(tx, 'b1', 'pending'))
    outcome('review pending', select(tx), 'wait for review')
    put(tx, 'review', 'b1-no-verdict', reviewed(tx, 'b1', 'none'))
    outcome('no current review verdict', select(tx), 'review')
    put(tx, 'review', 'b1-other-requirements', { ...reviewed(tx, 'b1', 'pass'), requirements: 'old' })
    outcome('same head, outdated requirements', select(tx), 'review')
    put(tx, 'review', 'b1-other-brief', { ...reviewed(tx, 'b1', 'pass'), brief: 'old' })
    outcome('same head, outdated brief', select(tx), 'review')
    put(tx, 'review', 'b1-other-inputs', { ...reviewed(tx, 'b1', 'pass'), inputs: 'old' })
    outcome('same head, outdated review inputs', select(tx), 'review')
    put(tx, 'review', 'b1-pass-current', reviewed(tx, 'b1', 'pass'))
    end(tx)
    put(tx, 'policy', 'new-jobs', { jobs: 'lint,test,types', reviewRule: 'v1', reviewInputs: 'review2' })
    outcome('same head, changed required CI', launch(tx, request('new-jobs')), 'check CI')
    put(tx, 'ci', 'b1-pending', { ...work, change: 41, patch: 'b1', jobs: 'lint,test,types', verdict: 'pending' })
    outcome('same head, CI pending', select(tx), 'wait for CI')
    put(tx, 'ci', 'b1-canceled', { ...work, change: 41, patch: 'b1', jobs: 'lint,test,types', verdict: 'canceled' })
    outcome('same head, CI canceled', select(tx), 'stop canceled CI')
    put(tx, 'ci', 'b1-red', { ...work, change: 41, patch: 'b1', jobs: 'lint,test,types', verdict: 'red' })
    outcome('same head, red CI', select(tx), 'consider CI fix')
    put(tx, 'ci', 'b1-green', { ...work, change: 41, patch: 'b1', jobs: 'lint,test,types', verdict: 'green' })
    put(tx, 'policy', 'new-review', { jobs: 'lint,test,types', reviewRule: 'v2', reviewInputs: 'review2' })
    outcome('same head, stale review rule', select(tx), 'review')
    put(tx, 'review', 'b1-changes', reviewed(tx, 'b1', 'changes requested'))
    outcome('same head, changes requested', select(tx), 'consider review fix')
    end(tx)
  })
  await run(tx => {
    // A stale final step and a new paid run are independent.
    put(tx, 'cached', 'old-step', { step: 'deliver', run: 'run1' })
    publish(tx, 'b2', 'fix-turn', 'ask2')
    put(tx, 'access', 'new-grant', { land: true, payer: 'owner', version: 3 })
    outcome('fresh run after head changed', launch(tx, request('run4', 't7', 500)), 'check CI')
    assert.equal(last(tx, 'cached').step, 'deliver')
    const active = last(tx, 'active')
    assert.equal(active.run, 'run4')
    assert.equal(active.budget, 500)
    assert.equal(active.grantVersion, 3)
    assert.equal(active.session, undefined)
    assert.equal(active.approval, undefined)
    put(tx, 'ci', 'b2', { ...work, change: 41, patch: 'b2', jobs: 'lint,test,types', verdict: 'green' })
    outcome('old review after new green CI', select(tx), 'review')
    put(tx, 'review', 'b2', reviewed(tx, 'b2', 'pass'))
    outcome('new reviewed patch', select(tx), 'deliver with current approvals')
    put(tx, 'host', 'queued', { ...work, change: 41, patch: 'b2', state: 'queued' })
    // Queue observation wins over a missing plan; do not start another change.
    put(tx, 'plan', 'removed', { receipt: 'unavailable' })
    end(tx)
  })
  await run(tx => {
    outcome('new land while queued', launch(tx, request('run5')), 'watch queue')
    // The provider merges b2. The old flow never receives the merge reply.
    put(tx, 'host', 'merged', { ...work, change: 41, patch: 'b2', state: 'merged' })
    end(tx)
  })
  await run(tx => {
    outcome('missed merge receipt', launch(tx, request('run6')), 'record landing evidence')
    put(tx, 'evidence', 'land-b2-o1', { ...work, change: 41, patch: 'b2' })
    // Ticket remains open for the screenshot. A repeated exact evidence write
    // returns the saved placement. No new build or second merge.
    const placed = put(tx, 'evidence', 'land-b2-o1', { ...work, change: 41, patch: 'b2' })
    assert.equal(placed.revision, 1)
    assert.equal(last(tx, 'ticket').screenshot, 'open')
    end(tx)
    outcome('repeat after recording evidence', launch(tx, request('run6-repeat')), 'landing done, screenshot remains')
    end(tx)
    put(tx, 'ticket', 'reopened', { ...work, opening: 'o2', screenshot: 'open' })
    outcome('criterion reopened', launch(tx, request('run7')), 'plan for new opening')
    assert.equal(fits(last(tx, 'evidence'), last(tx, 'ticket')), false)
    end(tx)
    put(tx, 'access', 'revoked', { land: false, payer: 'owner', version: 4 })
    outcome('lost access', launch(tx, request('run8')), 'access missing')
    assert.equal(tx.head('cost').revision, 1)
  })
  path = join(dir, 'closed.db')
  await run(tx => {
    put(tx, 'ticket', 'initial', { ...work, ...inputs, screenshot: 'open' })
    put(tx, 'access', 'grant', { land: true, payer: 'owner', version: 1 })
    publish(tx, 'b1', 'old-turn', 'old-ask')
    put(tx, 'host', 'closed', { ...work, change: 41, patch: 'b1', state: 'closed' })
  })
  await run(tx => {
    outcome('closed change, no plan', launch(tx, request('closed')), 'closed, decide new work')
    assert.equal(tx.head('cost').revision, 0)
  })
} finally { rmSync(dir, { recursive: true, force: true }) }
JS
)
```

## Result

All 38 observations matched the expected results.

- Two competing starts hit the alias or reservation check. The earlier possible charge stayed on run1 after its lost reply. A verified writer receipt established the published effect, while an independent end report released the wait. Even known green CI could not start paid review while that turn was uncertain. A late result stayed on the old run.
- The old cached step said deliver when b2 needed new CI and review. An intact same-head check and review selected Delivery's current approval checks. Changed required jobs selected CI. A pending check waited. A canceled check stopped. Red CI or requested changes called for a fix decision. A change in plan alone, dismissal, or stale requirements, brief, rule or review inputs selected review. A pending review waited, and an absent verdict selected review.
- A missing plan in a queued change selected queue observation. A closed change stopped for a new work decision. A confirmed merge let the flow record evidence against o1 while the screenshot criterion remained open. Opening o2 needed fresh planning.
- A new run had its own grant, budget and identity. Revocation refused launch before a new run could choose work.

The [reuse ruling](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895767544) allows reusing a verified current passing verdict on the exact change, commit, requirements, plan and review inputs. The trial checks those conditions and current CI results. The [age limit for watched reviews](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) measures when the provider last answered successfully. The trial puts no age limit on the verdict itself. The trial omits any transfer of old flow approval or session. Delivery still checks today's approvals. An independent completion report can establish the old turn has ended even when usage is missing. The reservation ruling also permits an approved replacement. The trial checks the waiting path with one unresolved predecessor. Multiple unresolved turns, changed risks and the approval path remain implementation checks.

The checker needs current evidence tied to the exact project ticket, criterion opening, change, patch, write and turn. A last-step pointer, saved session, matching branch name or green check on a previous commit cannot select the next action. An exact old message receipt tells its sender about past admission. It confers no current authority. The existing [Ledger transaction](../../kalfa/ledger/docs/how-to/run-a-transaction.md) can read these facts and make the local reservation decision together. Each outside action still needs its own admission.

## What the code host can establish today

The [current check set](../../kalfa/codehost/src/Check.ts) keeps the latest check for each exact job name and can tally a supplied required list. The [review list](../../kalfa/codehost/src/Review.ts) keeps the last surviving answer per account. These are useful pieces of the current read. The flow still needs proof of the reviewed plan, the actual commit and the current rules. A [fresh read after a notification](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) can confirm the same result without a new event.

Ten existing tests passed on Node 26.13.0 using local values and the in-memory code host.

```sh
nice -n 15 pnpm exec vitest run kalfa/codehost/src/Check.test.ts kalfa/codehost/src/Review.test.ts kalfa/codehost/src/MemoryReviewCheck.test.ts
```

## What this cannot tell us

The pending charge, trusted provider report, current grant, plan verification, queue state, session isolation and ticket evidence are simulated. This checks only the first unknown paid turn's charge. The other turns and provider actions are fixtures. The [plan replay trial](./plan-before-build-replay.md) explores current plan inputs and paid admissions in more detail. The script checks repeat local decisions and lost replies against actual saved entries. It does not prove actual provider reconciliation, verify the content of a plan, exercise a real Mac crash or check a real Git commit. A real change for a reopened criterion may need further human clarification before spending. The trial checks an exact landing evidence id on replay. The implementation must also verify evidence source, opening and criterion validity through Tracker and find the relevant linked change if there is more than one.
