# Plan: the gateway pushes a frame to open sockets outside a handler (ticket 3223)

This is a kalfa package, `kalfa/transport`: not `next/`, not today's version. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/3223, so the pull request says `Closes #3223`. Every path is checked
against `origin/main` at `20afb8709`, after 3222 merged in https://github.com/kamp-us/tea-fabrika/pull/3251. Installed:
effect 4.1.3, `@cloudflare/workers-types` 5.20261027.1, `@alchemy.run/cloudflare` and `alchemy` 2.0.0-beta.85 (dev only).

The decided design: [3184's answer](https://github.com/kamp-us/tea-fabrika/issues/3184#issuecomment-7402455700) item 1
(push to open pages, with `getWebSockets` and tags), [3187's answer](https://github.com/kamp-us/tea-fabrika/issues/3187#issuecomment-7403487946)
items 3 and 4 (the gateway ships as functions a plain class calls; laws on Alchemy async test workers binding a plain
class), decision 0110, and [3190's answer](https://github.com/kamp-us/tea-fabrika/issues/3190#issuecomment-7404670032)
(the Ledger's object pushes `shown` and `refused` entries; a `refused` entry goes only to the page that pressed). The
research behind 3184 already asked the open shape: "how a connection is found again: by tag, by `ConnectionId`, or
both" (`.kalfa/research/effect-socket-durable-object.md:152-155`).

**Calls under 80%, taken as leans (doubt first):**

- **Push to one connection by its id ships here too, as slice 2 (70%).** The ticket's criteria name tags only. 3190
  item 4 needs a push to the one page that pressed, and the research above names both. The gateway tags each socket
  with its own id at accept, as Cloudflare's partyserver does. The tag space must be split now either way (see the
  next call), so the id costs one tag slot and about 15 lines. The doubt: it is scope past the ticket's list, and
  another lane works on this package. If the lead cuts slice 2, slice 1 still reserves the slot, so adding it later
  breaks nothing.
- **The gateway owns the platform's tag space: app tags are stored as `t:<tag>`, the id as `c:<id>` (75%).** Without
  the split, an app tag that equals some connection's id reaches that connection, and an app's own socket tagged
  `log` sits in the same space as the gateway's. With it, an app tag is at most 254 bytes and an app gives at most 9
  (the platform's 10, less the id). The doubt: `ctx.getTags(ws)` on a gateway socket shows the prefixed form, which
  an app reading tags itself must know. The README says so.
- **`push` writes the trace of its own `transport.push` span into the frame (75%).** The frame is the same notification
  `Transport.encode` writes (method `value`), so a page reads it with `Transport.decode` or `decodeTraced` on the stream
  it already has. Carrying the trace lets a page's render link to the ledger write that caused it (decision on
  recording wide). The doubt: no reader of that trace exists yet; it costs nothing to carry.
- **The `transport.push` span records counts and the target's kind, never the tag text or the value (75%).** A tag
  is the app's word and may hold a person's key (libfabrika tags sockets with a key:
  `next/packages/libfabrika/src/cloudflare/connection.ts`, `fetch`). The doubt: a tag like `pane:board` would help a
  reader; an app can annotate its own parent span.

```text
The whole idea.
  Today:  Gateway can send only inside a handler (connection.send). Hibernation.upgrade accepts with no tags, and
          nothing lists the object's sockets.
  After:  gateway.upgrade({ tags: [Tag.make("pane:board")] })        accepts with ["c:<id>", "t:pane:board"]
          gateway.push(Target.cases.tag.make({ tag }), Shown, entry) from fetch, an alarm or an RPC method:
            encode once -> hibernation.find("t:pane:board") (ctx.getWebSockets, read from the platform on every call)
            -> for each socket: a gateway connection, not closing (and, for an id target, that id) -> send.
          A socket that is not the gateway's, or is closing, is skipped. A send that throws is dropped; the rest
          still get the frame. push takes no connection's lock, so a slow frame handler never holds it up.
```

## How others do it

- **Cloudflare's platform** gives the parts: `ctx.acceptWebSocket(ws, tags)` and `ctx.getWebSockets(tag?)`
  ([state API](https://developers.cloudflare.com/durable-objects/api/state/), installed types
  `@cloudflare/workers-types/index.ts:700-709`). workerd's own source sets the limits: at most 10 **distinct** tags
  (duplicates are ignored, but only before the 10th distinct: the count is checked before each entry, so any entry
  after the 10th distinct throws, a repeat too, as the workerd run of M7 showed), each at most 256 bytes, since `kj::String::size()` counts UTF-8 bytes, though the message
  says "characters" (`cloudflare/workerd` `src/workerd/api/actor-state.c++:1302-1336`, constants in
  `actor-state.h:883-884`). `getWebSockets` returns every socket still in the hibernation manager, so a socket stays
  listed until its close or error event has run (`src/workerd/io/legacy-hibernation-manager.c++:231-249`, and the drop
  in `handleSocketTermination`, `:465-505`). So a listed socket may already be closing.
- **Cloudflare's partyserver** (the Agents SDK's base) is the closest prior art
  (`cloudflare/partykit` `packages/partyserver/src/connection.ts`): `prepareTags` puts the connection's id first and
  allows 9 more, nonempty, at most 256 (JS length); `getConnection(id)` looks up `getWebSockets(id)` and then keeps only
  sockets whose attachment's id equals it; `getConnections(tag)` and `broadcast(msg, without)`
  (`packages/partyserver/src/index.ts:1122-1131`) return nothing. Kalfa takes the id tag, the second check on the
  attachment, and the void return. It does not take the shared tag space (an app tag equal to an id reaches that
  connection there).
- **Erlang/OTP and Phoenix:** `Phoenix.Endpoint.broadcast(topic, event, msg)` and `Phoenix.PubSub.broadcast` return
  `:ok`; a topic is chosen when a socket joins. OTP's `pg` groups (`pg:get_members(Group)` then send to each) are the
  same shape: membership set at join, a send to each member found at send time, no answer. Tags are the platform's
  groups, set at accept.
- **Discord's gateway** sends a dispatch to every session subscribed to a guild, chosen at identify. Same shape: who
  gets it is decided when the socket opens, not when it is sent.
- **Our own prior art:** `next/packages/libfabrika/src/cloudflare/connection.ts` accepts with `[session, tab, key]`,
  and `ring`, `probe` and `notify` loop over `ctx.getWebSockets(tag?)`, read each attachment and send. It runs only
  from RPC methods, outside any socket event: the shape this ticket gives the gateway.
- **Our own pattern:** a platform object meets our code in one place (`.kalfa/patterns/effect-platform-wrapped-once.md`).
  `Hibernation` is that place: `find(tag)` wraps `getWebSockets`, as `upgrade` wraps `acceptWebSocket`.

## The shape

### Connection.ts (product; two new schemas)

```ts
// Sketch.
const encoder = new TextEncoder();

/** Schema for a tag: a word the app gives a socket at upgrade, so a push can pick it. 1 to 254 bytes of UTF-8. */
export const Tag = Schema.String.check(
  Schema.makeFilter((tag: string) => {
    const bytes = encoder.encode(tag).length;
    return bytes >= 1 && bytes <= 254; // the platform's 256, less the gateway's `t:` prefix
  }),
).pipe(Schema.brand("@kalfa/transport/Tag"));
export type Tag = typeof Tag.Type;

/** Who a push goes to: every connection carrying a tag, or one connection by its id. */
export const Target = Schema.TaggedUnion({
  tag: { tag: Tag },
  connection: { id: ConnectionId }, // slice 2
});
export type Target = typeof Target.Type;
```

`Tag` sits beside `CloseCode` and `CloseReason`: the same kind of checked value, B1's sibling.

### Hibernation.ts (product; the seam grows by one call and one argument)

```ts
export class Hibernation extends Context.Service<
  Hibernation,
  {
    /** Accepts the socket of the request being handled, with the platform tags given (raw: the gateway has checked them). */
    readonly upgrade: (tags: ReadonlyArray<string>) => Effect.Effect<readonly [cf.Response, HeldSocket]>;
    /** Every socket the platform holds for this object with the raw tag given, read from the platform on every call. */
    readonly find: (tag: string) => Effect.Effect<ReadonlyArray<HeldSocket>>;
  }
>()("@kalfa/transport/cloudflare/Hibernation") {
  static readonly layer = (
    state: Pick<cf.DurableObjectState, "acceptWebSocket" | "getWebSockets">,
  ): Layer.Layer<Hibernation> => /* upgrade: acceptWebSocket(pair[1], [...tags]); find: Effect.sync(() => state.getWebSockets(tag)) */;
}
```

`Hibernation` speaks the platform's rules and raw strings. `Gateway` owns kalfa's rules (the prefixes, the 9, the
254). A refused tag list throws in `acceptWebSocket`, so `upgrade` dies, as a refused socket does today. `find` has
no span of its own: `transport.push` covers it.

### Gateway.ts (product)

```ts
export class Gateway extends Context.Service<Gateway, {
  readonly upgrade: (options?: {
    readonly traceFrames?: boolean;
    /** At most 9 distinct; duplicates count once. Set here, once: the platform cannot change a socket's tags later. */
    readonly tags?: ReadonlyArray<Tag>;
  }) => Effect.Effect<cf.Response>;
  /** Sends one value, as one frame, to every open connection the target picks, from anywhere the class runs. */
  readonly push: <S extends Schema.Top>(
    to: Target,
    schema: S,
    value: S["Type"],
  ) => Effect.Effect<void, FormatError, S["EncodingServices"]>;
  readonly webSocketMessage: ...; // unchanged
  readonly webSocketClose: ...;   // unchanged
  readonly webSocketError: ...;   // unchanged
}>()("@kalfa/transport/cloudflare/Gateway") {}
```

- **`upgrade`**: `Options` gains `tags: Schema.optionalKey(Schema.Array(Tag))` and a check that the distinct count is
  at most 9; a list that fails dies before any socket is accepted, as a bad `traceFrames` does (G12's cast class).
  The platform tags are `[c:<id>, ...distinct(tags).map(t => "t:" + t)]`, id first. Slice 1 writes `c:<id>` too, so
  slice 2 changes no socket's tags.
- **`push`**, in one `transport.push` span:
  1. `Target` is decoded when it runs; a value a cast lets through dies (the same rule as `Options`).
  2. The value is written once, through the captured `Format`, by `Message.send("value")(schema)` with the span's
     own trace (Hello's `currentTrace` shape, `src/Hello.ts:119-128`). A refusal fails with `FormatError` of `value`,
     and no socket is touched.
  3. `hibernation.find("t:" + tag)` or `find("c:" + id)`.
  4. For each socket, in the order the platform gives: `attach(socket)`, `Held.read`. A read that fails (a socket the
     gateway did not accept, or one another part of the class rewrote) is **skipped**: never closed, unlike G10's
     message, since no event of that socket came. `isClosing(state)` is **skipped**. For a `connection` target,
     `state.id !== id` is **skipped**. Otherwise `socket.send(frame)`; a defect there is **dropped**, and the loop goes
     on.
  5. Span attributes: `kalfa.transport.push.to` (`tag` or `connection`), `.found`, `.sent`, `.skipped`, `.dropped`.
     Never the tag, the id or the value.
- `push` takes **no lock**. `lockFor(id).withPermits(1)` would make a push wait for a held frame handler, and it would
  never return for a push started from inside that handler's own effect. A send is one synchronous platform call, so
  frames of one socket still go out in call order.
- Nothing is kept in memory for `push`: `find` asks the platform on every call, so a push after a sleep finds every
  socket.

### MemoryGateway.ts (product, `/cloudflare/memory`; the stand-in keeps the new rules)

- `Accepted` gains `tags: ReadonlySet<string>`. `make` keeps one `Set<Accepted>` in its own scope, outside the wake,
  so it lives through `sleep`.
- Accepting checks the platform's rule from workerd's source: more than 10 distinct tags, or one over 256 bytes of
  UTF-8, throws `Error`, and nothing is accepted (proved equal to workerd by M7).
- `find(tag)` gives `held(accepted)` for each accepted socket with the tag, in accept order.
- A socket leaves the set after its close event or error event has run (`Effect.ensuring` on that event), as workerd
  drops it in `handleSocketTermination`. A socket the server closed stays listed until then.
- `connect(options)` takes the gateway's own options type (`Parameters<Gateway["Service"]["upgrade"]>[0]`), tags
  included.
- New: `accept(tags: ReadonlyArray<string>)`, a socket the class accepts itself with raw platform tags; `stranger` stays
  and is `accept([])`, so its 20 call sites do not change.
- New: `call(use: (gateway: Gateway["Service"]) => Effect.Effect<A, E, R>)`, a call the class makes of its gateway
  outside any socket event (an alarm, an RPC method or a plain `fetch`), in the current wake, built again after a
  sleep.

### An app's class (README; not product code)

```ts
export class Board extends DurableObject<Env> {
  readonly gateway = ManagedRuntime.make(
    handlers.pipe(Layer.provide([Hibernation.layer(this.ctx), Format.layerJsonRpc])),
  );

  fetch(request: Request) {
    const pane = Tag.make(`pane:${paneOf(request)}`); // the app routes and checks the request first
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade({ tags: [pane] })));
  }

  // Called by the ledger's waker when a pane's output stream grows: no socket event is running.
  shown(pane: string, entry: typeof Shown.Type) {
    return this.gateway.runPromise(
      Gateway.use((gateway) =>
        gateway.push(Target.cases.tag.make({ tag: Tag.make(`pane:${pane}`) }), Shown, entry),
      ),
    );
  }
  // the four socket slots as today
}
```

## One value traced

A board page opens, the object sleeps, and an alarm's ledger write pushes the new `shown` entry.

1. The page opens `wss://…/acme/board`. The class's `fetch` routes it and calls `gateway.upgrade({ tags: ["pane:board"] })`.
2. `upgrade` decodes the options (one tag, 10 bytes, distinct count 1), makes id `3f2c…`, and runs
   `hibernation.upgrade(["c:3f2c…", "t:pane:board"])`: `new WebSocketPair()`, `ctx.acceptWebSocket(pair[1], tags)`.
   It writes `State { id, traceFrames: true, closing: false, frames: 0 }` and runs `open`. A second page connects the
   same way; a third connection's handler later calls `connection.close()`, so its state reads `closing: true` while
   its close event is still to come.
3. Twelve idle seconds pass; workerd drops the instance and its runtime.
4. An alarm fires. The class appends the entry and calls `shown("board", entry)`. A new runtime builds the Layer.
5. `push` opens `transport.push`, decodes the target, and writes the entry once:
   `{"jsonrpc":"2.0","method":"value","params":{"value":{…},"_meta":{"traceparent":"00-<trace>-<push span>-01"}}}`.
6. `find("t:pane:board")` asks `ctx.getWebSockets`, which gives three sockets: the two open pages and the closing one.
7. Page one: `State` reads, not closing, `send`. Page two: the same. The third: `closing: true`, skipped.
8. The span ends with `to: tag, found: 3, sent: 2, skipped: 1, dropped: 0`. Each page's stream runs
   `Transport.decodeTraced(Shown)` and draws the entry, its render span a child of the push.

## Laws

Every law runs on the stand-in on every pull request. U1 to U6 and M7 also run on real workerd, in CI only, in the two
integration files that already deploy the gateway workers (no new deploy, so CI pays for no new build). No stand-in can
replace them: their point is that the stand-in's `find`, its tag limits and its drop timing are workerd's.

| Law                 | Kind                                                   | File                                         | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                        | Inputs                | Plant (the wrong product code that turns it red)                                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B2                  | property                                               | `cloudflare/Gateway.test.ts` (beside B1)     | `Tag` takes 1 to 254 bytes of UTF-8 and refuses 0 and 255 or more, counted in bytes for characters of one to four bytes                                                                                                                                                                                                                                                                                                                              | (t)                   | Count characters, not bytes (the 128 two-byte characters, 256 bytes, pass: red); allow 256 (the 255-byte class passes: red); allow the empty tag                                                                                                                                                                                                                                                              |
| U1                  | property, both worlds                                  | `PushLaws.test-support.ts`                   | From outside any event, a push to a tag reaches every open gateway connection carrying it exactly once, as one frame that `Transport.decode(schema)` reads back equal; connections without it, and a socket the class accepted itself with the same platform tag `t:<tag>`, get nothing; no socket is closed; nothing is refused                                                                                                                     | (p1), (p2), (p3), (a) | `find(tag)` without the `t:` prefix (p1 red); send to every listed socket without reading `State` (the stranger of (p3) gets the frame: red); close a socket whose state cannot be read, as G10 does (p3's stranger is closed: red); send once per tag entry, not per socket (p1's duplicate-tag connection gets two frames: red)                                                                             |
| U2                  | property, both worlds                                  | `PushLaws.test-support.ts`                   | A push after the object slept reaches every tagged connection opened before the sleep                                                                                                                                                                                                                                                                                                                                                                | (p4)                  | Keep the sockets `upgrade` accepted in a `Map` in `serve`'s memory and push to those, never calling `find` (after the sleep none is found: red)                                                                                                                                                                                                                                                               |
| U3                  | property, both worlds                                  | `PushLaws.test-support.ts`                   | A push while a frame handler of the same connection is held (fixture `hold`) reaches the client before that handler's reply, and the handler then runs to its end                                                                                                                                                                                                                                                                                    | (p5)                  | Run each send under `lockFor(state.id).withPermits(1)` (the frame comes after the release: red, or the law times out)                                                                                                                                                                                                                                                                                         |
| U4                  | property, both worlds; the fault classes stand-in only | `PushLaws.test-support.ts`                   | A connection closed by its handler, a connection whose closing mark could not be written, and a socket whose `send` throws never fail or kill the push; every other tagged connection still gets the frame; the span counts the first two as skipped and the third as dropped                                                                                                                                                                        | (p6), (p7), (p8)      | Drop the `isClosing` check (p6: the span's `sent` counts it and `skipped` is short; p7 likewise, since only the `unmarked` set knows); call `send` without catching its defect (p8: push dies, and connections after it get nothing)                                                                                                                                                                          |
| U5                  | property, both worlds                                  | `PushLaws.test-support.ts`                   | A value the schema refuses fails `push` with `FormatError` of `value`, and no client gets a frame                                                                                                                                                                                                                                                                                                                                                    | (p9)                  | Swallow the refusal and succeed with nothing sent (the `FormatError` check red); map the refusal to a defect (the typed failure check red); on a refusal, send the value through `JSON.stringify` instead (a client gets a frame: red)                                                                                                                                                                        |
| U6                  | property, both worlds                                  | `PushLaws.test-support.ts`                   | `upgrade` takes 0 to 9 distinct tags of up to 254 bytes, duplicates counted once, and each is reachable by a push; on the stand-in only (cast): 10 distinct, a 255-byte tag, an empty tag and a tag that is no string each die at `upgrade` with no socket accepted                                                                                                                                                                                  | (t), (u)              | Allow 10 app tags (with the id that is 11: workerd and the stand-in throw, so the 10-tag class dies on accept, not at the check, and "no socket accepted" fails on the stand-in); count raw entries, not distinct ones (9 distinct with repeats dies: red); drop the prefix length from the limit (a 255-byte tag reaches the platform as 257 bytes and dies inside `acceptWebSocket`, after `upgrade` began) |
| U7                  | property                                               | `PushLaws.test-support.ts`, stand-in         | The `transport.push` span: one per push, a child of the caller's span, with `to`, `found`, `sent`, `skipped`, `dropped` as the law counted them; failed for (p9); no attribute, event or log line holds the tag, the id or any text of the value; the pushed frame's trace is that span                                                                                                                                                              | (p1) to (p9)          | Put the tag in an attribute (the leak check red); write the caller's trace into the frame, not the push span's (the trace check red); count a skipped socket as sent                                                                                                                                                                                                                                          |
| U8 (slice 2)        | property, both worlds; the forged class stand-in only  | `PushLaws.test-support.ts`                   | A push to a connection's id reaches that connection only; an app tag equal to another connection's id never reaches that other connection, and a push to that tag reaches the app-tagged one only; an id that is closed or never existed reaches no one and succeeds; a socket the class accepted itself with platform tag `c:<id>`, bare or holding a `State` with another id, gets nothing                                                         | (c)                   | One shared prefix (or none) for app tags and ids (the app tag equal to an id reaches both: red); drop the `state.id === id` check (the forged-state socket of (c) gets the frame: red)                                                                                                                                                                                                                        |
| M7                  | property, both worlds                                  | `PlatformLaws.test-support.ts` (raw gateway) | The platform's tag rules, which the stand-in copies: a socket accepted with raw tags is listed by `find` for each of them, once, on every wake; 10 distinct tags of 256 bytes are taken, and 12 entries with 10 distinct; an 11th distinct tag, or a tag of 257 bytes (and 129 characters of two bytes, which is 129 characters but 258 bytes) throws at accept and no socket is accepted; a socket is no longer listed once its close event has run | (m)                   | In the stand-in: count raw entries, not distinct ones (12 with 10 distinct throws: red on the stand-in, green on workerd); count characters (the 129 two-byte characters pass: red on the stand-in only, so workerd keeps it honest); never remove a closed socket (red); keep the list inside the wake (gone after `sleep`: red)                                                                             |
| D11                 | type                                                   | `cloudflare/Gateway.types.test.ts`           | `push` takes a `Target`, a schema and that schema's `Type`, and gives `Effect<void, FormatError, S["EncodingServices"]>`; a plain string is no `Target` and no `Tag`; `upgrade` takes `tags: ReadonlyArray<Tag>` and refuses `string[]`; `Hibernation.layer` takes `Pick<DurableObjectState, "acceptWebSocket" \| "getWebSockets">`, and a plain class's `this.ctx` fits                                                                             | none: types           | Type `push`'s value as `unknown` (the wrong-value line compiles: red); take `string` tags in `upgrade`; ask `Hibernation.layer` for the whole `DurableObjectState` (the `Pick` line fails)                                                                                                                                                                                                                    |
| D4a (amended)       | type                                                   | same file                                    | As today, with `Hibernation.layer(state)` on the widened `Pick`                                                                                                                                                                                                                                                                                                                                                                                      | none                  | as today                                                                                                                                                                                                                                                                                                                                                                                                      |
| P3 (amended)        | scenario                                               | `src/Package.test.ts`                        | `/cloudflare` gives exactly `CloseCode`, `CloseReason`, `ConnectionId`, `Gateway`, `Hibernation`, `NoteError`, `Tag`, `Target`, `serve`; `/cloudflare/memory` gives `make`                                                                                                                                                                                                                                                                           | the files at head     | Export `AttachmentError` or forget `Target`                                                                                                                                                                                                                                                                                                                                                                   |
| G1 to G16, M1 to M6 | unchanged                                              |                                              | Run as today; `upgrade` with no tags gives the socket only its `c:<id>` tag                                                                                                                                                                                                                                                                                                                                                                          |                       |                                                                                                                                                                                                                                                                                                                                                                                                               |

U1 to U6 run on workerd with these classes: (p1) to (p6), (p9), (t) at its edges and (m). (p7), (p8), U6's cast
classes and U8's forged socket need the stand-in's faults; workerd gives no way to make them, as with G15 today. U4's
span counts are read on the stand-in only; on workerd U4 checks delivery alone.

## Generators

All built on `../Transport.test-support.ts` (`word`, `between`, `wellFormedText`, `pick`), which this ticket does not
edit. Each law makes, from each draw, one input for every class it names.

- **(t)** a tag: a `word`; one of exactly 254 bytes built from characters of one, two, three and four bytes; one of 127
  two-byte characters (254 bytes); refused: 255 bytes, 128 two-byte characters (256 bytes, 128 characters), the empty
  string. A tag list of 0 to 9 distinct tags with 0 to 3 repeats mixed in.
- **(u)** options a cast lets through: 10 distinct tags; a tag of 255 bytes; an empty tag; a number in `tags`.
- **(a)** a pushed value: `Schema.Struct({ n: Schema.Int, text: Schema.String })` with `n` from `between` and `text`
  from `wellFormedText`.
- **(p1)** 1 to 4 open connections carrying the target tag, one of them with it listed twice and with 1 to 3 other tags.
- **(p2)** 1 to 3 open connections with other tags or none.
- **(p3)** a socket the class accepted itself (`accept(["t:" + tag])`), with no attachment: passes `find`, reaches the
  `State` read.
- **(p4)** (p1) and (p2), then a sleep, then the push.
- **(p5)** a tagged connection whose frame handler is held by `hold`, released by a second connection after the push.
- **(p6)** a tagged connection whose handler ran `close`: passes `find` (still listed until its close event), reaches
  the closing check.
- **(p7)** stand-in fault `closing mark` on a tagged connection's handler `close`: passes `find` and the `State` read
  (the mark was never written), reaches the `unmarked` check.
- **(p8)** a new stand-in fault, `send`: the next raw `send` of one tagged connection throws. Passes every check,
  reaches the dropped path.
- **(p9)** a value `Schema.Int` refuses (`n + 0.5`), with (p1)'s connections open.
- **(c)** (slice 2) two connections A and B; A's app tag is B's id; a push to B's id, to A's tag, to a closed id and to
  a fresh UUID; a socket the class accepted itself with `c:<B's id>`, once with no attachment and once (stand-in,
  `tamper`) holding a `State` whose id is a third id: passes `find` and the `State` read, reaches the id check.
- **(m)** raw tag lists for the raw gateway: 1 to 10 distinct `word`s; 10 distinct tags of 256 bytes from one- to
  four-byte characters; 12 entries with 10 distinct; refused: 11 distinct; 257 bytes; 129 two-byte characters.

## The test worlds

- `GatewayLaws.test-support.ts`'s `World` gains `open(options)` with tags (the option type widens),
  `accept(tags)` and `push(to, value)` returning `"ok" | FormatError["reason"]`. `memoryWorld` builds them on
  `make`'s new `accept` and `call`, and adds the `send` fault by wrapping `Hibernation.find` in the Layer it passes to
  `make`.
- `gateway-worker.test-support.ts` (workerd) gains two routes: `stranger?tags=<json>` accepts with those raw tags
  after its role, and a plain `GET /<object>/push?to=<json>&value=<json>` runs `gateway.push` from `fetch`, outside
  any socket event, and answers its outcome as text. `platform-wire.test-support.ts`'s `Role` gains `push`. `main`'s
  query options gain `tags`.
- The raw gateway (`platform-gateway.test-support.ts`) reads raw `tags` from its options and passes them to
  `hibernation.upgrade`, and gains one command, `find: { tag }`, answering how many sockets `find` gave and whether this
  socket is one of them.
- New `push-wire.test-support.ts` holds the pushed value's schema and the push route's words, so the Worker bundles
  them and `gateway-wire.test-support.ts` (which ticket 2068's lane may touch) stays as it is.
- `GatewayLaws.integration.test.ts` calls `pushLaws` beside `gatewayLaws`, on the same deploy; each law that sleeps
  sleeps once, as today.

## Files

| File                                                                     | Change                                                                                                                | Product lines expected |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/transport/src/cloudflare/Connection.ts`                           | `Tag`, `Target`                                                                                                       | about 30               |
| `kalfa/transport/src/cloudflare/Hibernation.ts`                          | `upgrade(tags)`, `find(tag)`, the widened `Pick`                                                                      | about 15 changed       |
| `kalfa/transport/src/cloudflare/Gateway.ts`                              | `tags` option, the prefixes, `push`                                                                                   | about 70               |
| `kalfa/transport/src/cloudflare/MemoryGateway.ts`                        | tags, the held set, the limits, `find`, `accept`, `call`                                                              | about 60               |
| `kalfa/transport/src/cloudflare/index.ts`                                | export `Tag`, `Target` with doc comments                                                                              | about 12               |
| `kalfa/transport/README.md`                                              | "Pushing to open connections": the class above, the 9-tag and 254-byte rules, the `t:`/`c:` forms `ctx.getTags` shows | about 35               |
| `kalfa/transport/GLOSSARY.md`                                            | **Tag**, **Push**                                                                                                     | 6                      |
| `.changeset/kalfa-transport-gateway-push.md`                             | `"@kalfa/transport": minor`, one paragraph                                                                            | 0 (note)               |
| `kalfa/transport/src/cloudflare/PushLaws.test-support.ts`                | new: U1 to U8                                                                                                         | 0                      |
| `kalfa/transport/src/cloudflare/Push.test.ts`                            | new: the suite on the stand-in                                                                                        | 0                      |
| `kalfa/transport/src/cloudflare/push-wire.test-support.ts`               | new: the pushed value, the route's words                                                                              | 0                      |
| `kalfa/transport/src/cloudflare/GatewayLaws.test-support.ts`             | `World`: tags, `accept`, `push`; the `send` fault                                                                     | 0                      |
| `kalfa/transport/src/cloudflare/GatewayLaws.integration.test.ts`         | the workerd world's `accept` and `push`; runs `pushLaws`                                                              | 0                      |
| `kalfa/transport/src/cloudflare/gateway-worker.test-support.ts`          | `push` route, stranger tags, `tags` in `main`'s options                                                               | 0                      |
| `kalfa/transport/src/cloudflare/platform-wire.test-support.ts`           | `Role` gains `push`                                                                                                   | 0                      |
| `kalfa/transport/src/cloudflare/PlatformLaws.test-support.ts`            | M7                                                                                                                    | 0                      |
| `kalfa/transport/src/cloudflare/platform-gateway.test-support.ts`        | raw tags at upgrade, `find` command                                                                                   | 0                      |
| `kalfa/transport/src/cloudflare/platform-gate-wire.test-support.ts`      | `find` command                                                                                                        | 0                      |
| `kalfa/transport/src/cloudflare/platform-gateway-worker.test-support.ts` | `tags` in the upgrade options it reads                                                                                | 0                      |
| `kalfa/transport/src/cloudflare/Gateway.test.ts`                         | B2                                                                                                                    | 0                      |
| `kalfa/transport/src/cloudflare/Gateway.types.test.ts`                   | D11, D4a's `Pick`                                                                                                     | 0                      |
| `kalfa/transport/src/Package.test.ts`                                    | P3's list                                                                                                             | 0                      |

Every file but `Package.test.ts`, the README, the glossary and the note is under `kalfa/transport/src/cloudflare/`.
The other lane on this package (ticket 2068, the hello) works in `Connect.ts`, `Hello.ts` and their tests; the likely
shared files are `gateway-fixture.test-support.ts` (this plan does not touch it) and the README (a new section, so a
text merge).

## Size

One pull request, about 220 product lines and 700 test lines, 5 to 7 agent hours.

1. **Push to a tag.** `Tag`, `Target` with its `tag` case only, `Hibernation`, `Gateway`, `MemoryGateway`, the index,
   B2, U1 to U7, M7, D11, D4a, P3, the test worlds and both workerd workers. It lands whole: the workers call
   `Hibernation.layer`, and the seam's new argument reaches every caller in one change. It writes `c:<id>` and keeps
   the 9-tag cap, so slice 2 changes no stored shape. The lead's proof run takes `GatewayLaws.integration.test.ts` and
   `PlatformLaws.integration.test.ts` through `gh workflow run scheduled.yaml --ref umut/t3223-gateway-push`.
2. **Push to one connection.** `Target`'s `connection` case, the id check, U8. About 15 product lines. Lands whole after
   slice 1, or is cut without changing slice 1.
3. **The words.** README section, the glossary entries, the Changesets note.

## Glossary

**Tag**:
A word the app gives a connection when the gateway accepts it, so a push can pick that connection later; set once,
never changed, at most 9 for one connection.
_Avoid_: topic, room, channel, group, label

**Push**:
The gateway sending one value, as one frame, to the open connections a tag or an id picks, from outside any handler.
_Avoid_: broadcast, publish, notify, fan-out

## Unresolved questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or costs money. For the lead, each with
my lean:

- Ship push-by-id (slice 2) here? Lean yes, 70%.
- Split tag space `t:`/`c:`, app tags capped at 9 and 254 bytes? Lean yes, 75%.
- Pushed frame carries the push span's trace? Lean yes, 75%.
- Tag text kept out of the span? Lean yes, 75%.
- Workerd's tag limit counts bytes, read from its source; M7 proves it. If M7 shows characters on workerd, the stand-in
  and B2 follow workerd and the 254 becomes characters. Lean bytes, 85%.

## Findings

- **Ticket 2069 (ping, keepalive) will widen `Hibernation.layer`'s `Pick` again**, with `setWebSocketAutoResponse`.
  Nothing wrong; whichever lands second takes the other's `Pick` and D4a line, a one-line merge.
- **workerd says "characters" and counts bytes.** Its error text reads "max tag length (256 characters)" while
  `tag->size()` is the UTF-8 byte count (`src/workerd/api/actor-state.c++:1322-1323`); Cloudflare's docs say 256
  characters too, and partyserver checks JS `length`. So partyserver lets through a 129-character tag of two-byte
  characters that workerd refuses. An upstream report needs a workerd run to prove it; M7's first CI run is that proof,
  and the report can follow it.
