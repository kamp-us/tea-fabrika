---
summary: A real transport codec and SQLite Ledger trial with simulated readers, a lost read grant and private drafts.
---

# A sign on the wire and nowhere in the room history

[The room catch-up question](https://github.com/kamp-us/tea-fabrika/issues/3786) asks what remains when a connection drops.
The [clock experiment](./room-catch-up-signs.md) covers expiry and delayed signs. This one checks the bytes and saved entries.
It uses the existing [JSON-RPC Format](../../kalfa/transport/src/Format.ts) and [SQLite Ledger](../../kalfa/ledger/src/SqliteLedger.ts).

Noor types a room post in `land-7`. The editor signals only that Noor is typing. [Ada can read without joining](https://github.com/kamp-us/tea-fabrika/issues/3786#issuecomment-7894736629).
The model checks that an open nonmember view and a closed member view get no sign.
Ada then joins and opens the room. Noor's viewing connection loses read access before dispatch.
Using only its old [connection tag](../../kalfa/transport/src/cloudflare/Gateway.ts) would let the sign through.
The model separates that reader from the sender and assumes the sender still has permission to post.

The test builds a new value from allowed fields before encoding it. Sending the entire editor event would expose
the draft in the frame, even if the receiver later dropped that field. Private corrections and command input create
no room sign. Scout's work clock travels in a sign. The Ledger keeps [post references](../decisions/0037-message-words-live-apart.md).
The trial holds posted words in a separate table.

Scout can work on a private turn or on a particular shared task in the room. A private turn creates no room sign,
even if both readers have access to the room. A shared task can have different observers from the room itself.
Ada can still read `land-7` after losing access to one task there. She gets the permitted task's clock and no
clock from the restricted task. Noor has access to that restricted task once her room read grant is restored.

## Run it

From the repo root with dependencies installed, on the repo's Node version. Both reader inboxes and the SQLite database are in memory.

```sh
node --input-type=module-typescript <<'NODE'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { Format } from './kalfa/transport/src/index.ts'
import { Ledger, EntryId, Revision } from './kalfa/ledger/src/index.ts'
import * as SqliteLedger from './kalfa/ledger/src/SqliteLedger.ts'

const room = 'land-7'
const Sign = Schema.Union([
  Schema.Struct({ room: Schema.Literal(room), actor: Schema.Literal('Noor'), kind: Schema.Literal('typing') }),
  Schema.Struct({ room: Schema.Literal(room), actor: Schema.Literal('scout'), kind: Schema.Literal('working'), elapsed: Schema.Number }),
])
type Sign = typeof Sign.Type
type Edit = { place: 'post' | 'private' | 'command', key: string, draft: string }
type Task = 'shared-task' | 'restricted-task'
type Work = { place: 'private', elapsed: number } | { place: 'room', task: Task, elapsed: number }
type Pending =
  | { kind: 'post', sign: Extract<Sign, { kind: 'typing' }> }
  | { kind: 'task', task: Task, sign: Extract<Sign, { kind: 'working' }> }
const signFor = (edit: Edit): Pending | undefined => edit.place === 'post'
  ? { kind: 'post', sign: { room, actor: 'Noor', kind: 'typing' } }
  : undefined
const workSign = (work: Work): Pending | undefined => work.place === 'room'
  ? { kind: 'task', task: work.task, sign: { room, actor: 'scout', kind: 'working', elapsed: work.elapsed } }
  : undefined
const db = new DatabaseSync(':memory:')
const app = Effect.gen(function* () {
  const format = yield* Format
  const ledger = yield* Ledger
  const id = Schema.decodeUnknownSync(EntryId)
  const revision = Schema.decodeUnknownSync(Revision)
  db.exec('CREATE TABLE content (ref TEXT PRIMARY KEY, words TEXT NOT NULL)')
  const append = (ref: string, words: string) => Effect.gen(function* () {
    db.prepare('INSERT INTO content VALUES (?, ?)').run(ref, words)
    yield* ledger.append(room, id(ref), { type: 'Post', body: { ref } })
  })
  const read = (after: number) => Stream.runCollect(ledger.read(room, revision(after)))
  const rows = () => db.prepare('SELECT * FROM ledger_entries ORDER BY position').all()
  yield* append('p1', 'Ada asks for the result')
  const before = rows()
  const content = () => db.prepare('SELECT * FROM content ORDER BY ref').all()
  const beforeContent = content()
  const encode = (sign: Sign) => Effect.gen(function* () {
    const value = yield* Schema.encodeUnknownEffect(format.codecFor(Sign))(sign)
    return yield* format.write({ method: 'room.sign', value, trace: Option.none() })
  })
  const readers = [
    { name: 'Ada', readAtConnect: true, allowed: true, joined: true, openRoom: room, tasks: new Set<Task>(['shared-task', 'restricted-task']), frames: [] as string[] },
    { name: 'Noor', readAtConnect: true, allowed: true, joined: true, openRoom: room, tasks: new Set<Task>(['restricted-task']), frames: [] as string[] },
  ]
  type Reader = typeof readers[number]
  const roomViewAllowed = (reader: Reader, sign: Sign) =>
    reader.allowed && reader.joined && reader.openRoom === sign.room
  const canReceive = (reader: Reader, pending: Pending) =>
    roomViewAllowed(reader, pending.sign) && (pending.kind === 'post' || reader.tasks.has(pending.task))
  const send = (pending: Pending | undefined) => Effect.gen(function* () {
    if (!pending) return
    for (const reader of readers) {
      if (canReceive(reader, pending)) {
        const data = yield* encode(pending.sign)
        if (canReceive(reader, pending)) reader.frames.push(data)
      }
    }
  })
  const edit: Edit = { place: 'post', key: 'K', draft: 'draft-canary' }
  const queued = signFor(edit)!
  assert.deepEqual(queued.sign, { room, actor: 'Noor', kind: 'typing' })
  readers[1].allowed = false
  assert(readers[1].readAtConnect) // the old connection tag would still send
  readers[0].joined = false
  yield* send(queued)
  assert.equal(readers[0].frames.length, 0)
  readers[0].joined = true
  readers[0].openRoom = ''
  yield* send(queued)
  assert.equal(readers[0].frames.length, 0)
  readers[0].openRoom = room
  yield* send(signFor(edit)!)
  for (const place of ['private', 'command'] as const) {
    const sign = signFor({ ...edit, place })
    if (sign) yield* send(sign)
  }
  assert.equal(readers[0].frames.length, 1)
  assert.equal(readers[1].frames.length, 0)
  yield* send(workSign({ place: 'room', task: 'shared-task', elapsed: 12 }))
  const frames = readers[0].frames
  assert.equal(frames.length, 2)
  assert.deepEqual(yield* format.read(frames[0]), {
    method: 'room.sign', value: queued.sign, trace: Option.none(),
  })
  assert.deepEqual(JSON.parse(frames[1]).params.value,
    { room, actor: 'scout', kind: 'working', elapsed: 12 })
  assert(!JSON.stringify(frames).includes('draft-canary'))
  assert(frames.every(frame => !frame.includes('"key"')))
  assert(frames.every(frame => !frame.includes('"draft"')))
  assert.equal(readers[1].frames.length, 0)

  // Counterexample: Format alone accepts an arbitrary value. Test separately
  // without placing this deliberately bad frame in a reader's inbox.
  const bad = yield* format.write({ method: 'room.sign', value: { ...queued.sign, ...edit }, trace: Option.none() })
  assert(bad.includes('draft-canary') && bad.includes('"key":"K"'))

  // Both readers may now read the room. Queue work while both may observe
  // the restricted task, then revoke only Ada's grant for that task.
  const [ada, noor] = readers
  noor.allowed = true
  const restricted = workSign({ place: 'room', task: 'restricted-task', elapsed: 17 })!
  assert(canReceive(ada, restricted) && canReceive(noor, restricted))
  ada.tasks.delete('restricted-task')
  assert(roomViewAllowed(ada, restricted.sign)) // room-only check gives the wrong answer
  assert(!canReceive(ada, restricted) && canReceive(noor, restricted))
  const roomOnlyCounterexample = yield* encode(restricted.sign)
  assert.equal(JSON.parse(roomOnlyCounterexample).params.value.elapsed, 17)
  yield* send(restricted)
  assert.equal(ada.frames.length, 2)
  assert.equal(noor.frames.length, 1)
  assert.deepEqual(JSON.parse(noor.frames[0]).params.value,
    { room, actor: 'scout', kind: 'working', elapsed: 17 })
  // A private turn has an elapsed time locally, but no room source.
  const privateTurn: Work = { place: 'private', elapsed: 53 }
  assert.equal(workSign(privateTurn), undefined)
  const wrongPrivateClock = yield* encode({ room, actor: 'scout', kind: 'working', elapsed: privateTurn.elapsed })
  assert.equal(JSON.parse(wrongPrivateClock).params.value.elapsed, 53)
  yield* send(workSign(privateTurn))
  assert.equal(ada.frames.length, 2)
  assert.equal(noor.frames.length, 1)
  assert.deepEqual(rows(), before)
  assert.deepEqual(content(), beforeContent)
  assert.deepEqual(yield* read(1), []) // catch-up since Ada's last post
  yield* append('p2', 'Noor posts the result')
  const catchUp = yield* read(1)
  assert.deepEqual(catchUp.map(entry => entry.body), [{ ref: 'p2' }])
  const history = yield* read(0)
  assert.deepEqual(history.map(entry => entry.type), ['Post', 'Post'])
  assert.deepEqual(history.map(entry => entry.body), [{ ref: 'p1' }, { ref: 'p2' }])
  const exportRoom = () => history.flatMap(entry => {
    const row = db.prepare('SELECT words FROM content WHERE ref = ?').get(entry.body.ref)
    return row ? [row.words] : []
  })
  assert.deepEqual(exportRoom(), ['Ada asks for the result', 'Noor posts the result'])
  db.prepare('DELETE FROM content WHERE ref = ?').run('p2')
  assert.deepEqual(exportRoom(), ['Ada asks for the result'])
  assert(!JSON.stringify(rows()).includes('Noor posts the result'))
  assert.deepEqual(rows().map(row => row.type), ['Post', 'Post'])
  console.log('typing and shared work, room and task revocation, private input and turns, unsafe counterexamples and post-only ledger passed')
})
try {
  await Effect.runPromise(app.pipe(Effect.provide(Layer.merge(
    Format.layerJsonRpc, SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)),
  ))))
} finally {
  db.close()
}
NODE
```

## What ran and what did not

The real format serialized the frames. The real Ledger wrote and read SQLite. The room entries kept references
alone. The modeled export omitted the deleted words, even when using a page read before the deletion.
The editor, work-source classifier, reader checks, destinations and export are models.
Each reader's own task grants are scoped to `land-7` in this trial. The pending shared work carries its task key
internally through the permission check. The trial encodes only the permitted sign and elapsed time. The current
transport codec has no knowledge of which task a sign comes from or who may observe it. The sign schema exists only in this trial.
Node stripped the types. Effect checked values during encoding.

This trial puts the access change before dispatch. It cannot prove checks on a live socket or cover a later
revocation between the check and the send. It omits source authorization, posting failure between two writes,
real logs, telemetry and rendering. The [clock experiment](./room-catch-up-signs.md) models delayed frames and lost renewals.
