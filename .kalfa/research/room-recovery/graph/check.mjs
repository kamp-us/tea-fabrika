// Run with the repo as cwd. Exercise the real in-memory Ledger. The graph
// check, two workers, and tiny input -> event programs are a scratch model.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const load = file => import(pathToFileURL(resolve('kalfa/ledger', file)))
const { Effect, Result, Stream } = await load('node_modules/effect/dist/index.js')
const { layer } = await load('src/MemoryLedger.ts')
const { RemoteLedger } = await load('src/Ledger.ts')

// Lower case checks an edit. Upper case tries to commit it.
const schedules = ['aAbB', 'abAB', 'abBA', 'bBaA', 'baBA', 'baAB']
const cases = [
  { name: 'opposite', base: [], a: 'xy', b: 'yx', cycle: true },
  { name: 'disjoint endpoints', base: ['yz', 'wx'], a: 'xy', b: 'zw', cycle: true },
  { name: 'open chain', base: ['yz'], a: 'xy', b: 'zw', cycle: false }
]

// These cases have at most one outgoing edge per node. Each step produces
// one fresh pulse per input. A repeated source proves a cycle in these cases.
function walk(edges, start) {
  const next = new Map(edges.map(([x, y]) => [x, y]))
  assert.equal(next.size, edges.length)
  const trace = []
  for (let x = start; x !== undefined; x = next.get(x)) {
    if (trace.includes(x)) return trace.concat(x).join(' -> ')
    trace.push(x)
  }
  return null
}
const allowed = (edges, edit) => walk([...edges, edit], edit[0]) === null

const trial = Effect.fnUntraced(function* (example, policy, order) {
  const ledger = yield* RemoteLedger
  const stream = [example.name, policy, order].join('/')
  const read = Effect.fnUntraced(function* () {
    const rows = Array.from(yield* Stream.runCollect(ledger.read(stream, 0)))
    return { rev: rows.at(-1)?.revision ?? 0, edges: rows.map(r => r.body) }
  })
  const put = (id, edge, rev) => ledger.append(stream, id, { type: 'edge', body: edge },
    rev === undefined ? {} : { expectedRevision: rev })
  for (const edge of example.base) yield* put('seed-' + edge, edge)
  const plans = {}
  let conflicts = 0
  let refused = 0
  for (const op of order) {
    const id = op.toLowerCase()
    const edit = example[id]
    if (op === id) {
      const snapshot = yield* read()
      plans[id] = { rev: snapshot.rev, ok: allowed(snapshot.edges, edit) }
      continue
    }
    const plan = plans[id]
    if (!plan.ok) {
      refused++
      continue
    }
    const attempt = yield* Effect.result(put(id, edit, policy === 'unchecked' ? undefined : plan.rev))
    if (Result.isFailure(attempt)) {
      assert.equal(attempt.failure._tag, 'RevisionConflict')
      conflicts++
      const latest = yield* read()
      if (policy === 'recheck graph' && !allowed(latest.edges, edit)) {
        refused++
        continue
      }
      // Only two writers. The other writer has already committed.
      yield* put(id, edit, latest.rev)
    }
  }
  const { edges } = yield* read()
  assert.equal(edges.length + refused, example.base.length + 2)
  const trace = walk(edges, 'x')
  if (policy === 'recheck graph' || !example.cycle) {
    assert.equal(trace, null)
    assert.equal(refused, Number(example.cycle))
  }
  return { order, conflicts, trace }
})

await Effect.runPromise(Effect.gen(function* () {
  for (const example of cases) {
    for (const policy of ['unchecked', 'refresh revision only', 'recheck graph']) {
      const trials = []
      for (const order of schedules) trials.push(yield* trial(example, policy, order))
      const failed = trials.filter(t => t.trace)
      assert.equal(failed.length, example.cycle && policy !== 'recheck graph' ? 4 : 0)
      const conflicts = trials.reduce((n, t) => n + t.conflicts, 0)
      console.log(example.name, '|', policy, '| conflicts', conflicts, '| cycles', failed.length + '/6',
        failed.map(t => t.order).join(' '), failed[0]?.trace ?? '')
    }
  }
}).pipe(Effect.provide(layer())))
