# Ledger

Where facts are kept, in order, and never changed. Only words a caller of the ledger sees are here; how a provider stores, copies or orders it is the provider's.

## Language

**Log**:
The ledger's one order across every stream: each entry has exactly one place in it.
_Avoid_: Store, history, the ledger (the ledger is the context; the log is its order)

**Stream**:
A named, ordered sequence of entries inside the log, such as one program's journal or one ticket.
_Avoid_: Topic, channel, partition

**Entry**:
One item kept in a stream. Once kept, it is never changed. A program may call an entry that says
something happened an event; to the ledger it is an entry. Its entry type says what kind
of entry it is.
_Avoid_: Line, record, row, fact, letter

**Entry id**:
The writer's own id for an entry, unique in its stream: the same id in another stream is another
entry. Sending an entry with the same id and the same body again keeps
nothing new and gets the same answer as the first time, so a writer may always send again. The same
id with a different body is refused.
_Avoid_: Duplicate, dedupe key

**Metadata**:
What is kept on an entry beside its body, such as who wrote it, in slots. The ledger keeps it
without reading it, and it takes no part in telling a resend apart.
_Avoid_: From, header, envelope, notes

**Slot**:
One named part of an entry's metadata, owned by one context, which alone says what it holds and
reads it back.
_Avoid_: Key, field, section

**Stamp**:
What a context adds to every entry on its way into the ledger: its own slot, filled in.
_Avoid_: Middleware (as the word), hook, decorator

**Revision**:
An entry's place in its own stream, counting up from 1 with no gaps.
_Avoid_: Pos, offset, version, seq; `pos` (the retired app's name)

**Position**:
An entry's place in the whole log, across every stream. Positions only go up.
_Avoid_: Rev, offset, sequence number; `rev` (the retired app's name; its `Rev` type stands for both places)

**Head**:
A stream's newest entry, given as both its revision and its position. A stream with no entry has the head
`{ revision: 0, position: 0 }`, so a writer can name revision 0 as the expected revision of an empty stream.
_Avoid_: Top, tail, latest, end; `end` (the retired app's name for a head that may be empty)

**Append**:
Adding entries to the end of a stream. The only way anything gets into the ledger.
_Avoid_: Write, put, insert, send (as the ledger's verb)

**Read**:
Getting a stream's entries after a given revision, oldest first, each once, all of them or only those with given entry
types. A step reads one page at a time.
_Avoid_: Fetch, load, query

**Follow**:
Reading a stream from a revision, then getting each new entry as it is kept, until the follower stops. A follower that
lost its follow follows again from the revision of the last entry it got, and misses nothing.
_Avoid_: Subscription, subscribe, tail, watch, live read, listen, stream (as a verb)

**Wait**:
Asking to be told when a stream grows past a given revision. It answers once the stream has grown,
at once if it already has.
_Avoid_: Subscription, watch, poll, listen

**Transaction**:
Reads and appends that happen as one: nothing else is kept between them, and the appends land
together or not at all.
_Avoid_: Turn, transact, atomic (as a name), batch; `LedgerTurn` (the retired app's name for its handle)

**Step**:
The plain function a transaction runs, given the transaction's handle. It is synchronous: it reads and
appends through the handle and returns, and it never waits, so it answers no Promise and no Effect.
_Avoid_: Turn, callback

**Admission**:
A rule a package or the app adds that lets an entry in or refuses it, inside the append. Every admission
must let the entry in.
_Avoid_: Write policy, guard (a program's), validator, hook, seating (CI's word); `WritePolicy` and `admit` (the retired app's
names)

**Remote ledger**:
The ledger as a client reaches it over a connection: append, read, wait and listing streams, and
no transaction.
_Avoid_: Far ledger, client ledger, proxy; `LedgerRemote` (the retired app's name)

## New names

**New entry**:
An entry as its writer hands it to append, before the Ledger gives it a place.
_Avoid_: Line, draft, event data; `Line` (the retired app's name)

**Entry name**:
A fixed word a package picks to tell one kind of its entries from another, used to build one entry id from another.
_Avoid_: Kind (the text before an id's first `:`), label

**Entry type**:
The open text a writer picks to say what kind of entry it is, such as `Requested`: the `type` of an entry, and the `types` a read filters by. It is
not a Tag (Shared names): a Tag is one name out of a fixed set that Effect writes, and an entry type is any non-empty text, so the Ledger keeps it and never
matches on it. A read that names no types fails as `EmptyTypes`.
_Avoid_: Tag, kind (as the field), discriminator; `_tag` (the retired app's name)

**Child id**:
An entry id built from an entry name and another entry id, the parent, so one act can append several entries.
_Avoid_: Derived id, sub-id, suffix

**Expected revision**:
The revision of a stream's head a writer read. An append that names it is kept only while the head is still there.
_Avoid_: Version, precondition, lock

**Revision conflict**:
The refusal of an append whose expected revision is not the head's any more.
_Avoid_: Clash, collision, stale write

**Incoming entry**:
An entry on its way in: the stream, id, type, body and metadata it will be kept with, before the Ledger gives it a
place. It is what an admission is asked about.
_Avoid_: Candidate (Delivery's word), draft, pending entry, proposal

**Refusal** and **failure**:
An error that says the Ledger will not keep an entry, and one that says it could not answer at all.
_Avoid_: Rejection, fault, outage; `Appended`'s `refused` and its reasons (the retired app's names: `bad_line` is a bad
entry, `id_reused` and `too_big` keep their meaning, `quota` is an admission's refusal)

**Database**:
A synchronous SQLite as the SQLite ledger reaches it: one call that runs a statement and answers its rows at once, and
one that runs a body as one transaction. The app owns it and its file; the ledger never opens or closes one.
_Avoid_: Sql (today's name), connection, driver, store, port

**Ledger object**:
The Durable Object the Ledger runs in on Cloudflare, apart from every program: it keeps the log in its own SQLite, runs
every transaction and admission, and answers other objects only with data. The package gives its class, `LedgerObject`,
which an app extends, exports and binds.
_Avoid_: Referee (today's name), project object, store object, ledger class (say Ledger object; the class is
`LedgerObject`'s)

**Log name**:
Which log a connection to the app reads and appends to: `app`, the app's own log, or `spans`, the span log. The connection
names it once, when it opens.
_Avoid_: Channel, database, store, target

**Command's half** and **app's half**:
The two ends of the remote ledger over a connection. The command's half gives a remote ledger to code that runs away from
the app, and the app's half answers it beside the app's Ledger.
_Avoid_: Client and server (the stub's _Avoid_ line already rules out client), proxy, far ledger

**Page**:
What a read, or a list, takes from storage at once: at most a page size of entries after a revision, or of names, and
where the next page starts. A plain read or a list takes one page each time its caller pulls, and gives the log as it
stood at its first page. A step's read answers one page, with the revision to read after next, or none at the stream's
end; a page may hold no entry of the types asked for and still have a next.
_Avoid_: Batch (OpenTelemetry's `messaging.batch.message_count` counts the whole read), chunk (Effect's word for what a
stream pulls), window, slice, continuation, cursor (the next page starts after a plain revision)

**Page size**:
The most entries, or names, one page holds. It follows from the entry size limit; a step may ask for fewer, never more.
_Avoid_: Batch size, chunk size, max count

**Stub**:
What another object holds to reach the Ledger object: a remote ledger over the object call, which checks each call before
it sends it and each answer before its caller sees it.
_Avoid_: Proxy, client, handle, connection (Transport's)

**Parked wait**:
A wait the Ledger object keeps as one row, with nothing running, until its stream grows past `after`. The other form is
**ready**: the stream is already past, and the wait answers at once. Both are Cloudflare's words; a caller of `wait` sees
neither.
_Avoid_: Ring (today's name), subscription, waiter, long poll, pending wait

**Reader**:
The object a parked wait's wake goes to, named by its object name.
_Avoid_: To (today's column), subscriber, listener, waiter, client

**Wake**:
The hint the Ledger object sends a reader once, after an entry past its parked wait is kept. It promises nothing: the
reader asks again, and a lost wake is caught by its recheck. Over a connection, a wake is a frame, `Wake { stream,
revision }`, and the command's half asks again under the same call.
_Avoid_: Ring, notification, signal, event, message (Program's)

**Waker**:
What the app gives the Ledger object to send a wake to a reader's object.
_Avoid_: Doorbell (today's name), notifier, bell, dispatcher

**Connection's reader**:
The reader a connection's far waits park under, `@kalfa/ledger/connection/<id>`, one for each connection the Ledger
object holds. A wake for it is pushed to that connection. Its rows go when the connection ends, and no program's reader
may take the prefix.
_Avoid_: Session, socket reader, client reader

**Sign-in check**:
What the app gives the Ledger object's class to let a connection in (`SignIn` in the code): a challenge for each
connection, and a check of the hello's proof against the Ledger it runs beside. Signing in is Identity's word for the
act, a client proving its key; this is the value the class runs it with.
_Avoid_: Sign-in (Identity's act), auth, login, handshake (Transport's hello is the frame), session

**Recheck**:
How long a reader's wait goes with no wake before it asks the Ledger again.
_Avoid_: Turn (avoided for transactions), poll interval, heartbeat, timeout (the caller's own)

## The retired app's fields that are other contexts' slots

The retired app's line kept these as fields of its own. Here each one is a slot another context stamps, and the Ledger reads none
of them.

- `by` is the sender (Identity), and `for` is who it acts for (Identity).
- `sentAt` is the writer's clock (Program), and `parent` is the reply link (Program).
- `traceId` is the trace stamp (Telemetry), and `build` is the build stamp (Telemetry).
- `seen` has no word: it is dropped. A writer that may write only while a stream holds what it read uses a transaction,
  or an append with an expected revision.
- `Quotas` is Program's quota, which reaches the Ledger as one admission.
- `coordination` has no word: it is a folder that passes on names from Identity, Transport, Program and Telemetry.
