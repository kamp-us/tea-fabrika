# Plan: ping, and a stalled socket fails (ticket 2069)

This is a kalfa package, `kalfa/transport`, plus one new dependency on `@kalfa/config`: not `next/`, not today's
version. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2069, so the pull request says `Closes #2069`.
Every path is checked against `origin/main` at `5b71bcb27`, after 2068 (https://github.com/kamp-us/tea-fabrika/pull/3262)
and 3222 (https://github.com/kamp-us/tea-fabrika/pull/3251) merged. Installed: effect 4.1.3,
`@effect/platform-browser` 4.1.3 (catalog), `@cloudflare/workers-types` 5.20261027.1, Playwright 1.64.1 and rolldown
1.2.13 (catalog), `@alchemy.run/cloudflare` and `alchemy` 2.0.0-beta.85 (dev only).

The decided design:

- The parent, [Transport's protocol](https://github.com/kamp-us/tea-fabrika/issues/1767): "The client pings at the
  interval the gateway names in its answer; the interval is a setting. Cloudflare answers a ping without waking the
  object. A pong that has not come by the next ping fails the socket as `Stalled`, and the caller decides whether to
  connect again." Its sketch types `socket` as `Stream<Frame, E | SocketError | Stalled, R | Socket.Socket>`.
- [The owner's answer on `serve`](https://github.com/kamp-us/tea-fabrika/issues/1767#issuecomment-7084402755): an app
  can forget its challenge, and "`connect` failing as `Stalled` after a wait would cover the wrong one; whether
  `connect` has such a wait is the ping ticket's plan to say, as a setting."
- [3187's answer](https://github.com/kamp-us/tea-fabrika/issues/3187#issuecomment-7403487946), item 3: "The keepalive
  need 9 wants is native `ctx.setWebSocketAutoResponse`", set by kalfa's gateway, no Alchemy (decision 3196).
- Decision 0040: a ping is a frame, never a WebSocket-level ping, and CI gets a browser test once the protocol exists.

**Calls under 80%, taken as leans (doubt first):**

- **`connect`'s wait covers both frames it reads, the challenge and the answer, each with its own wait (65%).** The
  ticket names only the first frame. A gateway whose `frame` handler hangs leaves `connect` waiting for ever on the
  answer, and no ping runs yet to catch it. Each wait starts when that read starts, so a slow `make` (a person
  approving a passkey) never counts against it. The doubt: it is one more case than the ticket asks for. Cutting it is
  one line and one generator class.
- **The wait is a `Context.Reference` with a default, `ConnectWait`, not a new `connect` option (70%).** That is the
  repo's pattern for a limit (`.kalfa/patterns/effect-state-and-time.md`, "A limit is a `Context.Reference` with a
  default", after clanka's `TurnTimeout`). It also leaves all 15 `connect` call sites alone, three of them in
  `Transport.test-support.ts`, which sits at its lint cap of 2,247 lines. The doubt: the pattern is written for
  `next/` host code; a required option would be louder. The default lives once, as the text `"10 seconds"`, shared by
  the Reference and the setting.
- **The gateway does not answer a ping that reaches `webSocketMessage` (70%).** On workerd it cannot reach it: the
  platform answers every exact match, awake or asleep, before any event (workerd source below). It could only arrive
  if the app's class replaced the auto-response itself, and then the README's rule was broken. Answering it in the
  gateway would hide that and wake the object for every ping. The doubt: a 6-line fallback would make "the handler is
  never called for a ping" hold by our code, not only the platform's.
- **The stall and a stalled `connect` close with 4000 and the reason `Stalled` (75%),** as Transport's own refusals
  do today (`Hello.ts`, `REFUSED`). The far end is likely gone, but a gateway that is only slow learns why. The doubt:
  the glossary calls 4000 the refusal close code, and a stall is not a refusal. The glossary line grows to say so.
- **The browser test ships in this pull request, as its last slice (75%).** A runner exists (Playwright from Node,
  `*.visual.test.ts`, the `visual` leg of `scheduled.yaml`), so it costs one test file and three dev dependencies,
  about 2 agent hours, and touches no file the push lane (3223) touches. The doubt: it widens a lane kept narrow on
  purpose. If cut, slices 1 to 3 stand alone and the follow-up ticket is the V1 row below.

```text
The whole idea.
  Today:  connect reads the gateway's ping and returns it; nothing ever pings. connect waits for ever for a
          challenge that never comes.
  After:  The gateway's serve sets the object's auto-response to (ping frame, pong frame), both written by the Format.
          connected.socket pings every `ping` while a chain reads it, takes each pong out of the stream, and fails
          with Stalled when a ping's pong has not come by the next ping. connect fails with Stalled when the
          challenge or the answer has not come within ConnectWait (10 seconds unless the app says).
          @kalfa/transport/Settings declares transport.ping-interval ("30 seconds") and
          transport.connect-wait ("10 seconds").
```

## How others do it

- **Cloudflare.** `ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(request, response))` answers a
  matching message "without waking WebSockets in hibernation"; each string is at most 2,048 characters
  ([state API](https://developers.cloudflare.com/durable-objects/api/state/); installed types
  `@cloudflare/workers-types/index.ts:711-713`, `:820`). The docs do not say what happens while the object is awake, or
  for a binary message. workerd's source does: the read loop compares only a **text** message, by exact equality, and
  short-circuits it in both the awake and the hibernated branch, so `webSocketMessage` is never called for it; the pair
  lives in the hibernation manager, which outlives a sleep (`cloudflare/workerd`
  `src/workerd/io/legacy-hibernation-manager.c++:255-266` set, `:553-586` the compare, read on `main` today). G18 proves
  all three on real workerd.
- **Our own prior art.** `next/packages/libfabrika/src/cloudflare/connection.ts:396` sets
  `new WebSocketRequestResponsePair("ping", "pong")` beside `acceptWebSocket`; the client's machine counts only the text
  `pong` (`next/packages/libfabrika/src/client/WindowMachine.ts:1539`) and goes `stalled` when it misses
  (`:1302`). `next/apps/fabrika/e2e/client-protocol.test-support.ts:136` notes that a socket-level ping gets no `pong`
  text and the link stalls: the reason 0040 wants a frame.
- **Effect.** `RpcClient.makeProtocolSocket` (`effect/src/rpc/RpcClient.ts:1226-1260`, pinger `:1430-1460`) pings every
  `pingInterval` (5 seconds), and on a tick where the last ping is unanswered it fails the read with
  `SocketError(SocketReadError({ cause: Error("ping timeout") }))` (`:1354-1366`). Kalfa takes the same two moves: a
  forked pinger in the reader's scope, and the stall carried out of the socket as a `SocketReadError`'s cause. It does
  not take Effect's liveness rule ("any decoded frame counts"), since the decided text says a **pong** must come.
- **Erlang/OTP.** cowboy answers a WebSocket ping in the protocol layer and the handler never sees it, and its
  `idle_timeout` closes a silent connection; the handler only cleans up. Same split here: the platform answers, the
  app's `frame` never sees a ping.
- **Discord's gateway.** The server names `heartbeat_interval` in its Hello; the client heartbeats at it, and a
  heartbeat with no ACK before the next one means the connection is "zombied": the client closes it and decides to
  reconnect. That is this ticket's rule, word for word: the interval in the answer, one missed pong, the caller
  reconnects.

## The shape

### Core (`@kalfa/transport`)

```ts
// src/Ping.ts (new). Sketch.

/**
 * The gateway sent no pong by the next ping, or no challenge or answer within `ConnectWait`.
 * It says what never came, and nothing else.
 */
export class Stalled extends Schema.TaggedError<Stalled, { readonly brand: unique symbol }>()("Stalled", {
  waiting: Schema.Literals(["challenge", "answer", "pong"]),
}) {}

/** How long `connect` waits for each of the gateway's frames. 10 seconds unless the app provides its own. */
export class ConnectWait extends Context.Reference<Duration.Duration>("@kalfa/transport/ConnectWait", {
  defaultValue: () => Schema.decodeSync(Schema.DurationFromString)(CONNECT_WAIT),
}) {
  static readonly layer = (wait: Duration.Duration) => Layer.succeed(ConnectWait, wait);
}

/**
 * The ping and the pong, as the Format writes them: method `ping` and `pong`, value `null`, no trace.
 * Fixed text, so a platform can answer the ping by plain comparison.
 * JSON-RPC: {"jsonrpc":"2.0","method":"ping","params":{"value":null}}
 */
export const pingFrames: Effect.Effect<{ readonly ping: Frame; readonly pong: Frame }, never, Format>;
```

```ts
// src/internal/defaults.ts (new): the one place each default lives, as setting text.
export const CONNECT_WAIT = "10 seconds";
export const PING_INTERVAL = "30 seconds";
```

- `pingFrames` runs `message.send("ping")(Schema.Null)({ value: null, trace: Option.none() })` and the same for `pong`,
  with `Effect.orDie` (writing `null` never fails). No trace, ever: the auto-response compares text.
- `connect` (`Hello.ts`): each of its two reads runs under `Effect.timeoutOrElse` with `yield* ConnectWait`, failing
  `new Stalled({ waiting: "challenge" | "answer" })`. `isRefusal` gains `Stalled`, so the close is 4000 `Stalled`. Its
  error type gains `Stalled`. The failure ends the step's span (`transport.connect.challenge` or `.answer`), as other
  failures do. `connect` computes `pingFrames` and hands `{ interval: answer.ping, ping, pong }` to the connection.
- `internal/connection.ts`: `handOn` becomes `handOn(keepalive)`, built after the answer. When its reader is
  acquired it forks, in the reader's scope, a pinger: `Effect.repeat(Schedule.spaced(interval))` of one tick that fails
  the stall if the last ping is unanswered, else writes `ping` and marks it unanswered (the pattern's "a repeat is a
  Schedule"; the flag is owned by one fiber and the pull, so a `Ref`). On a stall it writes
  `CloseEvent(4000, "Stalled")` and completes a `Deferred`. `pull` takes each pong out of the batch (exact text
  after `text()`, so bytes of the pong count) and clears the mark; a batch of pongs only pulls again; `pull` races
  that `Deferred` and fails `SocketError({ reason: SocketReadError({ cause: Stalled({ waiting: "pong" }) }) })`, as
  Effect RPC carries its ping timeout. Scope end interrupts the pinger.
- `Transport.socket` (`Transport.ts`): one more `mapError`, inside `Stream.withSpan("transport.socket")`: a
  `SocketError` whose reason is a `SocketReadError` holding a `Stalled` becomes that `Stalled`. Type:
  `Stream<Frame, E | Socket.SocketError | Stalled, R | Socket.Socket>`, the parent's sketch. A socket not made by
  `connect` never pings and never stalls.
- Transport never dials again by itself: nothing here retries.
- `index.ts` exports `Stalled` and `ConnectWait`; `Transport.ts` re-exports `pingFrames` (category gateway).

### Settings (`@kalfa/transport/Settings`, new entry)

```ts
// src/Settings.ts (new). Sketch, after @kalfa/github's Settings.ts.
export const PingInterval = Setting.DurationText.pipe(Schema.brand("@kalfa/transport/PingInterval"));
export const ConnectWaitText = Setting.DurationText.pipe(Schema.brand("@kalfa/transport/ConnectWait"));

export const pingInterval = Setting.make("transport.ping-interval", PingInterval).pipe(
  Setting.withDefault(PingInterval.make(PING_INTERVAL)),
  Setting.withDescription("How often a client pings the gateway; the gateway names it in its answer."),
);
export const connectWait = Setting.make("transport.connect-wait", ConnectWaitText).pipe(
  Setting.withDefault(ConnectWaitText.make(CONNECT_WAIT)),
  Setting.withDescription("How long connect waits for the gateway's challenge, and then for its answer."),
);
export const all = [pingInterval, connectWait] as const;
export type Values = Pick<SettingGroup.Values<typeof all>, "pingInterval" | "connectWait">;

/** The two values as lengths of time, decoded with Schema.DurationFromString, where they are read. */
export const durations: (values: Values) => { readonly ping: Duration.Duration; readonly connectWait: Duration.Duration };
```

Only this file imports `@kalfa/config`; the core and `/cloudflare` stay free of it (P5). An app joins `all` into its
group; its gateway passes `durations(values).ping` to `Transport.answer`, and its client provides
`ConnectWait.layer(durations(values).connectWait)`. A browser client that reads no settings gets the 10-second default.

### Cloudflare (`@kalfa/transport/cloudflare`)

```ts
// Hibernation.ts: one more call on the seam, one more name in the Pick.
export class Hibernation extends Context.Service<Hibernation, {
  readonly upgrade: Effect.Effect<readonly [cf.Response, HeldSocket]>;
  /** The object's auto-response: a text message equal to `request` is answered with `response` by the platform. */
  readonly autoRespond: (request: string, response: string) => Effect.Effect<void>;
}>()("@kalfa/transport/cloudflare/Hibernation") {
  static readonly layer = (
    state: Pick<cf.DurableObjectState, "acceptWebSocket" | "setWebSocketAutoResponse">,
  ): Layer.Layer<Hibernation> => /* autoRespond: Effect.sync(() => state.setWebSocketAutoResponse(
       new WebSocketRequestResponsePair(request, response))) */;
}
```

- `serve` (`Gateway.ts`), in its Layer build: `const { ping, pong } = yield* pingFrames` then
  `yield* hibernation.autoRespond(ping, pong)`. Once per wake, so it is set before the first `upgrade` and again after
  any redeploy; the platform keeps it through a sleep. Three lines. The handlers never see a ping.
- `MemoryGateway.ts` keeps the platform's rule: `autoRespond` stores the pair in `make`'s own scope, outside the wake,
  so it lives through `sleep`. `listen` checks each chunk before it makes an event: a **string** equal to the request
  gets the response written to the client at once, and no event is made, so the Layer is not built and no slot runs.
  Bytes, and any other text, are messages as before. It answers on every socket the object holds, a stranger's too, as
  the platform does.
- README: the gateway owns the object's auto-response; a class that sets its own replaces kalfa's and every ping
  then reaches `frame`. Alchemy's RPC socket claims the same pair (3184), so one object cannot hold both.

## One value traced

A dashboard tab connects to a board object on Cloudflare, idles, and later the object stops answering.

1. The class's `fetch` calls `gateway.upgrade()`. A new wake builds `serve`'s Layer: `pingFrames` writes
   `{"jsonrpc":"2.0","method":"ping","params":{"value":null}}` and the `pong` twin; `autoRespond` calls
   `ctx.setWebSocketAutoResponse` with them. `open` sends the challenge.
2. In the tab, `connect` reads the challenge inside the 10-second `ConnectWait`, sends the hello, reads the answer
   inside a fresh 10 seconds. The app's gateway named `ping: 30 seconds`, from `transport.ping-interval`'s default.
3. The tab runs its chain on `connected.socket`. The reader forks the pinger. The object sleeps after about 12 idle
   seconds.
4. At 30 s the pinger writes the ping text. workerd compares it, equal, and sends the pong text from the sleeping
   object's hibernation manager: no wake, no `webSocketMessage`, no `frame` call, no bill. The tab's `pull` takes the
   pong out of its batch and clears the mark; `decode` never sees it.
5. At 60 s and 90 s the same. At 100 s a value frame comes, wakes the object, and its `frame` runs with `seq` 1 of a
   new wake: nothing ran between.
6. The object's machine is lost. At 120 s the ping goes out, and nothing answers. At 150 s the tick finds the mark
   still set: it writes `CloseEvent(4000, "Stalled")`, completes the `Deferred`, and the pending `pull` fails with
   `SocketReadError(cause: Stalled{ waiting: "pong" })`.
7. `Transport.socket` maps it to `Stalled{ waiting: "pong" }`, the `transport.socket` span ends failed with it, and
   the chain's `runDrain` fails with it. Nothing dials again. The app's own loop decides to `connect` anew.

## Laws

Every in-memory law runs on every pull request on the stand-ins (the memory pair, the dialing stand-in of
`Transport.test-support.ts`, `MemoryGateway`), under `it.effect`'s `TestClock`, so no real time passes. G18 also runs
on real workerd in CI only, in the integration file that already deploys the gateway Worker; V1 runs in the `visual`
leg only. Neither ever runs on the laptop.

**Which laws need what.** In-memory: N1 to N7, Q1 to Q4, G18 (stand-in half), G19, S7, D12, D13, P1, P1b, P3, P5,
E1. Integration (`*.integration.test.ts`, real workerd, CI only): G18's workerd half. No stand-in can replace it: its
point is that the stand-in's "text only, exact, awake or asleep, no event" is workerd's, which the docs do not state.
Visual (`*.visual.test.ts`, headless Chromium, CI only): V1. No stand-in can replace it: its point is that a real
browser's `WebSocket` speaks the protocol (0040).

| Law                       | Kind                  | File                                                                                                                                     | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Inputs                                                                                                            | Plant (the wrong product code that turns it red)                                                                                                                                                                                                                                                                                                       |
| ------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| N1                        | property              | `Ping.test.ts` (new)                                                                                                                     | Over a memory pair whose far end answers each ping with the pong, a chain on `connected.socket` run for `k` intervals (`TestClock.adjust`): the far end reads exactly `k` pings, each exactly `pingFrames().ping`, one per interval at `n × interval`; the chain's output is every value frame the far end sent, in order, and no pong; nothing fails                                                                                                                                                                                                                                                                                                                         | (i), (k), (f1) to (f5)                                                                                            | Send the first ping at once, not after one interval (count off by one at each tick: red); keep the pong in the batch (`decode` fails with `FormatError` of `method`: red); drop the rest of a batch after a pong (f2's values lost: red); return an empty batch when it held only pongs (f4: `pull` breaks its non-empty promise, the chain dies: red) |
| N2                        | property              | `Ping.test.ts`                                                                                                                           | The far end answers `j` pings, then none: the chain is still running at `(j + 2) × interval − 1 ms` and fails with `Stalled{ waiting: "pong" }` at `(j + 2) × interval`; the far end reads a close of 4000 with reason `Stalled`; the dialing stand-in counts one dial                                                                                                                                                                                                                                                                                                                                                                                                        | (i), (k), (s1)                                                                                                    | Stall after two missed pongs (still running at `(j + 2) × interval`: red); stall at the unanswered ping itself, not the next tick (fails at `(j + 1) × interval`: red); dial again on a stall (two dials: red); close with 1000 (the close check: red)                                                                                                 |
| N3                        | property              | `Ping.test.ts`                                                                                                                           | Only the exact pong clears a ping: a far end that sends value frames, a pong with a trace in `_meta`, a pong whose value is `1`, the bare text `pong`, or the ping text, but never the pong, stalls at `2 × interval`; each near miss that is a frame reaches `decode` (which refuses method `pong` with `FormatError`, as it does today)                                                                                                                                                                                                                                                                                                                                     | (i), (s2), (f6)                                                                                                   | Count any frame as alive, Effect RPC's rule (s2 never stalls: red); compare the method word, not the text (f6's traced pong clears the mark: red)                                                                                                                                                                                                      |
| N4                        | property              | `Ping.test.ts`                                                                                                                           | The ping is the same text under any span: run the chain under a sampled span, a span with a `tracestate`, and with tracing off; every ping the far end reads equals `pingFrames().ping` byte for byte, holds no `_meta`, and `pingFrames()` is the JSON-RPC text above                                                                                                                                                                                                                                                                                                                                                                                                        | (i), (t) traces from `validTraces`                                                                                | Write the current trace into the ping (red under a span); write `params: {}` (the literal text check: red)                                                                                                                                                                                                                                             |
| N5                        | property              | `Ping.test.ts`                                                                                                                           | Pings stop with the chain: after the chain's scope ends (the chain finished, failed, or was interrupted), advancing the clock by `20 × interval` makes no more writes, and no fiber is left (as `Leak.test.ts` counts)                                                                                                                                                                                                                                                                                                                                                                                                                                                        | (i), (e) the three endings                                                                                        | Fork the pinger in the connection's scope from `open`, not the reader's (it runs on after the chain: red); `forkDaemon` (the leak count: red)                                                                                                                                                                                                          |
| N6                        | property              | `Ping.test.ts`                                                                                                                           | Read outside `Transport.socket`, a stall is `SocketError` with a `SocketReadError` whose cause is `Stalled{ waiting: "pong" }`; through `Transport.socket` it is the `Stalled` itself, never a `SocketError`; a socket from `MemorySocket.pair` never pings, read for `100 × ` any interval                                                                                                                                                                                                                                                                                                                                                                                   | (i), (s1)                                                                                                         | Map in `Transport.socket` by `instanceof Error` (a stage's own `SocketReadError` with another cause comes out as `Stalled`: the staged class red); ping on every socket in `Transport.socket` (the plain pair gets pings: red)                                                                                                                         |
| N7                        | property              | `Ping.test.ts`                                                                                                                           | End to end on the stand-in: `connect` to a served gateway (`MemoryGateway` with the ServeHello app, naming the drawn interval), then a chain for `k` intervals, the object put to sleep `z` times between pings: no stall, every echoed value back in order, `frame` called only for values                                                                                                                                                                                                                                                                                                                                                                                   | (i), (k), (z)                                                                                                     | Set the auto-response in `upgrade` only, not at each Layer build, together with a stand-in that forgets the pair at `sleep` (red after the first sleep); either half alone stays green, which is why G19 pins the stand-in's half                                                                                                                      |
| Q1                        | property              | `ConnectWait.test.ts` (new)                                                                                                              | A gateway that never sends its challenge: `connect` is still waiting at `wait − 1 ms` and fails with `Stalled{ waiting: "challenge" }` at `wait`; it closes with 4000 `Stalled`; one dial; `transport.connect` and `transport.connect.challenge` end failed with that `Stalled`                                                                                                                                                                                                                                                                                                                                                                                               | (w), (c1)                                                                                                         | No wait (never ends: `mustEnd` red); one deadline from the dial for the whole of `connect` (Q2's slow `make` class: red); close with 1000                                                                                                                                                                                                              |
| Q2                        | property              | `ConnectWait.test.ts`                                                                                                                    | A gateway that sends the challenge and never answers fails with `Stalled{ waiting: "answer" }` exactly `wait` after the hello was written; a `make` that takes longer than `wait` (it sleeps on the clock) and a prompt answer succeed; a challenge and an answer each at `wait − 1 ms` succeed                                                                                                                                                                                                                                                                                                                                                                               | (w), (c2) to (c4)                                                                                                 | Start the answer's wait at the dial (c3 red); start it before `make` (c3 red); `<=` in place of `<` at the edge (c4 red)                                                                                                                                                                                                                               |
| Q3                        | scenario              | `ConnectWait.test.ts`                                                                                                                    | With no `ConnectWait` provided, a silent gateway stalls `connect` at exactly 10 seconds; `ConnectWait.layer` with a drawn wait overrides it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | (w)                                                                                                               | Default the Reference to a literal 5 seconds (red); read the Reference once at module load (the layer is ignored: red)                                                                                                                                                                                                                                 |
| Q4                        | scenario              | `Settings.test.ts` (new)                                                                                                                 | A group of `Settings.all` started from no file gives `30 seconds` and `10 seconds`; `durations` of those values equals `ConnectWait`'s default and 30 seconds; a file with `ping-interval = "0 seconds"` or `"30"` stops the start (config's own refusal of `DurationText`); keys are `transport.ping-interval` and `transport.connect-wait`                                                                                                                                                                                                                                                                                                                                  | none: the setting's rules are config's own laws (D1 to D5 of `DurationText.test.ts`); this checks only the wiring | Default `connectWait` to `"5 seconds"` while the core keeps 10 (the equality: red); declare with `Schema.String` (the `0 seconds` start succeeds: red)                                                                                                                                                                                                 |
| G18                       | property, both worlds | `cloudflare/PingLaws.test-support.ts` (new), run by `cloudflare/Ping.test.ts` (stand-in) and `GatewayLaws.integration.test.ts` (workerd) | On the fixture gateway: the exact ping text gets exactly the pong text, with the object awake and after one sleep; within `settle` the fixture reports no `Called` for it; the next command's `Called` has `seq` 1 in its wake when a sleep came between. The ping text sent as bytes, the ping with a trailing space, the ping with a `traceparent`, the bare text `ping` and the pong text each reach `frame` as a frame, reported with their text, and get no pong                                                                                                                                                                                                         | (p1) to (p6), (z) with `maxSleeps`                                                                                | In the stand-in: compare after `text()` so bytes match (p2 gets a pong: red on the stand-in, and workerd keeps the stand-in honest); trim before comparing (p3); answer before the sleep only. In `serve`: never call `autoRespond` (no pong: red in both worlds)                                                                                      |
| G19                       | property              | `cloudflare/Ping.test.ts`                                                                                                                | Stand-in only: after `sleep`, `n` pings get `n` pongs and the gateway's Layer is built zero more times; the next frame builds it once. A stranger socket also gets the pong once the pair is set                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | (z), (n) 1 to 20                                                                                                  | Deliver the ping as an event that the gateway ignores (the Layer is built: red); keep the pair inside the wake (after `sleep` no pong: red)                                                                                                                                                                                                            |
| S7                        | property              | `Spans.test.ts`                                                                                                                          | A stall makes the one `transport.socket` span end failed, its cause's failure the `Stalled` instance (made and checked as S1 to S6, ticket 2066); no span or log line holds the ping or pong text                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | (i), (s1)                                                                                                         | Map to `Stalled` outside `Stream.withSpan` (the span ends with `SocketError`: red)                                                                                                                                                                                                                                                                     |
| D12                       | type                  | `Transport.types.test.ts`, `Hello.types.test.ts`                                                                                         | `Transport.socket`'s error is `E \| SocketError \| Stalled`; `connect`'s error gains `Stalled`; `pingFrames` is `Effect<{ ping: Frame; pong: Frame }, never, Format>`; `ConnectWait.layer` takes a `Duration`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none: types                                                                                                       | Leave `Stalled` out of `socket`'s type (the line red)                                                                                                                                                                                                                                                                                                  |
| D13                       | type                  | `cloudflare/Gateway.types.test.ts` (D4a amended)                                                                                         | `Hibernation.layer` takes `Pick<DurableObjectState, "acceptWebSocket" \| "setWebSocketAutoResponse">`, and a plain class's `this.ctx` fits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | none: types                                                                                                       | Ask for the whole `DurableObjectState` (the `Pick` line red)                                                                                                                                                                                                                                                                                           |
| P1, P1b, P3, E1 (amended) | scenario              | `Package.test.ts`                                                                                                                        | Exports add `./Settings`; dependencies are exactly `@kalfa/diagnostics` and `@kalfa/config`, both `workspace:*`; the root gives `Stalled` and `ConnectWait` beside today's names; four errors of its own: `FormatError`, `NoSharedVersion`, `NoteError`, `Stalled`                                                                                                                                                                                                                                                                                                                                                                                                            | the files at head                                                                                                 | Forget `./Settings`; write `@kalfa/config` as a range                                                                                                                                                                                                                                                                                                  |
| P5                        | scenario              | `Package.test.ts`                                                                                                                        | Only `src/Settings.ts` imports `@kalfa/config`: no other product file, core or `/cloudflare`, names it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | the files at head                                                                                                 | Import `CONNECT_WAIT` from `Settings.ts` in `Ping.ts` (the core then loads config: red)                                                                                                                                                                                                                                                                |
| V1                        | scenario, visual      | `src/Browser.visual.test.ts` (new)                                                                                                       | Headless Chromium loads a page built by rolldown from `@kalfa/transport` and `@effect/platform-browser`'s `BrowserSocket.layerWebSocket`. It connects to a served gateway: a Node `NodeSocketServer.layerWebSocket` on `127.0.0.1:0` whose each connection is bridged to `MemoryGateway.connect()` holding the ServeHello app (echo on `frame`, ping 200 ms). The page gets the app's answer whole, sends a value and reads its echo, and runs 5 intervals with no stall; the bridge counts at least 4 pings and as many pongs, and `frame` saw no ping. Second case: the bridge drops pongs, and the page's chain fails with `Stalled{ waiting: "pong" }` at the second ping | two fixed cases: a browser run is the slow part, and every class is already reached in memory                     | Write the ping as a WebSocket-level ping (a browser has none: the page cannot build); filter pongs by `instanceof Uint8Array` only (a browser gives text: stall: red)                                                                                                                                                                                  |

## Generators

- **(i)** a ping interval: whole milliseconds, 1 to 600,000, drawn with `between` (as `helloDraw`'s `ping`).
- **(k)** how many intervals a chain runs: 1 to 20.
- **(f1)** a pong alone in its batch; **(f2)** a pong batched between value frames; **(f3)** a pong as bytes;
  **(f4)** a batch of two pongs and nothing else; **(f5)** a pong late in the interval, at `interval − 1 ms` after its
  ping. Each passes the pull and reaches the pong compare.
- **(f6)** pong near misses that pass "is a JSON-RPC notification of method `pong`" and reach the exact compare: a
  pong with a valid `traceparent` (from `validTraces`), a pong whose value is `1`; plus the bare text `pong` and the
  ping text.
- **(s1)** a far end that answers `j` pings (0 to 10) then goes silent; **(s2)** a far end that sends a value frame
  every `interval / 2` and never a pong.
- **(t)** the trace a chain runs under: a sampled span, a span with a `tracestate`, tracing off.
- **(e)** how a chain ends: finished, failed by a stage, interrupted.
- **(w)** a connect wait: whole milliseconds, 1 to 60,000.
- **(c1)** no challenge; **(c2)** a challenge and no answer; **(c3)** a `make` that sleeps `wait + 1 ms` to
  `3 × wait`, then a prompt answer; **(c4)** the challenge and the answer each at `wait − 1 ms`.
- **(p1)** the exact ping text; **(p2)** its bytes; **(p3)** with a trailing space; **(p4)** with a `traceparent`;
  **(p5)** the bare text `ping`; **(p6)** the pong text sent by the client. (p2) to (p6) each pass "is text from a
  gateway socket" and reach the stand-in's exact compare.
- **(z)** sleeps before pinging: 0 to 3 on the stand-in, 0 or 1 on workerd (`maxSleeps`).
- **(n)** pings while asleep: 1 to 20.

## The test worlds

- `GatewayLaws.test-support.ts` sits at 2,304 of its 2,306-line cap. It changes by one line: the counting
  `Hibernation.of` passes `autoRespond: hibernation.autoRespond` through. Nothing else is added there.
- `Transport.test-support.ts` sits at its cap of 2,247 and is not edited. N and Q helpers (a far end that pongs or
  goes silent, the clock steps) live in a new `ping.test-support.ts`, built on its exports.
- `PingLaws.test-support.ts` exports `pingLaws(it, world, options)` on the existing `World` and `Session`: `open`,
  `client.send`, `client.inbox`, `sleep`, `settle`, `reports`. It needs `bytes` (already on `Session`) and nothing new.
- `GatewayLaws.integration.test.ts` gains one call, `pingLaws(it.effect, () => workerd, { runs: 1 })`, inside the same
  `layer(deployed)` block, so no second deploy. 3223 adds `pushLaws` beside it: a two-line text merge.
- The workerd Worker (`gateway-worker.test-support.ts`) needs no change: it already builds `serve` on
  `Hibernation.layer(this.ctx)`, and `this.ctx` has `setWebSocketAutoResponse`.
- G19's build count wraps the gateway Layer passed to `MemoryGateway.make` in a `Layer.effectDiscard` counter, in
  `cloudflare/Ping.test.ts` itself.
- V1's bridge: for each server socket, `MemoryGateway.connect()` gives a client socket; two forked loops copy frames
  each way and count ping and pong texts; a close on either side closes the other. About 40 lines in the test file.

## Files

| File                                                                 | Change                                                                                                                                         | Product lines expected |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/transport/src/Ping.ts`                                        | new: `Stalled`, `ConnectWait`, `pingFrames`                                                                                                    | about 55               |
| `kalfa/transport/src/internal/defaults.ts`                           | new: the two default texts                                                                                                                     | 6                      |
| `kalfa/transport/src/internal/keepalive.ts`                          | new: the pinger and the pong filter `handOn` uses                                                                                              | about 60               |
| `kalfa/transport/src/internal/connection.ts`                         | `handOn(keepalive)`                                                                                                                            | about 15 changed       |
| `kalfa/transport/src/Hello.ts`                                       | the two waits, `Stalled` in `isRefusal` and the error type, `pingFrames` into `handOn`                                                         | about 20               |
| `kalfa/transport/src/Transport.ts`                                   | the `Stalled` mapping and type; re-export `pingFrames`                                                                                         | about 15               |
| `kalfa/transport/src/index.ts`                                       | export `Stalled`, `ConnectWait`                                                                                                                | 8                      |
| `kalfa/transport/src/Settings.ts`                                    | new entry                                                                                                                                      | about 55               |
| `kalfa/transport/src/cloudflare/Hibernation.ts`                      | `autoRespond`, the widened `Pick`, the platform global                                                                                         | about 15               |
| `kalfa/transport/src/cloudflare/Gateway.ts`                          | set the auto-response in the Layer build                                                                                                       | 3                      |
| `kalfa/transport/src/cloudflare/MemoryGateway.ts`                    | the pair outside the wake, the compare in `listen`, `autoRespond`                                                                              | about 20               |
| `kalfa/transport/package.json`                                       | `./Settings` export, `@kalfa/config` dependency, `test:visual` script, dev deps `playwright`, `rolldown`, `@effect/platform-browser` (catalog) | 0 (manifest)           |
| `boundary-rules.json`                                                | `kalfa-transport` imports gain `kalfa-config`                                                                                                  | 0 (config)             |
| `kalfa/AGENTS.md`                                                    | Transport's rank sentence: imports Diagnostics and Configuration, ranks above Configuration                                                    | 0 (map)                |
| `kalfa/transport/README.md`                                          | "Ping and stall" section; the gateway owns the auto-response; settings; Stalled in "what never shows a frame"                                  | about 45               |
| `kalfa/transport/GLOSSARY.md`                                        | **Pong**, **Stalled**; Ping's line gains the interval; Refusal close code gains the stall                                                      | 8                      |
| `.changeset/kalfa-transport-ping.md`                                 | `"@kalfa/transport": minor`, one paragraph                                                                                                     | 0 (note)               |
| `kalfa/transport/src/ping.test-support.ts`                           | new: far ends that pong or go silent, clock steps                                                                                              | 0                      |
| `kalfa/transport/src/Ping.test.ts`                                   | new: N1 to N7                                                                                                                                  | 0                      |
| `kalfa/transport/src/ConnectWait.test.ts`                            | new: Q1 to Q3                                                                                                                                  | 0                      |
| `kalfa/transport/src/Settings.test.ts`                               | new: Q4                                                                                                                                        | 0                      |
| `kalfa/transport/src/Spans.test.ts`                                  | S7                                                                                                                                             | 0                      |
| `kalfa/transport/src/Transport.types.test.ts`, `Hello.types.test.ts` | D12                                                                                                                                            | 0                      |
| `kalfa/transport/src/Package.test.ts`                                | P1, P1b, P3, E1, P5                                                                                                                            | 0                      |
| `kalfa/transport/src/cloudflare/PingLaws.test-support.ts`            | new: G18                                                                                                                                       | 0                      |
| `kalfa/transport/src/cloudflare/Ping.test.ts`                        | new: G18 on the stand-in, G19                                                                                                                  | 0                      |
| `kalfa/transport/src/cloudflare/GatewayLaws.test-support.ts`         | one line: pass `autoRespond` through                                                                                                           | 0                      |
| `kalfa/transport/src/cloudflare/GatewayLaws.integration.test.ts`     | one call: `pingLaws` on workerd                                                                                                                | 0                      |
| `kalfa/transport/src/cloudflare/Gateway.types.test.ts`               | D13                                                                                                                                            | 0                      |
| `kalfa/transport/src/Browser.visual.test.ts`                         | new: V1                                                                                                                                        | 0                      |

Files the push lane (3223) also touches: `Hibernation.ts` (both widen the `Pick`; 3223 changes `upgrade`, this adds a
member), `MemoryGateway.ts` (different functions), `Gateway.types.test.ts` (the `Pick` line), `Package.test.ts` (P3's
list), `GatewayLaws.test-support.ts` (the same `Hibernation.of`), `GatewayLaws.integration.test.ts`, the README and the
glossary (new sections). Each is a small text merge for whichever lands second; no shape clashes.

## Size

One pull request, about 360 product lines and 1,100 test lines, 7 to 9 agent hours.

1. **The client pings and stalls.** `Ping.ts` (`Stalled`, `pingFrames`), `keepalive.ts`, `connection.ts`,
   `Transport.ts`, `Hello.ts`'s `pingFrames` hand-off, `index.ts`; N1 to N6, S7, D12, E1, P3. Lands whole on the
   memory pair: no gateway is needed to prove it.
2. **`connect` waits.** `ConnectWait`, `defaults.ts`, the two waits in `Hello.ts`; Q1 to Q3.
3. **The gateway answers while asleep, and the settings.** `Hibernation`, `serve`, `MemoryGateway`, `Settings.ts`,
   manifest, boundary rules, `kalfa/AGENTS.md`; N7, G18 (both worlds), G19, Q4, D13, P1, P1b, P5. The lead's proof run
   takes `GatewayLaws.integration.test.ts` through `gh workflow run scheduled.yaml --ref umut/t2069-ping`.
4. **The browser.** V1 and its dev dependencies; the same proof run covers its `visual` leg. Cuttable to a follow-up
   ticket without touching 1 to 3.
5. **The words.** README, glossary, Changesets note.

## Glossary

**Pong**:
The gateway's reply to a ping, one fixed frame; on Cloudflare the platform sends it without waking the object, and
no handler sees the ping.
_Avoid_: ack, heartbeat reply, echo

**Stalled**:
A connection whose gateway sent no pong by the next ping, or no challenge or answer within `connect`'s wait;
Transport fails it, closes it with 4000, and never connects again by itself.
_Avoid_: timed out, dead, hung, zombie

**Ping** (amended): "The check that a connection is still alive: the client sends one each interval the gateway named
in its answer, and a ping with no pong by the next one makes the connection stalled."

**Refusal close code** (amended): adds "and when a connection stalls, with the reason `Stalled`".

## Unresolved questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or costs money. For the lead, each with
my lean:

- Wait covers answer too? Lean yes, 65%.
- Wait as `ConnectWait` Reference, not a `connect` option? Lean yes, 70%.
- No gateway fallback for a ping reaching `frame`? Lean yes, 70%.
- Stall closes 4000 `Stalled`? Lean yes, 75%.
- Browser test (V1) in this PR? Lean yes, 75%.
- Only the exact pong counts, not any frame (Effect RPC's rule)? Lean exact pong, 80%: the parent's decided words.
- `Stalled` says what it waited for (`challenge`, `answer`, `pong`)? Lean yes, 80%.

## Findings

- **The browser test never runs on a pull request.** The `visual` leg is only in `scheduled.yaml` (main's full run and
  `workflow_dispatch`); `check.yaml` has none. Decision 0040 asks for "one more test job, with a browser": the leg is
  that job, but a pull request that breaks the browser path goes green and main's next full run goes red. Proof:
  `.github/workflows/scheduled.yaml:93` (`shard: [test, integration, visual]`) and no `visual` in `check.yaml`.
  Not fixed here.
- **Cloudflare's docs leave out two facts the auto-response depends on**: that it also short-circuits while the object
  is awake, and that it compares text only. Both are in workerd's source
  (`src/workerd/io/legacy-hibernation-manager.c++:553-586`). G18's workerd run is the proof; a docs report could
  follow it.
- **`Transport.test-support.ts` (2,247) and `GatewayLaws.test-support.ts` (2,304 of 2,306) are at their lint caps.**
  Every Transport ticket now has to put new helpers in new files, as this plan does. A split of each is its own ticket.
- **The README's stand-in list says "An object with only hibernatable sockets sleeps after about 10 idle seconds"**,
  but `MemoryGateway` has no idle timer: it sleeps only when told (`LayerRef` with `idleTimeToLive: Duration.infinity`,
  `src/cloudflare/MemoryGateway.ts:211-213`). The sentence describes the platform, not the stand-in. A one-line README
  fix, not made here.
