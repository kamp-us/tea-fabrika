---
summary: A SQLite Ledger trial comparing accepted ticket briefs against saved history and a fresh authorized read after restart.
---

# Comparing an accepted brief with supplied history

The [caller trial](./fabrika-ticket-brief-callers.md) found that the first landing scripts compile with the reader alone. This trial models the proposed comparison with facts from the [actual SQLite Ledger](../../kalfa/ledger/src/SqliteLedger.ts). The history and the ticket access rule are test fixtures, following the [Tracker answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) and [planning answer](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895898410).

Ada accepts ticket 7's brief at revision 2, with two criteria and one answered question. Revision 3 adds only a comment. Revision 4 reopens the second criterion with identical wording. Ada receives a copy through revision 3. For the second comparison, she also obtains a copy through revision 4 before losing her read grant.

| Operation                                                             | Result                                                     |
| --------------------------------------------------------------------- | ---------------------------------------------------------- |
| Compare accepted brief with saved history through revision 3          | Same planning facts at revision 3                          |
| Get the exact accepted brief after losing the response and restarting | The saved revision 2 brief, including its original opening |
| Read the current brief while authorized                               | Same at revision 3, changed at revision 4                  |
| After revocation, request a fresh read or the server's saved brief    | Refused                                                    |
| After revocation, compare the two facts already held                  | Same at revision 3, changed if revision 4 is also supplied |
| Replay mixed-ticket, missing-revision or insufficient history         | Refused as invalid                                         |

The pure calculation solves a different job from reading a ticket. With the accepted brief and an already derived revision 3 brief, comparison alone suffices. With raw supplied history, a reusable brief calculation avoids another read. Neither proves that the supplied history is current, authentic, or authorized for distribution. A caller with only these facts cannot admit the build.

## Rerun

Run from the repo root, with dependencies installed and Node 26.13.0. Each call to the database function opens and closes the real store.

```sh
(
cd kalfa/ledger
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { isDeepStrictEqual as equal } from 'node:util'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EntryId, Ledger, Revision } from '@kalfa/ledger'
import * as SqliteLedger from '@kalfa/ledger/sqlite'
import { Effect, Result, Option } from 'effect'

const dir = mkdtempSync(join(tmpdir(), 'brief-replay-'))
const run = async fn => {
  const db = new DatabaseSync(join(dir, 'ledger.db'))
  try {
    return await Effect.runPromise(Effect.gen(function* () {
      const ledger = yield* Ledger
      return yield* ledger.transaction(fn)
    }).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)))))
  } finally { db.close() }
}
const append = (tx, stream, key, body) => Result.getOrThrow(
  tx.append(stream, EntryId.make(key), { type: 'Fact', body })
)
const history = (tx, stream) => Array.from({ length: tx.head(stream).revision }, (_, i) =>
  tx.read(stream, Revision.make(i)).entries[0].body
)
const get = (tx, stream, key) => Option.getOrUndefined(tx.get(stream, EntryId.make(key)))?.body
const ticket = { project: 'p', ticket: 7 }
const facts = {
  title: 'Help in Settings',
  criteria: [
    { id: 'c1', version: 1, opening: 'o1', text: 'Keyboard accessible' },
    { id: 'c2', version: 1, opening: 'o2', text: 'Working destination' },
  ],
}
const row = (revision, kind, fields) => ({ ...ticket, revision, kind, ...fields })
const initial = [
  row(1, 'file', { facts }),
  row(2, 'answer', { answer: '/support' }),
  row(3, 'comment', { comment: 'Thanks!' }),
  row(4, 'reopen', { criterion: 'c2', opening: 'o3' }),
]

// Illustrative pure fold. Validate the shape exercised by this example.
const brief = (rows, expected, cutoff) => {
  assert.equal(rows.length, cutoff)
  let current
  for (const [i, event] of rows.entries()) {
    assert.equal(event.revision, i + 1)
    assert.deepEqual({ project: event.project, ticket: event.ticket }, expected)
    switch (event.kind) {
      case 'file':
        assert.equal(i, 0)
        assert.ok(event.facts)
        current = { ...event.facts, answers: [] }
        break
      case 'answer':
        assert.ok(current && typeof event.answer === 'string')
        current = { ...current, answers: [{ question: 'q1', value: event.answer }] }
        break
      case 'comment':
        assert.ok(current && typeof event.comment === 'string')
        break
      case 'reopen':
        assert.ok(current.criteria.some(c => c.id === event.criterion && c.opening !== event.opening))
        assert.equal(typeof event.opening, 'string')
        current = { ...current, criteria: current.criteria.map(c =>
          c.id === event.criterion ? { ...c, opening: event.opening } : c
        ) }
        break
      default: throw new Error('Invalid fact')
    }
  }
  assert.ok(current)
  return { ...expected, revision: cutoff, facts: current }
}
const compare = (before, after) => {
  assert.equal(before.project, after.project)
  assert.equal(before.ticket, after.ticket)
  return equal(before.facts, after.facts) ? 'same' : 'changed'
}
// Only trusted server operations read grants and disclose stored facts.
const authorized = tx => history(tx, 'grants').at(-1)?.read === true
const readTicket = tx => {
  if (!authorized(tx)) return 'refused'
  const rows = history(tx, 'ticket')
  return brief(rows, ticket, rows.length)
}
const readAccepted = tx => authorized(tx) ? get(tx, 'accepted', 'a1') : 'refused'
let heldBrief, heldRows, suppliedFour
try {
  await run(tx => {
    append(tx, 'grants', 'grant', { read: true })
    for (const event of initial.slice(0, 2)) append(tx, 'ticket', String(event.revision), event)
    append(tx, 'accepted', 'a1', readTicket(tx))
    // Acceptance commits; the reply disappears.
    append(tx, 'ticket', '3', initial[2])
  })
  await run(tx => {
    heldBrief = readAccepted(tx)
    heldRows = history(tx, 'ticket')
    assert.equal(heldBrief.revision, 2)
    assert.deepEqual(heldBrief, brief(heldRows.slice(0, 2), ticket, 2))
    assert.equal(tx.head('accepted').revision, 1)
    assert.equal(compare(heldBrief, readTicket(tx)), 'same')
    assert.equal(compare(heldBrief, brief(heldRows, ticket, 3)), 'same')
    append(tx, 'ticket', '4', initial[3])
    const now = readTicket(tx)
    assert.equal(compare(heldBrief, now), 'changed')
    assert.deepEqual(heldBrief.facts.criteria.map(c => c.text), now.facts.criteria.map(c => c.text))
    suppliedFour = history(tx, 'ticket')
    append(tx, 'grants', 'revoke', { read: false })
    console.log('lost reply recovered; revision 3 same; revision 4 changed')
  })
  await run(tx => {
    assert.equal(readTicket(tx), 'refused')
    assert.equal(readAccepted(tx), 'refused')
  })
  // These calls have no access to the store, and expose only supplied facts.
  assert.equal(compare(heldBrief, brief(heldRows, ticket, 3)), 'same')
  assert.equal(compare(heldBrief, brief(suppliedFour, ticket, 4)), 'changed')
  assert.throws(() => brief(heldRows, ticket, 4))
  assert.throws(() => brief([heldRows[0], heldRows[2]], ticket, 2))
  assert.throws(() => brief([heldRows[0], { ...heldRows[1], ticket: 8 }, heldRows[2]], ticket, 3))
  assert.throws(() => compare(heldBrief, { ...heldBrief, project: 'other' }))
  console.log('fresh and stored server reads refused; local comparisons still work; invalid inputs refused')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
JS
)
```

## Limits

The trial uses real Ledger storage with simulated Tracker data and grant checks. The fold handles the four events in the trial, with sample validation rather than a full schema. A coherent invented history could pass. Computing on data already in memory says nothing about permission to retain, open, share or display it in a product. No live access decision comes from caller-supplied data, and the local comparison has no store access. This does not test a pack's public declarations, process isolation, concurrent grant changes, real Tracker authorization or retention of previously supplied data. It gives one concrete reason for a caller-supplied calculation if independent replay becomes a real requirement, without settling its public program name.
