// A small model of the proposed rule in review.md, NOT the runtime.
// Run with node notes/recovery.mjs. The receiver is assumed to have a local
// transaction covering the permission decision, inbox and receipt. All
// permutations below are orders of those indivisible operations.
import assert from 'node:assert/strict'

function* orders(ops, prefix = []) {
  if (!ops.length) yield prefix
  for (const op of ops) {
    if (op === 'retry' && ops.includes('send')) continue
    yield* orders(ops.filter(x => x !== op), [...prefix, op])
  }
}

const saves = ['send', 'retry', 'revoke', 'replace', 'edit', 'redeliver']
const key = 't7/ci-42/red-edge/0'
const request = (version, target) => ({
  key, version, target, sender: 'Ada', input: 'fix',
  notes: version === 1 ? 'two failed tests' : 'different instruction'
})
const original = request(1,'A')
const fingerprint = req => JSON.stringify(req) // all fields built in fixed order

function scenario(order, variant) {
  let current = 'A', version = 1, permitted = true
  // This model takes one ordered input from a single fixed producer.
  // A retry of the original event must not reopen a completed pending item.
  const commit = (state,seq) => {
    if (seq<=state.seen && variant!=='debitTwice') return state
    return {spent:state.spent+1, seen:seq, pending:request(version,current)}
  }
  let journal = commit({spent:2,seen:41,pending:null},42)
  const inbox = [], receipts = new Map()
  const deliver = req => {
    const target = variant === 'useName' ? current : req.target
    const prior = receipts.get(req.key)
    const allowed = permitted && target === current
    if (variant === 'checkAgainFirst' && !allowed) return 'refused'
    if (prior && variant !== 'forgetReceipt') {
      return prior.body === fingerprint(req) ? prior.result : 'mismatch'
    }
    const result = allowed ? 'accepted' : 'refused'
    if (allowed) inbox.push({target,body:fingerprint(req)})
    receipts.set(req.key, {body:fingerprint(req),result})
    return result
  }
  let reply
  for (const op of order) {
    switch (op) {
      case 'edit': version = 2; break // changes the next turn only
      case 'replace': current = 'B'; break // A ended and B took its name
      case 'revoke': permitted = false; break
      case 'redeliver':
        // A duplicate input after a cut or stale writer must see the
        // existing decision. Only the faulty variant spends again.
        journal = commit(journal,42)
        break
      case 'send':
        deliver(journal.pending)
        // Crash after the receiver commits, before the sender gets a reply.
        journal = structuredClone(journal)
        break
      case 'retry':
        reply = deliver(variant === 'reload' ? request(version,'A') : journal.pending)
        journal = {...journal,pending:null}
        break
    }
  }
  const before = op => order.indexOf('send') < order.indexOf(op)
  const wanted = before('revoke') && before('replace')
  const expected = wanted ? [{target:'A',body:fingerprint(original)}] : []
  const errors = []
  if (journal.spent !== 3 || journal.seen !== 42 || journal.pending !== null) errors.push('wrong saved turn')
  if (JSON.stringify(inbox) !== JSON.stringify(expected)) errors.push('wrong deliveries')
  if (reply !== (wanted ? 'accepted' : 'refused')) errors.push('wrong answer')
  return errors
}

for (const variant of ['proposed','checkAgainFirst','useName','forgetReceipt','reload','debitTwice']) {
  let count = 0, violations = 0, first
  for (const order of orders(saves)) {
    count++
    const errors = scenario(order,variant)
    if (errors.length) {
      violations++
      first ??= {order,errors}
    }
  }
  assert.equal(count,360)
  if (variant === 'proposed') assert.equal(violations,0)
  else assert.ok(violations>0)
  console.log(variant,JSON.stringify({count,violations,first}))
}
