# The remote ledger over a connection

`@kalfa/ledger/transport` gives the remote ledger over a connection to the app, as two halves on one wire. Transport,
`@kalfa/transport`, is an optional peer: this entry point and `@kalfa/ledger/cloudflare` load it.

```ts
import { Effect, Layer } from "effect";
import { Socket } from "effect/socket";
import { Format } from "@kalfa/transport";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as LedgerTransport from "@kalfa/ledger/transport";

// `signedIn` is the Socket layer the send helper signed in, `appLedger` the app's own Ledger layer, `socket` the connection the gateway hands over.

// The command's half, away from the app: a RemoteLedger over a socket the app's gateway already signed in.
const declare = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;

  return yield* ledger.append("incidents/i-7", EntryId.make("declare-01"), { type: "Declared", body: {} });
}).pipe(Effect.provide(LedgerTransport.layer("app").pipe(Layer.provide(Layer.merge(signedIn, Format.layerJsonRpc)))));
// Placed, a refusal or a failure, as the app's own Ledger answered it; Unreachable once the connection is gone

// The app's half, beside the app's Ledger: it answers every call on the connection the gateway hands it.
const logs = LedgerTransport.Logs.layer({ app: appLedger, spans: MemoryLedger.layer() });
const answering = LedgerTransport.serve.pipe(Effect.provide(Layer.mergeAll(logs, Format.layerJsonRpc, Layer.succeed(Socket.Socket, socket))));
```

The remote ledger over a connection is two halves on one wire, so a command that runs away from the app reads and appends to the app's log as code in the
app does (decisions 0076 and 0081). The wire is Transport's own frames.

- **`layer(log)`** is the command's half: the `RemoteLedger` over a socket that is already signed in. Signing in is the app's hello, so the code that
  connects maps its own failure to `Unreachable`. The half names its log once, in its first frame: `"app"`, the app's own log, or `"spans"`, the span log
  (decision 0079). Building it fails `Unreachable` when that frame cannot be written. Each call runs the Ledger's own checks first, as the stub does, so an
  entry the Ledger refuses never crosses. Calls run at the same time on one connection, so a wait never holds up an append. An answer that does not decode
  fails `BadRow`. Once the connection is gone, from either end and with any close code, every call waiting fails `Unreachable`, a read after the entries it
  already gave, and every later call fails at once. Interrupting a call, or stopping a read early, tells the app to stop it.
- **`serve`** is the app's half. It answers every call on the connection the gateway hands it, from `Logs`, against the log the connection named. A first
  frame that names no log ends the connection, with a `ledger.serve.refused` span event. A value with no `ref` is dropped, with a `ledger.serve.dropped` span
  event, except on the span log. Each event sits on a short `ledger.serve` span of its own and holds nothing of the value. `Logs.layer({ app, spans })` builds each log's layer once, so every connection reaches the same ledger, and the
  app's admissions and stamps run on a far append as on any other. `serve` never fails, and closing the connection stops every call still running.
- **No flow control.** The app sends each entry of a read as its own frame, as fast as its pages come, so a client that reads a huge stream holds the frames it
  has not used yet. A reader that stops early stops the read in the app.
- **Spans.** Each call ends one span, `ledger.<call>`, of kind `client`, with `rpc.system.name` `kalfa_transport`, `rpc.method` `Ledger/<call>`, and
  `error.type` when it failed (`_OTHER` for a defect). A read's and a list's span lasts their stream. Its trace rides the call's frame, so the app's own
  `ledger.<call>` span is its child and the app's stamps see the command's trace. It holds no stream, id, type, body or metadata. On the span log neither half
  makes a `ledger.*` span, and no frame carries a trace.

- **A wait the far end parked.** `layer(log, { recheck })` asks a far wait again, under the same `ref`, at each `Wake { stream, revision }` the app sends
  for its stream, and at each `recheck` (20 seconds, when left out). A wake is a hint: a lost one costs one recheck. Node's `serve` never parks,
  so asking again there runs one wait under that `ref` however often it is asked.
- **A follow the far end holds.** `follow(stream, after)` sends one `Follow { ref, stream, after }` and then sends nothing while it is idle: the far end
  sends each entry as a `Line { ref, entry }`, oldest first. The half gives a line once, in order, by revision: a line at or below the last revision given
  is dropped, and one past the next asks again, under the same `ref`, from the last revision given. An `Ended` ends the follow with its failure or defect,
  and any other answer fails it `BadRow`. Interrupting it sends `Interrupt`; a lost connection fails it `Unreachable`. Its `ledger.follow` span ends once
  the `Follow` frame is sent, not with the follow. A refused name or an `after` past the types sends nothing, as the Ledger's own checks run first. Node's
  `serve` follows by reading and waiting in the app, in a fiber of the call.
- **`SignIn<C, P, A>`** is the sign-in check an app gives the Ledger object's class: the challenge's, the proof's and the
  answer's schemas, `issue`, which makes a challenge for each connection, and `check(proof, challenge)`, which answers
  `Signed`: `SignedIn` or `Refused`, each with the answer the client reads. The check needs the `RemoteLedger` and
  nothing else. `VERSIONS` is `[1]`, and `PING` is 30 seconds, named in the hello's answer.
- **One step for both hosts.** What one frame's value does is one pure step, shared by `serve` and the Ledger object's class: before an `Open` only an
  `Open` of a served log is taken, and anything else ends the connection; after it a call runs, an `Interrupt` stops its `ref`, a value with a `ref` that
  is no call gets one defect answer, and anything else is dropped.

The laws run in Node on every pull request, both halves over Transport's memory pair (`src/transport/*.test.ts`, the laws F1 to F14, and J1 to J4 for a follow).
On Cloudflare the app's half is the Ledger object's own class: see [Connections](./cloudflare.md#connections).
