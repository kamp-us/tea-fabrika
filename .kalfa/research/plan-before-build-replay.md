---
summary: A local SQLite replay trial of which plan can reach the first builder and later reviewer, including restart, ticket changes and lost replies.
---

# Which plan can reach the first build?

In [the first-run script](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895504437), look for a saved plan, verify its inputs and origin, then plan only if needed. Give the same verified plan to the builder and reviewer. The trial checks those conditions against ticket history in the actual Ledger. It does not settle what makes a plan substantively good.

## Setup

Ticket 7 adds a Help link in a settings page. Its first criterion requires a keyboard-accessible link. The second requires the destination to work. Before the first planning turn, a person authorized to answer chooses `/support`. Ticket revision 2 records the answer. The starter reserves landing work. Scribe plans, Forge builds and Scout reviews. Ada owns all three. The $10 example run budgets $0.40 for planning, $1.20 for the first build, $0.30 for review and $0.60 per fix. All costs are simulated. There are no model calls.

The existing [Tracker answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) provides a brief with criterion ids, versions and openings, requires authenticated answers, and distinguishes missing from inaccessible tickets. The [reservation answer](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) binds a paid turn to an exact attempt and checks the holder, grants and budget at admission. The [builder answer](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644) distinguishes equal notes sent on separate rounds, and the [session answer](https://github.com/kamp-us/tea-fabrika/issues/3771#issuecomment-7881221509) requires fresh checks on later runs and their exact published head.

The current [lead skill](../../.agents/skills/lead/SKILL.md) uses a fresh planner and a ticket comment. The [builder skill](../../.agents/skills/laws-and-build/SKILL.md) needs its links. The trial treats the plan's text as shared project evidence, separate from the planner's private conversation. It records both the original ticket revision and the fields used in planning. The comparison intentionally treats title and body changes as relevant even when they might be editorial. Criterion opening and version must match even when wording changes back. The selected starting commit and accepted answers must match as well. A builder's verified later patch-set head is a separate input from the plan's starting commit.

## Rerun

With the repo's dependencies installed and Node 26, run from its root. This uses the package's real SQLite implementation and its public Ledger operations. Each restart closes the first database and opens it again. Ticket snapshots, plan results, grants, reservation decisions, turn claims and simulated charges are small test entries. These entries are illustrative fixtures.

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
import * as SqliteLedger from '@kalfa/ledger/sqlite'
import { Effect, Result, Option } from 'effect'

const dir = mkdtempSync(join(tmpdir(), 'plan-replay-'))
let path = join(dir, 'ledger.db')
const id = EntryId.make
const rev = Revision.make
const entry = (tx, stream, key) => {
  const value = tx.get(stream, id(key))
  return Option.isSome(value) ? value.value.body : undefined
}
const append = (tx, stream, key, type, body) => {
  const result = tx.append(stream, id(key), { type, body })
  return Result.getOrThrow(result)
}
const last = (tx, stream) =>
  tx.head(stream).revision === 0 ? undefined :
    tx.read(stream, rev(tx.head(stream).revision - 1)).entries[0].body
const run = async (fn) => {
  const db = new DatabaseSync(path)
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const ledger = yield* Ledger
      return yield* ledger.transaction(fn)
    }).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)))))
  } finally { db.close() }
}
const initial = {
  project: 'p', ticket: 7, title: 'Add Help link',
  body: 'Add the link in Settings',
  criteria: [
    { id: 'c1', version: 1, opening: 'o1', text: 'Keyboard accessible' },
    { id: 'c2', version: 1, opening: 'o2', text: 'Working destination' },
  ],
  answers: [{ question: 'q1', value: '/support' }],
  base: 'abc123',
}
const inputs = ({ project, ticket, title, body, criteria, answers, base }) => ({
  project, ticket, title, body, criteria, answers, base,
})
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const textKey = (b) => [b.ticket, b.title, b.body, b.criteria.map(c => c.text)]
const planText = 'Add a focusable Help link to /support, then test Tab and Enter.'
const money = { plan: 40, build: 120, review: 30, fix: 60 }
const start = (tx, kind, key, attempt, supplied) => {
  const ticket = last(tx, 'ticket')
  const rights = last(tx, 'rights')
  const slot = last(tx, 'reservation')
  const request = { kind, key, attempt, holder: 'run1', payer: 'owner1', supplied: supplied ?? null,
    ...(kind === 'fix' ? { notes: 'Keep Help label' } : {}),
  }
  const prior = entry(tx, 'turns', key)
  if (prior) {
    assert.deepEqual(prior.request, request)
    return { ...prior, replay: true }
  }
  const cost = money[kind]
  const used = tx.head('usage').revision
  let spent = 0
  for (let i = 0; i < used; i++) spent += tx.read('usage', rev(i)).entries[0].body.cost
  const plan = supplied && entry(tx, 'plans', supplied.planId)
  const planning = plan && entry(tx, 'turns', plan.turn ?? 'none')
  const imported = plan && entry(tx, 'imports', plan.planId)
  const verified = plan && equal(plan, supplied) &&
    ((planning?.decision === 'admitted' && planning.request.kind === 'plan' &&
      equal(planning.inputs, plan.inputs)) || equal(imported, plan)) &&
    equal(plan.inputs, inputs(ticket))
  const decision = rights?.allowed && slot?.holder === request.holder && slot.version === 1 &&
    spent + cost <= 1000 && (kind === 'plan' || verified) ? 'admitted' : 'refused'
  const saved = { request, decision, cost, inputs: inputs(ticket), ticketRevision: tx.head('ticket').revision }
  append(tx, 'turns', key, 'Decision', saved)
  if (decision === 'admitted') append(tx, 'usage', key, 'PossibleCost', { cost })
  return saved
}
const claim = (tx, admitted) => {
  const { key, attempt } = admitted.request
  if (admitted.replay || admitted.decision !== 'admitted' ||
      entry(tx, 'retired', attempt) || entry(tx, 'claimed', key)) return false
  append(tx, 'claimed', key, 'Claimed', { attempt })
  return true
}
let plan
try {
  await run(tx => {
    append(tx, 'ticket', 'file', 'Filed', { ...initial, answers: [] })
    append(tx, 'ticket', 'answer', 'Answered', initial)
    append(tx, 'rights', 'grant', 'Grant', { allowed: true })
    append(tx, 'reservation', 'take', 'Taken', { holder: 'run1', version: 1 })
    const result = start(tx, 'plan', 'p1', 'a1')
    assert.equal(result.ticketRevision, 2)
    assert.equal(claim(tx, result), true)
    plan = { planId: 'plan1', turn: 'p1', revision: 2, inputs: inputs(initial), text: planText }
    append(tx, 'plans', 'plan1', 'Result', plan)
    // The caller's planning reply goes missing after the result is saved.
    append(tx, 'ticket', 'comment', 'Commented', { ...initial, comment: 'Thanks!' })
  })
  plan = undefined
  await run(tx => {
    const recovered = start(tx, 'plan', 'p1', 'a1')
    assert.equal(recovered.replay, true)
    assert.equal(claim(tx, recovered), false)
    plan = entry(tx, 'plans', 'plan1')
    assert.equal(tx.head('usage').revision, 1)
    assert.equal(tx.head('ticket').revision === plan.revision, false)
    assert.deepEqual(inputs(last(tx, 'ticket')), plan.inputs)
    const mixed = { ...plan, inputs: { ...plan.inputs, answers: [{ question: 'q1', value: '/help' }] } }
    assert.equal(start(tx, 'build', 'mixed', 'm1', mixed).decision, 'refused')
    const forged = { ...plan, text: 'Skip keyboard testing.' }
    assert.equal(start(tx, 'build', 'forged', 'f1', forged).decision, 'refused')
    const built = start(tx, 'build', 'b1', 'b-attempt', plan)
    assert.equal(built.decision, 'admitted')
    assert.equal(claim(tx, built), true)
    // Builder pushes a verified new head. Comment-only change follows.
    append(tx, 'push', 'patch1', 'Published', { turn: 'b1', head: 'def456' })
    append(tx, 'ticket', 'comment-2', 'Commented', { ...initial, comment: 'Ready for review' })
    const reviewed = start(tx, 'review', 'r1', 'r-attempt', plan)
    assert.equal(reviewed.decision, 'admitted')
    assert.deepEqual(reviewed.request.supplied, built.request.supplied)
    assert.equal(claim(tx, reviewed), true)
    assert.equal(last(tx, 'push').head, 'def456')
    console.log('comment replay: one planner, builder and reviewer share exact plan; 190 cents')
    // Two deliberate fixes with identical notes have distinct turn identities.
    for (const key of ['fix1', 'fix2']) {
      const fixed = start(tx, 'fix', key, key + '-attempt', plan)
      assert.equal(claim(tx, fixed), true)
    }
    // Lose the project admission reply before a prompt has been claimed.
    const pending = start(tx, 'fix', 'lost', 'lost-attempt', plan)
    assert.equal(pending.decision, 'admitted')
  })
  await run(tx => {
    append(tx, 'retired', 'lost-attempt', 'Retired', {})
    append(tx, 'rights', 'revoke', 'Grant', { allowed: false })
    const prior = start(tx, 'fix', 'lost', 'lost-attempt', plan)
    assert.equal(prior.decision, 'admitted')
    assert.equal(claim(tx, prior), false)
    assert.equal(start(tx, 'fix', 'after-revoke', 'new1', plan).decision, 'refused')
    // Admission won before revocation, but its old receipt cannot start work.
    assert.equal(tx.head('claimed').revision, 5)
    assert.equal(tx.head('usage').revision, 6)
    console.log('lost build/fix admission: 370 cents possible total, five prompt claims')
    append(tx, 'rights', 'renew', 'Grant', { allowed: true })
    // The same trial with the meaningful change in place of revision 3.
    const changed = { ...initial, criteria: [
      initial.criteria[0],
      { ...initial.criteria[1], version: 2, opening: 'o3', text: 'Open in new tab' },
    ] }
    const reverted = { ...initial, criteria: [
      initial.criteria[0], { ...initial.criteria[1], version: 3, opening: 'o4' },
    ] }
    const variants = {
      reword: changed, revert: reverted,
      reopen: { ...initial, criteria: [initial.criteria[0], { ...initial.criteria[1], opening: 'o5' }] },
      removed: { ...initial, criteria: [initial.criteria[0]] },
      base: { ...initial, base: 'new-base' },
      answer: { ...initial, answers: [{ question: 'q1', value: '/help' }] },
      body: { ...initial, body: 'Add the link only on mobile' },
      title: { ...initial, title: 'Move Help link' },
    }
    for (const [name, snapshot] of Object.entries(variants)) {
      append(tx, 'ticket', 'change-' + name, 'Changed', snapshot)
      assert.equal(start(tx, 'build', 'stale-' + name, name + '-attempt', plan).decision, 'refused')
      assert.equal(start(tx, 'review', 'late-review-' + name, 'review-attempt-' + name, plan).decision, 'refused')
      console.log(name, 'text-only matches:', equal(textKey(snapshot), textKey(initial)))
    }
    assert.equal(tx.head('usage').revision, 6)
    append(tx, 'ticket', 'same', 'Changed', initial)
    append(tx, 'reservation', 'replace', 'Taken', { holder: 'run2', version: 2 })
    assert.equal(start(tx, 'fix', 'after-replace', 'new2', plan).decision, 'refused')
  })
  // Independent history: meaningful change at exactly v3, before first build.
  path = join(dir, 'changed.db')
  await run(tx => {
    append(tx, 'ticket', 'file', 'Filed', { ...initial, answers: [] })
    append(tx, 'ticket', 'answer', 'Answered', initial)
    append(tx, 'rights', 'grant', 'Grant', { allowed: true })
    append(tx, 'reservation', 'take', 'Taken', { holder: 'run1', version: 1 })
    assert.equal(claim(tx, start(tx, 'plan', 'p1', 'a1')), true)
    append(tx, 'plans', 'plan1', 'Result', plan)
    const edited = { ...initial, criteria: [
      initial.criteria[0], { ...initial.criteria[1], version: 2, opening: 'o3' },
    ] }
    append(tx, 'ticket', 'reopened', 'Changed', edited)
  })
  await run(tx => {
    const oldPlan = entry(tx, 'plans', 'plan1')
    assert.equal(start(tx, 'plan', 'p1', 'a1').replay, true)
    assert.equal(tx.head('ticket').revision, 3)
    assert.equal(equal(textKey(last(tx, 'ticket')), textKey(initial)), true)
    assert.equal(start(tx, 'build', 'b1', 'b-attempt', oldPlan).decision, 'refused')
    assert.equal(tx.head('usage').revision, 1)
    console.log('meaningful v3: prior plan recovered, no first build, 40 cents')
  })
  // A second project's trusted supplied plan skips the planning turn.
  path = join(dir, 'supplied.db')
  await run(tx => {
    const brief = { ...initial, project: 'other' }
    append(tx, 'ticket', 'file', 'Filed', brief)
    const supplied = { planId: 'supplied1', revision: 1, inputs: inputs(brief), text: planText }
    append(tx, 'plans', supplied.planId, 'Result', supplied)
    // The plan's provider is trusted in this simulation, by a distinct saved receipt.
    assert.equal(start(tx, 'build', 'no-grant', 'x', supplied).decision, 'refused')
    append(tx, 'rights', 'grant', 'Grant', { allowed: true })
    assert.equal(start(tx, 'build', 'no-slot', 'y', supplied).decision, 'refused')
    append(tx, 'reservation', 'take', 'Taken', { holder: 'run1', version: 1 })
    assert.equal(start(tx, 'build', 'no-import', 'z', supplied).decision, 'refused')
    append(tx, 'imports', supplied.planId, 'Accepted', supplied)
    assert.equal(start(tx, 'build', 'b1', 'b-attempt', supplied).decision, 'admitted')
    // Lose the build's admission reply before its claim.
  })
  await run(tx => {
    assert.equal(last(tx, 'rights').allowed, true)
    assert.equal(last(tx, 'reservation').holder, 'run1')
  })
  await run(tx => {
    // The preview saw yes; revocation wins before new admission.
    append(tx, 'rights', 'revoke', 'Grant', { allowed: false })
    assert.equal(start(tx, 'build', 'race', 'race-attempt',
      entry(tx, 'plans', 'supplied1')).decision, 'refused')
    append(tx, 'retired', 'b-attempt', 'Retired', {})
    const supplied = entry(tx, 'plans', 'supplied1')
    const prior = start(tx, 'build', 'b1', 'b-attempt', supplied)
    assert.equal(prior.decision, 'admitted')
    assert.equal(claim(tx, prior), false)
    assert.equal(start(tx, 'build', 'new', 'new-attempt', supplied).decision, 'refused')
    assert.equal(tx.head('usage').revision, 1)
    assert.equal(tx.head('claimed').revision, 0)
    console.log('supplied: zero planner, lost first build admission, 120 possible cents, zero claims')
  })
} finally { rmSync(dir, { recursive: true, force: true }) }
JS
)
```

## Result

All assertions passed. The table compares the three ways of deciding which changes matter.

| Trial                           | Whole-ticket revision | Ticket and text      | Saved relevant inputs |
| ------------------------------- | --------------------- | -------------------- | --------------------- |
| Comment only at revision 3      | Rejects a usable plan | Accepts              | Accepts               |
| Criterion has new wording       | Rejects               | Rejects              | Rejects               |
| Reword then revert, or reopen   | Rejects               | Accepts a stale plan | Rejects               |
| Criterion removed               | Rejects               | Rejects              | Rejects               |
| Different base or agreed answer | Rejects               | Accepts a stale plan | Rejects               |
| Changed title or body           | Rejects               | Rejects              | Rejects               |

The whole-revision column assumes all these changes have been recorded in the ticket stream, as they are in the trial. If a selected base changes outside that stream, a revision check alone is weaker still.

The last column also requires the exact saved plan and originating accepted planning turn or supplied plan receipt. A matching filename, shaped result or copied input list alone cannot establish that. The branch with a comment at revision 3 recovers its planning turn without another charge, then shares the one saved plan with both builder and reviewer. It spends $1.90 in the simulation. The branch with a new opening at revision 3 recovers the same turn, spends $0.40 and withholds the first build. The flow can plan again against the new brief if current admission permits it. A supplied plan whose receipt is checked can skip the $0.40 planning turn.

The trial saves separate fixes even with equal notes. A third fix's lost admission leaves $3.70 in possible charges with only five prompt claims. A lost first-build admission in the supplied-plan branch leaves $1.20 in possible charges, without a prompt claim. The prior receipt remains admitted as internal recovery evidence after revocation, while a new request based on a stale preview is refused. A missing grant, missing reservation and a replaced holder also refuse new work.

The underlying mechanics are already present. [Ledger transactions](../../kalfa/ledger/docs/how-to/run-a-transaction.md) read and append together. The [append order](../../kalfa/ledger/docs/reference/append-order.md) checks an exact saved id before the current revision and admissions. Thus a retry looks up the old decision and does not repeat its effects. The new paid work decision must read current relevant inputs inside the same check that records admission. A detached comparison followed by a write would let the ticket or reservation change between the two.

The trial models selection and planning before the paid builder turn. A flow that already has a usable plan can supply it with matching evidence. A flow that needs to plan can ask a person through the existing question path and invoke a planner. Forge reads the exact shared plan plus the accepted brief and verifies its current work. Scout reads that same reference, the exact head that passed CI and the relevant review brief. Ordinary ticket comments stay discussion. The [owner question trial](./plan-before-build-question.md) tests what happens when requirements change during a planning turn. The planner result and plan reference alone give no authority to spend. Confidence is high in the tested replay and comparison cases, and conditional on implementing the real input and origin checks.

## What it cannot tell us

The trial models a single ledger on the project computer. In production the Mac holds the exact attempt and prompt claim privately, with no transaction across computers. The test uses illustrative costs and grant/holder inputs. It does not measure token spend, test real authentication or isolation, run a planner, prove a plan is correct, provide a live Git push, or test the actual script interpreter. Its purpose is to check identity, saved receipt replay and the possible ticket comparison rules using the existing Ledger operations. No package changes are proposed.
