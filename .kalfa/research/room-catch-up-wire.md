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
const signFor = (edit: Edit): Sign | undefined => edit.place === 'post'
  ? { room, actor: 'Noor', kind: 'typing' }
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
    { name: 'Ada', readAtConnect: true, allowed: true, joined: true, openRoom: room, frames: [] as string[] },
    { name: 'Noor', readAtConnect: true, allowed: true, joined: true, openRoom: room, frames: [] as string[] },
  ]
  const send = (sign: Sign) => Effect.gen(function* () {
    for (const reader of readers) {
      if (reader.allowed && reader.joined && reader.openRoom === sign.room) {
        const data = yield* encode(sign)
        if (reader.allowed && reader.joined && reader.openRoom === sign.room) reader.frames.push(data)
      }
    }
  })
  const edit: Edit = { place: 'post', key: 'K', draft: 'draft-canary' }
  const queued = signFor(edit)!
  assert.deepEqual(queued, { room, actor: 'Noor', kind: 'typing' })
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
  yield* send({ room, actor: 'scout', kind: 'working', elapsed: 12 })
  const frames = readers[0].frames
  assert.equal(frames.length, 2)
  assert.deepEqual(yield* format.read(frames[0]), {
    method: 'room.sign', value: queued, trace: Option.none(),
  })
  assert.deepEqual(JSON.parse(frames[1]).params.value,
    { room, actor: 'scout', kind: 'working', elapsed: 12 })
  assert(!JSON.stringify(frames).includes('draft-canary'))
  assert(frames.every(frame => !frame.includes('"key"')))
  assert(frames.every(frame => !frame.includes('"draft"')))
  assert.equal(readers[1].frames.length, 0)

  // Counterexample: Format alone accepts an arbitrary value. Test separately
  // without placing this deliberately bad frame in a reader's inbox.
  const bad = yield* format.write({ method: 'room.sign', value: { ...queued, ...edit }, trace: Option.none() })
  assert(bad.includes('draft-canary') && bad.includes('"key":"K"'))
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
  console.log('two sign frames, zero frames for revoked reader, no private signs, unsafe counterexample and post-only ledger passed')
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
The editor, reader checks, destinations and export are models. The sign schema exists only in this trial.
Node stripped the types. Effect checked values during encoding.

This trial puts the access change before dispatch. It cannot prove checks on a live socket or cover a later
revocation between the check and the send. It omits source authorization, posting failure between two writes,
real logs, telemetry and rendering. The [clock experiment](./room-catch-up-signs.md) models delayed frames and lost renewals.
