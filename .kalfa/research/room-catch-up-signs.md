---
summary: A clock-driven experiment on lost or delayed typing and working signs in a room, with independent prompts and a separate reader.
---

# When a working sign goes away

[The room catch-up question](https://github.com/kamp-us/tea-fabrika/issues/3786) asks what happens when Noor loses her connection while typing.
[S13](../guidelines/programs/fabsh-screen.md#s13-a-working-sign-passes) requires a passing sign for people and agents, with an elapsed clock for agents.
[Private proposal corrections](https://github.com/kamp-us/tea-fabrika/issues/3780#issuecomment-7885461008) send no sign.
The [Rooms glossary](../../fabrika/packages/libfabrika/src/rooms/GLOSSARY.md) distinguishes membership, access, presence, and activity.
The [room research](./room-catch-up-sources.md) compares Discord's expiring notice, Matrix's replacement list, and Zulip's sender and receiver timeouts.

## What breaks

Let Noor have two prompts on her laptop, and Ada read on a separate laptop.

| Model                                                                                                  | Noor's first prompt stops while the second is typing | Connection is gone and its last renewal arrives late                                                                                        |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| One boolean for Noor                                                                                   | Clearing it hides both                               | No expiry if the final stop is lost                                                                                                         |
| One timer for Noor, renewed on arrival                                                                 | A late renewal can repaint a stopped prompt          | A delayed frame starts a whole new lifetime                                                                                                 |
| Expiry per connection, prompt and activity session, with ordered stops and closed connections rejected | The second stays until its own stop or expiry        | Old generations and older sequence numbers are rejected, but a delayed newest renewal can still extend the life if expiry starts on receipt |
| Above, with a fresh bounded request at each hop                                                        | The second stays                                     | A response expires by its request's own deadline even if the newest response arrives late                                                   |

A possible alternative to periodic requests is a push stream with a fresh, bounded subscription challenge and regularly renewed challenges.
A replacement snapshot of current signs helps after a stream gap, but a snapshot can itself be delayed.
A sequence number puts updates in order. It cannot say how long a frame spent in the network.

The experiment uses host-issued one-use challenges for sources and reader-issued requests for snapshots.
This is an example of the fourth model, with artificial windows of four and three ticks respectively.
All source connections and reader requests must be authorized. Each request is meaningful only within a live connection's current generation.
Here the host checks the connection again on completion. Closing it models a lost permission.
The reader checks access again on receipt, and clears the signs on known loss of access, link replacement or a stream gap.
A restored link requires a new request.
The two bounds add up to at most seven ticks after the last active proof was produced, even if that proof and its snapshot are delayed.
A real participant may still be shown working briefly after an unobserved stop, and a slow but live connection may miss a sign.
To try a ten-second maximum after quiet, let one tick stand for one second. A local typing burst can stay
active for three seconds without another edit. A host response is valid for four seconds from the host request.
A view can display the resulting list for three seconds from the view request. Each of these clocks runs locally.
The trial squeezes responses in near both deadlines. After 9.5 seconds the last hint can still be on screen.
At ten seconds it must be gone. Only a fresh observation of live work can restore a clock after the host restarts.

These timings are trial values. The bounds assume the source answers fresh challenges only when currently active.
No claim about malicious or faulty clients inventing fresh activity follows.

## Run the experiment

Copy the following block into a shell with Node installed. It is deterministic, uses no sockets or saved files, and prints one line if all assertions pass.
One tick advances the two clocks together. They start at different values.
Neither receiver reads a remote clock, timestamp or remaining lifetime expressed as an absolute remote deadline.
Epochs are unique within the thought experiment. They never repeat after a restart.

```sh
node <<'NODE'
const assert = require("node:assert/strict")
let tick = 0
const hostNow = () => tick + 1000
const readerNow = () => tick + 9000
const advance = n => { tick += n }
const hostWindow = 4
const readerWindow = 3

// Counterexamples. A shared boolean loses the second prompt.
let naive = true // prompt 1
naive = true // prompt 2
naive = false // prompt 1 stops
assert.equal(naive, false) // prompt 2 is still typing
let lastArrivalDeadline = tick + hostWindow
advance(20)
lastArrivalDeadline = tick + hostWindow // a delayed renewal
assert(tick < lastArrivalDeadline) // revived after being quiet for 20 ticks

let epoch = 1
let readerGeneration = 1
let readerAllowed = true
let serial = 0
const connections = new Map()
const requests = new Map()
const signs = new Map()
const readers = new Map()
const posts = [{ id: 1, text: "saved post" }]
const connect = name => {
  const connection = name + ":" + epoch + ":" + ++serial
  connections.set(connection, name)
  return connection
}
const sourceKey = (connection, prompt, session) =>
  JSON.stringify([connection, prompt, session])

// Ordered session state is kept even when a sign expires. A stop is final
// for this session. A new turn uses a new session id.
const order = new Map()
function challenge(connection, prompt, session) {
  assert(connections.has(connection))
  const id = ++serial
  requests.set(id, { connection, prompt, session, until: hostNow() + hostWindow })
  return id
}
function answer(id, kind, seq, actor, elapsed = 0) {
  return kind === "working" ? { id, kind, seq, actor, elapsed } : { id, kind, seq, actor }
}
function accept(frame) {
  const request = requests.get(frame.id)
  if (!request) return false
  requests.delete(frame.id)
  const { connection, prompt, session, until } = request
  if (connections.get(connection) !== frame.actor || hostNow() >= until) return false
  const key = sourceKey(connection, prompt, session)
  const before = order.get(key)
  if (before && (before.stopped || before.seq >= frame.seq)) return false
  const stopped = frame.kind === "stopped"
  order.set(key, { seq: frame.seq, stopped })
  if (stopped) signs.delete(key)
  else signs.set(key, {
    actor: frame.actor, kind: frame.kind, connection, until,
    started: before?.started ?? hostNow() - (frame.elapsed ?? 0),
  })
  if (!stopped) order.get(key).started = signs.get(key).started
  return true
}
function close(connection) {
  connections.delete(connection)
  for (const [key, sign] of signs)
    if (sign.connection === connection) signs.delete(key)
}
function requestSnapshot() {
  assert(readerAllowed)
  const id = ++serial
  readers.set(id, { generation: readerGeneration, until: readerNow() + readerWindow })
  return id
}
function snapshot(id) {
  assert(readerAllowed)
  const active = [...signs.values()].filter(sign =>
    connections.has(sign.connection) && hostNow() < sign.until)
  return { id, epoch, signs: active.map(sign => ({
    actor: sign.actor, kind: sign.kind,
    ...(sign.kind === "working" ? { elapsed: hostNow() - sign.started } : {}),
  })) }
}
let visible = []
let newest = 0
let visibleUntil = 0
let delivered = 0
function receive(frame) {
  const request = readers.get(frame.id)
  readers.delete(frame.id)
  if (!request || !readerAllowed || frame.epoch !== epoch ||
      request.generation !== readerGeneration || frame.id <= newest ||
      readerNow() >= request.until) return false
  newest = frame.id
  visible = frame.signs
  visibleUntil = request.until
  delivered = readerNow()
  return true
}
function view() {
  if (!readerAllowed || readerNow() >= visibleUntil) return []
  return visible.map(sign => sign.kind === "working"
    ? { ...sign, elapsed: sign.elapsed + readerNow() - delivered }
    : sign)
}
function fresh() { assert(receive(snapshot(requestSnapshot()))) }
function invalidateReader(allowed = true) {
  readerGeneration++
  readerAllowed = allowed
  visible = []
  readers.clear()
}
function evict() {
  epoch++
  connections.clear()
  requests.clear()
  order.clear()
  signs.clear()
  invalidateReader()
}
const c = connect("Noor")
assert(!accept(answer(challenge(c, 1, "wrong-actor"), "typing", 1, "Ada")))
const p1 = challenge(c, 1, "typing-1")
const p2 = challenge(c, 2, "typing-2")
assert(accept(answer(p1, "typing", 1, "Noor")))
assert(accept(answer(p2, "typing", 1, "Noor")))
fresh()
assert.equal(view().length, 2) // rendering may group these by actor
const late = answer(challenge(c, 1, "typing-1"), "typing", 2, "Noor")
assert(accept(answer(challenge(c, 1, "typing-1"), "stopped", 3, "Noor")))
assert(!accept(late))
fresh()
assert.equal(view().length, 1)
const missingStop = answer(challenge(c, 2, "typing-2"), "typing", 2, "Noor")
advance(4)
assert(!accept(missingStop)) // no stop and the newest renewal arrives too late
fresh()
assert.deepEqual(view(), [])

// Lost connection, link replacement and old source response.
const queued = answer(challenge(c, 2, "typing-2"), "typing", 3, "Noor")
close(c)
const replacement = connect("Noor")
assert(!accept(queued))
assert(accept(answer(challenge(replacement, 1, "typing-3"), "typing", 1, "Noor")))
const oldReply = snapshot(requestSnapshot())
invalidateReader() // reader stream gap or link swap, discard old observations
assert(!receive(oldReply))
fresh()
assert.equal(view().length, 1)

// Revoke and restore reader access, including an old queued response.
const beforeRevoke = snapshot(requestSnapshot())
invalidateReader(false)
assert.deepEqual(view(), [])
assert(!receive(beforeRevoke))
invalidateReader()
assert(!receive(beforeRevoke))
fresh()
assert.equal(view().length, 1)

// Even a response with the newest id cannot renew a stale snapshot.
const slow = snapshot(requestSnapshot())
advance(4)
assert(!receive(slow))
assert.deepEqual(view(), [])
fresh()
assert.deepEqual(view(), [])

// A lost host and stale reconnect.
const beforeEviction = answer(challenge(replacement, 1, "typing-3"), "typing", 2, "Noor")
const staleRead = snapshot(requestSnapshot())
evict()
assert(!accept(beforeEviction))
assert(!receive(staleRead))
assert(!connections.has(replacement))
const current = connect("Noor")
fresh()
assert.deepEqual(view(), [])

// A delayed proof still inside its host window gives only the time left.
// A snapshot delayed inside the reader window gives only its time left.
const delayed = answer(challenge(current, 1, "typing-4"), "typing", 1, "Noor")
advance(3)
assert(accept(delayed))
const withinWindow = snapshot(requestSnapshot())
advance(2)
assert(receive(withinWindow))
assert.equal(view().length, 1)
advance(1)
assert.deepEqual(view(), []) // no new window based on arrival
fresh()
assert.deepEqual(view(), [])

// A newer empty snapshot fences an older snapshot that had a sign.
assert(accept(answer(challenge(current, 1, "typing-5"), "typing", 1, "Noor")))
const oldSnapshot = snapshot(requestSnapshot())
assert(accept(answer(challenge(current, 1, "typing-5"), "stopped", 2, "Noor")))
fresh()
assert(!receive(oldSnapshot))
assert.deepEqual(view(), [])

// A private edit has no challenge, frame or sign.
// Nothing from the edit is handed to this machine.
assert(connections.has(current))
assert.deepEqual(view(), [])

// Scout reports work without draft text. Renewal keeps the start of its live
// session. The displayed clock ticks locally, even between responses.
const scout = connect("Scout")
assert(accept(answer(challenge(scout, 1, "work-1"), "working", 1, "Scout")))
fresh()
assert.equal(view()[0].elapsed, 0)
advance(2)
assert.equal(view()[0].elapsed, 2)
assert(accept(answer(challenge(scout, 1, "work-1"), "working", 2, "Scout")))
fresh()
assert.equal(view()[0].elapsed, 2)
advance(3)
assert.deepEqual(view(), []) // reader expires independently of host
fresh()
assert.equal(view()[0].elapsed, 5)
advance(1)
fresh()
assert.deepEqual(view(), [])

// A host wake alone paints no old clock. A still-running worker can give
// its measured age in a fresh answer. A new job starts at zero.
evict()
fresh()
assert.deepEqual(view(), [])
const resumed = connect("Scout")
assert(accept(answer(challenge(resumed, 1, "work-1"), "working", 1, "Scout", 12)))
fresh()
assert.equal(view()[0].elapsed, 12)
advance(1)
assert.equal(view()[0].elapsed, 13)
assert(accept(answer(challenge(resumed, 1, "work-1"), "stopped", 2, "Scout")))
assert(accept(answer(challenge(resumed, 1, "work-2"), "working", 1, "Scout")))
fresh()
assert.equal(view()[0].elapsed, 0)
close(resumed)
fresh()
assert.deepEqual(view(), [])

// One edit, then silence. The last possible refresh can almost use up
// all three windows. Delays do not start a new window at either hop.
const silent = connect("Noor")
const lastEdit = tick
const isTyping = () => tick - lastEdit < 3
advance(2.75)
assert(isTyping())
const lastAnswer = answer(challenge(silent, 2, "typing-6"), "typing", 1, "Noor")
advance(3.75)
assert(!isTyping())
assert(accept(lastAnswer))
advance(0.125)
const lastView = snapshot(requestSnapshot())
advance(2.875)
assert(receive(lastView))
assert.equal(tick - lastEdit, 9.5)
assert.equal(view().length, 1)
advance(0.5)
assert.equal(tick - lastEdit, 10)
assert.deepEqual(view(), [])
fresh()
assert.deepEqual(view(), [])

// History, replay and export are three reads of the post-only store.
const history = () => JSON.stringify(posts)
const replay = () => JSON.stringify(posts)
const exportRoom = () => JSON.stringify(posts)
for (const read of [history, replay, exportRoom])
  assert.equal(read(), '[{"id":1,"text":"saved post"}]')
console.log("sign expiry, stop and connection fences, reader freshness, work clock, and post-only reads passed")
NODE
```

## Limits of the result

The frames carry an identity, kind, sequence, challenge id, and, for a working sign, elapsed time.
No keystroke or text is in their shape. The three durable reads contain only posts by construction.
The experiment checks these properties in its own in-memory model. It does not check transport serialization, host logs, telemetry, caches, exports from a real pane, or history from a real ledger.

The model assumes an authorized connection supplies permission and actor identity.
Closing a source connection here also represents loss of source authorization. Restoration must allocate a new connection.
Reader invalidation is immediate when the reader learns of a revocation. If that notice is lost, the reader can display an old sign until its own deadline.
The host must stop issuing and answering snapshots for a revoked reader. The trace models that after revocation by precluding requests and snapshots.
The test compares generations directly in one process. A real transport would need to communicate generation changes or discard an old connection, including after host eviction.
Unanswered requests, expired signs and stopped session records need bounded memory and safe cleanup. Recycling an identifier while an old response can still arrive would undo the stop and close checks.
Elapsed time starts with the age supplied by the live worker. The host and view each add their own elapsed time.
Delay before that first proof or in transit can make the clock understate actual elapsed work. Host eviction cannot reconstruct the original start from history.
A missing worker supplies no sign. The displayed seconds cannot establish cost or completion.
Real clocks must advance on suspend, or the signs must be cleared on resume. The two timers in this experiment are driven by one test clock.
The traffic cost of polling and push needs measurement. A real terminal still has to clear the hint without leaving a row in scrollback.
