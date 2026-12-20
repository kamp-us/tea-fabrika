---
summary: A SQLite replay trial of a paid planner asking the owner a question, saving ordered plan comments and completing the plan after an answer.
---

# A planning turn leaves a question

For [the first build](https://github.com/kamp-us/tea-fabrika/issues/3787), suppose Scribe discovers a question only the owner can settle. Ticket 7 asks for a keyboard-accessible, working Help link. Scribe drafts a plan and asks the person authorized for this particular question to choose the destination. The $0.40 planning turn ends. The landing reservation remains held while waiting. A second trial changes the requirements while that initial turn is still working. The [changed requirements ruling](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895722098) offers **Use updated ticket** or **Stop** before paying for a new plan. Ordinary discussion leaves the old planning attempt alone.

The [plan comment ruling](https://github.com/kamp-us/tea-fabrika/issues/3461#issuecomment-7694190888) keeps the original comment, appends corrections as subsequent comments, and gives builder and reviewer the ordered links. The reviewer checks that the comment timestamps agree. The [Tracker ruling](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) already checks authenticated replies to a named flow question, including the current account link, sender, permissions, project ticket, opening and deadline. Its first valid answer stands. The [paid turn ruling](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) separately checks spend and reservation. Choosing a destination requires no separate plan approval.

## Rerun

With dependencies installed and Node 26, run from the repo root. Each call opens and closes a real SQLite Ledger. Authentication, current permission, comment reads and model work are simulated. The example charges $0.40 for the first plan. Using instructions already prepared for the chosen answer costs nothing more. A follow-up model turn costs an illustrative $0.20.

```sh
(
cd kalfa/ledger
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { EntryId, Ledger, Revision } from '@kalfa/ledger'
import * as SQLite from '@kalfa/ledger/sqlite'
import { Effect, Option, Result } from 'effect'

const dir = mkdtempSync(join(tmpdir(), 'plan-question-'))
let path
const get = (tx, stream, key) => {
  const result = tx.get(stream, EntryId.make(key))
  return Option.isSome(result) ? result.value.body : undefined
}
const put = (tx, stream, key, body) =>
  Result.getOrThrow(tx.append(stream, EntryId.make(key), { type: 'Fact', body }))
const last = (tx, stream) => {
  const n = tx.head(stream).revision
  return n ? tx.read(stream, Revision.make(n - 1)).entries[0].body : undefined
}
const run = async (fn) => {
  const db = new DatabaseSync(path)
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const ledger = yield* Ledger
      return yield* ledger.transaction(fn)
    }).pipe(Effect.provide(SQLite.layer(SQLite.fromNodeSqlite(db)))))
  } finally { db.close() }
}
const brief = {
  project: 'p', ticket: 7, title: 'Add Help link', body: 'Add the link in Settings',
  criteria: [
    { id: 'c1', version: 1, opening: 'o1', text: 'Keyboard accessible' },
    { id: 'c2', version: 1, opening: 'o2', text: 'Working destination' },
  ],
  base: 'abc123',
}
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const question = {
  id: 'q1', run: 'run1', project: 'p', ticket: 7, input: 'destination',
  answerer: 'owner', offered: ['/support', 'external'], brief,
}
const message = {
  id: 'm1', question: 'q1', run: 'run1', project: 'p', ticket: 7,
  input: 'destination', sender: 'owner', value: '/support',
}
const answer = (tx, candidate) => {
  // Simulate the authenticated sender and current permission check.
  const permission = last(tx, 'permission')
  const prior = get(tx, 'answerDecisions', candidate.id)
  if (prior) { assert.deepEqual(prior.candidate, candidate); return prior.decision }
  const q = get(tx, 'questions', candidate.question ?? 'none')
  const valid = q && permission?.answer && candidate.sender === q.answerer &&
    ['project', 'ticket', 'run', 'input'].every(k => candidate[k] === q[k]) &&
    q.offered.includes(candidate.value) && equal(q.brief, last(tx, 'brief')) &&
    !get(tx, 'accepted', q.id)
  const decision = valid ? 'accepted' : 'refused'
  put(tx, 'answerDecisions', candidate.id, { candidate, decision })
  if (valid) put(tx, 'accepted', q.id, candidate)
  return decision
}
const comment = (id, plan, text, part = 1, total = 1) => ({
  id, project: 'p', ticket: 7, plan, text, part, total, created: 1, updated: 1,
})
const original = comment('c10', 'plan1', 'Make Help focusable. Destination awaits q1.')
const correction = [
  comment('c11', 'plan1', 'Correction part 1: use /support.', 1, 2),
  comment('c12', 'plan1', 'Correction part 2: check Tab, Enter and destination.', 2, 2),
]
const complete = (tx, needsModel) => {
  const accepted = get(tx, 'accepted', 'q1')
  if (!accepted || !equal(brief, last(tx, 'brief'))) return false
  const permission = last(tx, 'permission')
  const slot = last(tx, 'reservation')
  if (!permission?.planWrite || slot?.run !== 'run1') return false
  if (needsModel) {
    if (!permission.spend) return false
    put(tx, 'usage', 'p2', { cents: 20, run: 'run1' })
    put(tx, 'turns', 'p2', { run: 'run1', ended: true })
  }
  // The deterministic variant already prepared these exact instructions for
  // the chosen answer. The other variant simulates a new paid turn's output.
  const prepared = get(tx, 'prepared', 'q1')
  const parts = needsModel ? correction : prepared?.value === accepted.value ? prepared.parts : undefined
  if (!parts) return false
  for (const c of parts) put(tx, 'comments', c.id, c)
  put(tx, 'plans', 'plan1', {
    brief, accepted: accepted.id, turn: needsModel ? 'p2' : 'p1',
    refs: [original, ...parts],
  })
  return true
}
const scopeQuestion = (tx, id) => {
  const current = last(tx, 'brief')
  if (equal(get(tx, 'turns', 'p1').brief, current)) return false
  put(tx, 'questions', id, {
    ...question, id, input: 'updated-ticket', brief: current,
    offered: ['Use updated ticket', 'Stop'],
  })
  return true
}
const scopeReply = (id, value = 'Use updated ticket') => ({
  ...message, id: 'scope-reply-' + id, question: id, input: 'updated-ticket', value,
})
const admitReplan = (tx, scope, ask = 'ask-' + scope, turn = 'replan-' + scope, payer = 'owner') => {
  const request = { scope, ask, turn, run: 'run1', payer }
  const prior = get(tx, 'turns', turn)
  if (prior) return equal(prior.request, request) ? 'already admitted' : 'changed request'
  const q = get(tx, 'questions', scope)
  const accepted = get(tx, 'accepted', scope)
  if (!accepted || accepted.value !== 'Use updated ticket' ||
      !equal(q.brief, last(tx, 'brief'))) return 'scope answer required'
  if (get(tx, 'ended', 'p1')?.run !== 'run1') return 'old turn unknown'
  const permission = last(tx, 'permission')
  const reservation = last(tx, 'reservation')
  const funding = last(tx, 'funding')
  if (!permission?.spend || reservation?.run !== 'run1' ||
      funding?.payer !== payer || funding.remaining < 40) return 'spend refused'
  if (get(tx, 'usedScopes', scope)) return 'scope already used'
  put(tx, 'turns', turn, { ...request, brief: q.brief, request })
  put(tx, 'usedScopes', scope, { turn, ask })
  put(tx, 'usage', turn, { cents: 40, run: 'run1' })
  return 'admitted'
}
const verify = (tx, selected, supplied) => {
  const choices = last(tx, 'choices')
  if (!selected && choices?.length !== 1) return false
  const candidateId = selected ?? choices[0]
  const manifest = get(tx, 'plans', candidateId)
  const chosen = last(tx, 'chosen')
  if (!last(tx, 'permission')?.planRead || !manifest || !chosen || chosen.id !== candidateId ||
      !equal(manifest.brief, last(tx, 'brief')) || !equal(manifest.refs, supplied)) return false
  const accepted = get(tx, 'accepted', 'q1')
  const turn = manifest && get(tx, 'turns', manifest.turn)
  return accepted && accepted.id === manifest.accepted && turn?.ended &&
    supplied.every(ref => {
      // Simulate fetching the current comment and checking the exact saved
      // project, ticket, plan, part, content and unchanged timestamps.
      const current = last(tx, 'live/' + ref.id)
      return current && current.updated === current.created && equal(current, ref)
    })
}

try {
  for (const variant of ['bind', 'model', 'changed']) {
    path = join(dir, variant + '.db')
    await run(tx => {
      put(tx, 'brief', 'original', brief)
      put(tx, 'permission', 'initial', { answer: true, spend: true, planRead: true, planWrite: true })
      put(tx, 'reservation', 'take', { run: 'run1' })
      put(tx, 'usage', 'p1', { cents: 40, run: 'run1' })
      put(tx, 'turns', 'p1', { run: 'run1', ended: true })
      put(tx, 'comments', original.id, original)
      if (variant === 'bind') put(tx, 'prepared', 'q1', { value: '/support', parts: correction })
      put(tx, 'questions', 'q1', question)
      put(tx, 'discussion', 'comment', { text: '/support sounds good' })
      assert.equal(get(tx, 'accepted', 'q1'), undefined)
      const invalid = [
        { sender: 'guest' }, { ticket: 8 }, { project: 'other' },
        { question: 'q0' }, { run: 'old-run' }, { input: 'other' },
      ]
      for (const [i, change] of invalid.entries()) {
        assert.equal(answer(tx, { ...message, ...change, id: 'invalid' + i }), 'refused')
      }
      put(tx, 'permission', 'answer-revoked', { answer: false, spend: true, planRead: true, planWrite: true })
      assert.equal(answer(tx, { ...message, id: 'revoked-owner' }), 'refused')
      if (variant === 'changed') {
        put(tx, 'brief', 'changed', { ...brief, criteria: [
          brief.criteria[0], { ...brief.criteria[1], version: 2, opening: 'o3' },
        ] })
      }
      // Ordinary discussion leaves the brief unchanged.
      put(tx, 'permission', 'spend-revoked', { answer: true, spend: false, planRead: true, planWrite: true })
    })
    await run(tx => {
      // The valid reply arrives later, after restart. No model work starts here.
      const result = answer(tx, message)
      assert.equal(result, variant === 'changed' ? 'refused' : 'accepted')
      assert.equal(tx.head('usage').revision, 1)
      if (variant === 'changed') {
        assert.equal(complete(tx, false), false)
        console.log('changed opening: prior question refused, no buildable plan')
        return
      }
      assert.equal(answer(tx, { ...message, id: 'late', value: 'external' }), 'refused')
    })
    if (variant === 'changed') continue
    await run(tx => {
      assert.equal(answer(tx, message), 'accepted') // exact replay
      assert.equal(tx.head('accepted').revision, 1)
      if (variant === 'model') {
        assert.equal(complete(tx, true), false) // answer grants no new spending
        put(tx, 'permission', 'renewed', { answer: true, spend: true, planRead: true, planWrite: true })
      }
      assert.equal(complete(tx, variant === 'model'), true)
      assert.equal(tx.head('usage').revision, variant === 'model' ? 2 : 1)
      put(tx, 'choices', 'one', ['plan1'])
      put(tx, 'chosen', 'selection', { id: 'plan1', run: 'run1' })
      const refs = get(tx, 'plans', 'plan1').refs
      for (const ref of refs) put(tx, 'live/' + ref.id, 'original', ref)
      // Builder and reviewer read from the same selected ordered reference.
      assert.equal(verify(tx, 'plan1', refs), true)
      put(tx, 'forge', 'brief', refs)
      put(tx, 'scout', 'brief', refs)
      assert.deepEqual(last(tx, 'forge'), last(tx, 'scout'))
      assert.equal(verify(tx, 'plan1', refs.slice(0, 2)), false)
      assert.equal(verify(tx, 'plan1', [refs[0], refs[2], refs[1]]), false)
      assert.equal(verify(tx, 'plan1', [refs[0], refs[1], { ...refs[2], plan: 'other' }]), false)
      const other = { ...get(tx, 'plans', 'plan1'), refs: refs.map(r => ({
        ...r, id: r.id + '-other', plan: 'other',
      })) }
      put(tx, 'plans', 'other', other)
      for (const ref of other.refs) put(tx, 'live/' + ref.id, 'original', ref)
      put(tx, 'choices', 'two', ['plan1', 'other'])
      assert.equal(verify(tx, undefined, refs), false)
      assert.equal(verify(tx, 'other', other.refs), false)
      assert.equal(verify(tx, 'plan1', refs), true)
      // Missing or edited live source must fail even for the selected manifest.
      put(tx, 'live/' + refs[2].id, 'unavailable', { unavailable: true })
      assert.equal(verify(tx, 'plan1', refs), false)
      const edited = { ...refs[2], updated: 2, text: 'Remove keyboard check' }
      // An observed provider update is separate from the original saved record.
      put(tx, 'live/' + edited.id, 'edit', edited)
      assert.equal(verify(tx, 'plan1', refs), false)
      console.log(variant, 'accepted once, usage turns:', tx.head('usage').revision)
    })
  }
  // Independent histories: requirements change while the initial turn works.
  for (const missing of [false, true]) {
    path = join(dir, 'scope-' + missing + '.db')
    const expanded = { ...brief, body: 'Add Help link and live chat in Settings' }
    const later = { ...expanded, body: expanded.body + ', with chat hours' }
    await run(tx => {
      put(tx, 'brief', 'v2', brief)
      put(tx, 'turns', 'p1', { run: 'run1', payer: 'owner', brief })
      put(tx, 'usage', 'p1', { run: 'run1', cents: 40 })
      put(tx, 'reservation', 'take', { run: 'run1' })
      put(tx, 'permission', 'initial', { answer: true, spend: true })
      put(tx, 'funding', 'initial', { payer: 'owner', remaining: 960 })
      put(tx, 'discussion', 'comment', { text: 'Thanks for working on Help' })
      assert.equal(scopeQuestion(tx, 'scope2'), false)
      assert.equal(tx.head('questions').revision, 0)
      put(tx, 'brief', 'v3', expanded)
      assert.equal(scopeQuestion(tx, 'scope3'), true)
      assert.equal(scopeQuestion(tx, 'scope3'), true)
      assert.equal(tx.head('questions').revision, 1)
      assert.equal(admitReplan(tx, 'scope3'), 'scope answer required')
      if (!missing) {
        put(tx, 'ended', 'p1', { run: 'run1' })
        put(tx, 'oldResult', 'p1', { brief, refs: [original] })
      }
    })
    await run(tx => {
      assert.equal(answer(tx, scopeReply('scope3')), 'accepted')
      assert.equal(answer(tx, scopeReply('scope3')), 'accepted')
      assert.equal(tx.head('accepted').revision, 1)
      if (missing) {
        assert.equal(admitReplan(tx, 'scope3'), 'old turn unknown')
        put(tx, 'ended', 'p1', { run: 'run1' })
        put(tx, 'oldResult', 'p1', { brief, refs: [original] })
      }
      assert.equal(equal(last(tx, 'oldResult').brief, last(tx, 'brief')), false)
      put(tx, 'permission', 'revoked', { answer: true, spend: false })
      assert.equal(admitReplan(tx, 'scope3'), 'spend refused')
      put(tx, 'permission', 'granted', { answer: true, spend: true })
      put(tx, 'funding', 'missing', { remaining: 960 })
      assert.equal(admitReplan(tx, 'scope3'), 'spend refused')
      put(tx, 'funding', 'low', { payer: 'owner', remaining: 10 })
      assert.equal(admitReplan(tx, 'scope3'), 'spend refused')
      put(tx, 'funding', 'enough', { payer: 'owner', remaining: 960 })
      put(tx, 'brief', 'v4', later)
      assert.equal(admitReplan(tx, 'scope3'), 'scope answer required')
      assert.equal(scopeQuestion(tx, 'scope4'), true)
      if (missing) {
        assert.equal(answer(tx, scopeReply('scope4', 'Stop')), 'accepted')
        assert.equal(admitReplan(tx, 'scope4'), 'scope answer required')
        assert.equal(tx.head('usage').revision, 1)
        console.log('unknown old turn recovered, new change, Stop: one original charge')
      } else {
        assert.equal(answer(tx, scopeReply('scope4')), 'accepted')
        assert.equal(admitReplan(tx, 'scope4'), 'admitted')
        assert.equal(get(tx, 'turns', 'replan-scope4').scope, 'scope4')
        assert.equal(admitReplan(tx, 'scope4'), 'already admitted')
        assert.equal(admitReplan(tx, 'scope4', 'other-ask'), 'changed request')
        assert.equal(admitReplan(tx, 'scope4', 'new-ask', 'fresh-turn'), 'scope already used')
        assert.equal(tx.head('usage').revision, 2)
        put(tx, 'reservation', 'new-holder', { run: 'run2' })
        // The recorded answer survives the lost holder. It grants no new prompt.
        assert.equal(admitReplan(tx, 'scope4'), 'already admitted')
        assert.equal(admitReplan(tx, 'scope4', 'other-ask'), 'changed request')
        assert.equal(admitReplan(tx, 'scope4', 'new-ask', 'fresh-turn'), 'spend refused')
        assert.equal(tx.head('usage').revision, 2)
        console.log('known old turn, new change, new scope answer: one fresh replan')
      }
    })
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
JS
)
```

## Result and limits

- Discussion and unauthorized or misrouted replies changed no answer. The model accepted the matching reply once after restart. A later distinct answer was refused and exact replay added no answer or charge. The changed opening refused the old question.
- Discussion during the initial paid turn kept its brief. An expanded brief required one choice tied to that version. Replaying that choice added no spend, and a further edit required a fresh choice. A missing original turn blocked paid replanning until its independent end arrived. Its late plan still referred to the old brief. Choosing Stop spent nothing more. The fresh paid replan needed a current payer, permission, budget and reservation as well as acceptance of the exact new scope. An exact admitted request still recovered its past receipt after holder loss. A changed request with the same turn was refused, and a fresh turn could neither reuse the spent choice nor spend after losing the holder.
- Binding a prepared choice added no paid turn. A follow-up model turn waited for renewed spend permission even with the answer saved, then incurred a separate $0.20. Neither path authorized Forge or Scout to spend.
- Both agents received the original and the two ordered correction links. Missing, reordered or mixed references were refused. An arbitrary competing plan was also refused, while an already selected valid plan still fit. An edited source failed the timestamp and saved-content check.

The existing plan-comment and question rules motivate these fixtures. The experiment omits provider delivery, signatures, session verification, question deadlines and the approved overlap path. Stop is tested as a refusal to admit further planning. The usual stop control and reservation release remain with the flow. It tests one candidate for validating ordered saved plan references against the live source and current brief. The actual flow still has to select its plan and verify who supplied it. Only a complete set of instructions for the chosen answer lets code finish the plan without another model turn. A more open-ended answer may need another separately admitted turn. Neither the ordered-link check nor this experiment assesses whether the plan is good enough to build.
