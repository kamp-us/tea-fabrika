Plancheck-Version: 3

# Plan: @kalfa/codehost, a write cannot be forged past Writer (ticket 2703)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2703, found as finding 2 of the review of
https://github.com/kamp-us/tea-fabrika/pull/2693 (https://github.com/kamp-us/tea-fabrika/pull/2693#issuecomment-7269363649).
The pull request says `Closes #2703`. One pull request, inside `kalfa/codehost` only.

```ts
// The whole idea, a sketch. The adapter's function sits in a `#` field of the service's value, and a write's
// effect sits in a `#` field of the write. Only static blocks in `src/internal/write.ts` read them. A forger can
// still get the value by its key string, but the value has no member to call: in the types or at run time.
const forged = yield* Effect.serviceOption(Mine); // Mine keyed "@kalfa/codehost/Comments": Some(the very value)
Reflect.ownKeys(forged.value); // []: no `comment`, no symbol, nothing to call
keyof Write.Comments["Service"]; // never
Object.getOwnPropertySymbols(Write.Write.prototype); // []: no `[run]`
```

## The calls

**Call 1, 85%: the context value of `Commits` and `Comments` is a class instance that holds the adapter function in a
`#` field, and a write holds its effect in a `#` field. A static block of each class, all in
`src/internal/write.ts`, hands a reader to that file's own `let`, which the file never exports.** `Write` and `writer`
move into `src/internal/write.ts`; `Write.ts` re-exports `Write` and the types. Why: a `#` field is the one JS slot no
reflection reaches (not `Object.keys`, not `Reflect.ownKeys`, not `getOwnPropertySymbols`, not a `Proxy`), and in
TypeScript a class with a `#` field is nominal, so no object literal is one. The requirement stays an Effect service
in `R`, provided by a Layer, so nothing a caller writes changes. Cost: about 120 product lines moved or changed, no new
lint rule, no guard, no script. Doubt (the 15%): whether the reviewer reads a static block as "the Effect way"; Effect
itself does not use one, but nothing Effect ships closes this (see "How others do it").

**Call 2, 85%: `writer` leaves the root entry point.** A third forge path, found while planning: `CodeHost.writer` is
a public value of `@kalfa/codehost` (`src/index.ts` exports `CodeHost.ts` whole). A program can call
`CodeHost.writer.write(Write.Write.comment(on, text))` with the `Comments` the host already put in its context, and
skip the app's recording `Writer` (map https://github.com/kamp-us/tea-fabrika/issues/2659, decision 4: every write is
recorded). It takes no forged key, only an import. No code outside `kalfa/codehost` uses `CodeHost.writer`
(`rg "CodeHost\.writer"` finds only this package). So `writer` moves to `src/internal/write.ts`, beside `Write`, and
the adapters import it from there, as they import `Commits` and `Comments` today. This is inside the ticket ("cannot
reach a write kind's adapter function without going through `Writer.write`"); it changes a public export, which is
why it is a call and not silent. The doubt: a person may want a public `writer` for a third-party adapter later; that
adapter is an entry point of this package anyway (decision 1715), so it can import the internal file.

**Call 3, 90%: `Write.ts` still exports `Commits` and `Comments` as types only.** After call 1 the values are harmless,
but a smaller surface costs nothing and T6 already holds it.

**Call 4, 90%: the adapter value classes are `CommitsAdapter` and `CommentsAdapter`, in `src/internal/write.ts`.**
They are no word a caller of the package sees (the root exports neither), so no glossary entry. The README's
"An adapter's side" names them.

**Call 5, 80% (amendment, fix round 1 of the review): each layer's `Writer` carries a write with that layer's own adapter
values, never the caller's.** The review found path 4 still open: `writer` was one shared value, and a write read its
adapter from the caller's context. So a program could build a fresh `MemoryHost.layer(...)`, take its `Writer`, and
call `write` inside the app's context: it posted on the app's real host, and the app's recorder saw nothing. Now
`src/internal/write.ts` exports `writerOver(adapters)`, where `adapters` is the `Context` of the layer's own
`Commits` and `Comments`. Its `write` takes the caller's context, removes both adapter keys from it, adds the layer's
own, and carries the write in that. A kind the layer does not offer is simply absent: no "no such kind" branch, no
guard. The write keeps its kind in `R` as today, and a write of a kind the layer lacks dies when it runs ("service not
found"), since the caller's adapter of that kind is never used. The shared `writer` value goes away. Each layer
builds `writerOver` from the same `Context` it provides, so it offers every kind it provides. Doubt (the 20%):
whether removing the caller's adapter for a kind the layer lacks, instead of leaving it, is the right default; leaving
it would reopen path 4 for that kind.

The laws of this amendment: F6 (a fresh layer's `Writer`, used in the app's context, reaches no adapter of the app's
host, over `/memory` and `/github`); F1 and F2 probe every value the layer adds, `Writer`, `CodeHost` and the memory
controls included, for "the host is as it was", and hold the "no key at all" check on the adapter values only; the
probe reads each class's own keys (statics) too, and calls each function with the value itself first; K3 holds the
whole export list of every entry point in `package.json`.

**Call 6, 80%, the chief of staff's call, not the owner's (amendment, fix round 2; the owner may overturn it): one writer
service for each kind of write, each built by its layer over that layer's own adapter function.** It replaces call 5's
context swap. The recheck found that call 5's `Context.makeUnsafe<R>` was a cast: over two hosts composed, a program
that commits through GitHub's `Writer` with memory's `Commits` compiled and then died. Now:

- `CodeHost.CommitWriter` and `CodeHost.CommentWriter` replace `CodeHost.Writer`. Each one's value is a `Write.Writer<K>`:
  one `write` that takes only a write of its kind. A host that lacks a kind provides no writer for it, so a program
  that writes that kind keeps the writer in its requirements and does not compile. Composed hosts are typed right:
  each kind's writer writes to the host that gave it.
- The adapter services `Commits` and `Comments` and their value classes go away: they were only the kind markers, and
  the writer now marks the kind. A write needs nothing in `R`.
- A write is `Write<K>`, typed by its kind alone (`Write<"commit">`, `Write<"comment">`): its answer and failures come
  from one kind table in `src/internal/write.ts`. A write holds its ask as data in a `#` field, never a function, so
  a write made by hand through its constructor at run time hands the forger no adapter function: it can only be
  carried out by a writer, which is the door the recorder wraps. `Write.Write.commit` and `Write.Write.comment` stay
  (as the two functions of a `Write` object; fix round 3 below).
- `writerOf(adapter)` in `src/internal/write.ts` makes a kind's writer over one adapter function: the same
  `codehost.<name>` span with the same attributes. No hand list of kinds is left (the recheck's finding 2): a kind is
  one entry of the kind table, one constructor of `Write` and one writer service.
- The README's recorder wraps each kind's writer.

Fix round 3 closes the gap the recheck found here: a write's name, attributes and `answered` came in beside its ask,
so a write built through the run-time constructor could post a real comment while the recorder logged another kind
and repository. Now each kind is its own class (`CommitWrite`, `CommentWrite`) whose constructor takes only the ask,
keeps a copy of it read once through the kind's Schema, and derives the name, attributes and `answered` from that copy.
A writer reads the ask through its kind's `#` field, so a write of the other class fails JavaScript's own brand check
and the host is asked nothing; an ask the Schema refuses throws when the write is made; and an ask with two faces, or
one changed after, is the copy the record describes. F7 holds it, over `/memory` and `/github`, for values built
through the constructor. 85%. The limit, left after three fix rounds: a made write's `name` and `attributes` can be
rewritten with `Object.assign`, and `answered` overridden through a foreign `newTarget` or the prototype, so a record
can still differ from what the host got while the real write goes through
(https://github.com/kamp-us/tea-fabrika/issues/2741).

Doubt (the 20%): two services where there was one means a recorder wraps two; a third kind means a third.

## The forge paths, all four

| #   | Path                                                                                                                                                             | Today                                 | After                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------- |
| 1   | Declare `Context.Service<...>()("@kalfa/codehost/Comments")` and `yield*` it: Effect 4.1.3 keys a service by its string (`Context.ts:408-428`, `self.key = key`) | the adapter's `{ comment }`, callable | a `CommentsAdapter` with no own key and no method |
| 2   | No key at all: `Effect.context<never>()` (`Effect.ts:12025`) gives the whole `Context`, and `mapUnsafe` lists every value                                        | same as 1                             | same as 1                                         |
| 3   | `Object.getOwnPropertySymbols(Write.prototype)` finds `run`; `write[run]()` gives the adapter effect, past `Writer`                                              | the effect                            | no symbol, no method but `answered`               |
| 4   | `CodeHost.writer.write(w)` from the root, with the host's `Comments` in context                                                                                  | a write past the app's recorder       | `writer` is not on the root                       |

Path 2 is why no key-hiding fix works (a random key, a `Symbol` key): the context lists every value it holds. Only
the value itself can be closed.

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "forge",
  "unforgeable|capabilit", "static block", "#private|private field", "opaque": no note rules on this. "forge" hits
  (1807, 1811, 1830, 1873, 1874, 1881, 2350) are about other things.
- `.kalfa/patterns/effect-services-and-layers.md`: define with `Context.Service`, write the type out, no static
  member on a service class, a needed service is in the type. Call 1 keeps all four: the service class gets no static;
  the static blocks sit on the value classes and on `Write`, which are not service classes.
- `.kalfa/patterns/effect-reach-for-what-ships.md`: Effect 4.1.3 ships no sealed or private service. Read
  `node_modules/effect/src/Context.ts:408-460` (key is a string; `of` is identity; `use` reads `get(fiber.context, this)`
  by key) and `node_modules/effect/AGENTS.md` (433 lines; "The string identifier for the service" at `:142`). The
  pinned patch `patches/effect@4.1.3.patch` touches only `arbitrary/model` and `TestConsole`, not `Context`.
- In this repo: today's `packages/pipeline/src/hosted/idempotency.ts:43-70` already uses this very shape: a `#minted`
  field makes a look-alike a type error, and `static { mint = ... }` hands a module `let` the only way to make one. It is
  the frozen version, so this is a precedent, not an import. Oxlint passes it with no rule switched off.
- `kalfa/codehost/src/internal/write.ts`, `Write.ts`, `CodeHost.ts`, `MemoryHost.ts:493-556`,
  `github/CodeHostGitHub.ts:254-268`, `Comment.test-support.ts:330-341`, `HostCommit.test-support.ts:792-803`,
  `CodeHost.test.ts` G3 and G4, `CodeHost.types.test.ts` T4 to T6, `Package.test.ts` K2, and the 2663 and 2664 plans
  (`.kalfa/quests/kalfa-codehost-2663-PLAN.md:44-105` chose `run` as an unmakeable `Symbol`; it was never meant to be
  unfindable).
- `tsconfig.base.json` targets ES2023, so `#` fields and static blocks are native; the package sets
  `erasableSyntaxOnly`, which both pass (they are JavaScript, not TypeScript-only syntax).

## How others do it

- **Elm: an opaque type.** A module exports the type and not its constructor, so only the module can make or open one
  (https://package.elm-lang.org/help/design-guidelines, "opaque types"). `Cmd msg` is the case that matches ours: a
  program builds a command as a value and cannot open it; only the runtime carries it out
  (https://package.elm-lang.org/packages/elm/core/latest/Platform-Cmd). Our `Write` is a `Cmd`, `Writer` the runtime.
  Elm's types are its wall; in JS the types are not, so the run-time wall is the `#` field.
- **Erlang/OTP: an unforgeable reference.** `make_ref()` and a pid cannot be built from data, only handed over
  (https://www.erlang.org/doc/system/data_types.html, "Reference"). The rule is the object-capability one: you can use
  only what you were given. A service key string is data, so in Effect it is forgeable; the value behind it must hold
  the capability.
- **JavaScript: `#` fields and static blocks.** A private field is unreachable by reflection and gives a brand check
  (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes/Private_properties). TC39's static-block
  proposal gives this very use as its example: static blocks run "in the context of the current class declaration,
  with privileged access to private state", with `let getX; class C { #x; static { getX = (obj) => obj.#x; } }`
  (https://github.com/tc39/proposal-class-static-block).
- **Effect.** Effect's answer to "who may do this" is a service in `R`, which we keep. It ships nothing that hides a
  service's value from a caller that names its key, so the value is ours to close.

### The shape not picked: `Writer` captures the adapter functions, the requirements are bare markers

Each adapter builds `writer({ comment })` holding its functions; `Commits` and `Comments` hold an empty marker; a write
holds `#to: (functions) => Effect`. It also closes paths 1 to 3. Rejected, 85%:

- **It splits one fact in two.** "This host offers comments" lives in the marker (what the type checks) and in the
  writer's record (what runs). A layer can give the marker and no function, so `writer` needs a run-time "no such
  kind" branch: a guard the owner ruled out, and an invalid state the types allow.
- **A partial record.** A host with comments only needs `{ commit?: ...; comment?: ... }`, the optional key every
  adapter must remember. Call 1 keeps one value per kind, so presence in the context is the function.
- **A recorder changes nothing either way**, so that is no reason for it.

A WeakMap from value to function (a third shape) is as strong at run time but gives no nominal type, so an object
literal still type-checks as `Comments["Service"]`. Rejected, 90%.

## The shape

```ts
// Sketch. src/internal/write.ts: every part of a write that product code never reaches. No entry point exports it.
import type { CommitId } from "@kalfa/git/CommitId";
import { Context, Effect } from "effect";
import type { Writer } from "../CodeHost.ts"; // type only: the contract stays in CodeHost.ts
import type * as Comment from "../Comment.ts";
import type { HostUnreadable, WriteError } from "../Errors.ts";
import type * as HostCommit from "../HostCommit.ts";

export type Name = "commit" | "comment";
export type Attributes = Readonly<Record<string, string | number | boolean>>;

type Commit = (ask: HostCommit.HostCommit) => Effect.Effect<CommitId, HostCommit.Failure | WriteError>;
type Post = (on: Comment.Target, text: Comment.Text) => Effect.Effect<Comment.Comment, HostUnreadable | WriteError>;

// The readers, set once by each class's static block and never exported: no import reaches them.
let commitOf: (held: CommitsAdapter) => Commit;
let postOf: (held: CommentsAdapter) => Post;
let carry: <A, E, R>(write: Write<A, E, R>) => Effect.Effect<A, E | WriteError, R>;

/** A host's commit function, in a `#` field: no reflection reaches it, and no object literal is one. */
export class CommitsAdapter {
  readonly #commit: Commit;
  constructor(commit: Commit) {
    this.#commit = commit;
  }
  static {
    commitOf = (held) => held.#commit;
  }
}

/** A host's comment function, held the same way. */
export class CommentsAdapter {
  readonly #post: Post;
  constructor(post: Post) {
    this.#post = post;
  }
  static {
    postOf = (held) => held.#post;
  }
}

export class Commits extends Context.Service<Commits, CommitsAdapter>()("@kalfa/codehost/Commits") {}
export class Comments extends Context.Service<Comments, CommentsAdapter>()("@kalfa/codehost/Comments") {}

export class Write<A, out E, out R> {
  readonly #to: Effect.Effect<A, E | WriteError, R>;
  readonly #answered: (answer: A) => Attributes;
  readonly name: Name;
  readonly attributes: Attributes;

  private constructor(/* as today */) {}

  answered(answer: A): Attributes {
    return this.#answered(answer);
  }

  static {
    carry = (write) => write.#to;
  }

  static commit(ask: HostCommit.HostCommit): Write<CommitId, HostCommit.Failure, Commits> {
    return new Write("commit", /* attributes as today */, Commits.use((held) => commitOf(held)(ask)), /* as today */);
  }

  static comment(on: Comment.Target, text: Comment.Text): Write<Comment.Comment, HostUnreadable, Comments> {
    return new Write("comment", /* as today */, Comments.use((held) => postOf(held)(on, text)), /* as today */);
  }
}

/** The one way a write is carried out: as `CodeHost.writer` is today, with `carry(write)` for `write[run]()`. */
export const writer: Writer["Service"] = {
  write: (write) =>
    carry(write).pipe(
      Effect.tap((answer) => Effect.annotateCurrentSpan(write.answered(answer))),
      Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes }),
    ),
};
```

```ts
// Sketch. src/Write.ts: the public module, now a re-export. Its doc comment stays.
export { Write } from "./internal/write.ts";
export type { Attributes, Comments, Commits, Name } from "./internal/write.ts";
```

```ts
// Sketch. src/CodeHost.ts: `CodeHost`, `make` and the `Writer` contract stay; `writer` and the `run` import go.

// src/MemoryHost.ts, the layer's write wiring:
const commits = new CommitsAdapter((ask) => Ref.modify(cell, step("commit", (now) => commit(now, ask))).pipe(...));
const comments = new CommentsAdapter((on, text) => Ref.modify(cell, step("comment", (now) => comment(now, on, text))).pipe(...));
Context.add(CodeHost.Writer, writer), Context.add(Commits, commits), Context.add(Comments, comments);

// src/github/CodeHostGitHub.ts:
Context.add(CodeHost.Writer, writer), Context.add(Comments, new CommentsAdapter((on, text) => ask(comment(on, text))));
```

Rules the build keeps:

- **The three readers are `let`s that the file never exports,** each set in a static block before any write exists
  (a static block runs when the class is defined). F5 holds the file's exports to the six names below.
- **No public member on an adapter value or a write gives a function of the host.** A write keeps `name`,
  `attributes` and `answered`; nothing else. The README's recorder needs no more.
- **`Commits.of(...)` goes away from the adapters**; `new CommitsAdapter(fn)` replaces it. `Commits.of` is identity,
  so it would still type-check with an adapter value; it is just no longer needed.
- **A test stand-in is an adapter value too:** `countingCommits` and `countingComments` return
  `new CommitsAdapter(...)` and `new CommentsAdapter(...)`.
- **Nothing a caller writes changes:** `writer.write(Write.Write.comment(on, text))` on a `Writer` from the context,
  the same types, errors and spans. Only `CodeHost.writer` is gone from the root.

## One value, traced

A comment `text` on `on = OnIssue(id)`, over `MemoryHost.layer(host, values)` with the app's recorder over its `Writer`.

1. The layer builds `comments = new CommentsAdapter(post)`. `post` lands in `#post`; the static block ran when the
   module loaded, so `postOf` is set. The context maps `"@kalfa/codehost/Comments"` to `comments`.
2. The program calls `Write.Write.comment(on, text)`. The write's `#to` is `Comments.use((held) => postOf(held)(on, text))`.
   Nothing runs yet. Its public keys are `name` and `attributes`; its prototype holds `constructor` and `answered`.
3. The program yields the context's `Writer`, the recorder, which calls the adapter's `writer.write(write)`, which calls
   `carry(write)` (the static block's reader, in the same file) and gets `#to`. The span opens.
4. `#to` runs: `Comments.use` finds `comments` by its key, `postOf(comments)` gives `post`, `post(on, text)` posts.
   The comment comes back; `answered` puts its id and link on the span; the recorder sees `name`, `attributes` and the
   exit.
5. The forger, beside it: `Effect.serviceOption(Mine)` with `Mine` keyed `"@kalfa/codehost/Comments"` gives
   `Some(comments)`, the very value. `Reflect.ownKeys(comments)` is `[]`; its prototype has only `constructor`, and
   `new comments.constructor(fn)` makes a new adapter of the forger's own `fn`, which writes nowhere. `postOf` is a
   module `let` it cannot import. `CodeHost.writer` is undefined. The host holds one comment, the program's.

## Generators

The forge laws reuse the package's existing scenes, so every ask and target class those reach is one the forge is
tried with (`commitScene`, `src/HostCommit.test-support.ts:128`; `commentScene`, `src/Comment.test-support.ts:86`).

- `(a)` a hand-declared service keyed `"@kalfa/codehost/Comments"`, over `/memory`, with a drawn target and text
- `(b)` a hand-declared service keyed `"@kalfa/codehost/Commits"`, over `/memory`, with a drawn ask
- `(c)` the `Comments` key over `/github` on the fake (`commentSubject`, `src/github/CodeHostGitHub.test-support.ts:851`)
- `(d)` the `Commits` key over `/github`: the layer offers none, so the forge gets `None`
- `(e)` no key: every value of `Effect.context<never>()`'s `mapUnsafe`, over each layer
- `(f)` a commit write from `Write.commit`, drawn
- `(g)` a comment write from `Write.comment`, drawn
- `(r)` reaches the check: the forged value is `toBe` the very value the package's own `Comments` or `Commits` key
  finds in the same context, so the forge truly gets the adapter's value and only its contents are closed. Without
  `(r)` a forge law could pass because the forge found nothing.

Both F1 and F2 run `(r)` first and fail with "the forge reaches the adapter's value" if it does not hold.

## Laws

A shared helper, `src/Write.test-support.ts` (test support, not product): `reachable(value)` lists every key, symbols
included, of the value and of each prototype up to `Object.prototype`, with its value; `probe(value, args)` calls each
function among them but `constructor` with `args`, and runs every result that `Effect.isEffect` says is an Effect
(`Effect.exit`, so a failure is fine).

| Law    | Kind                   | File                                | Inputs                                             | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Plant that turns it red                                                                                                                                                                                                                                                        |
| ------ | ---------------------- | ----------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1     | test, `it.effect.prop` | `src/MemoryHost.test.ts`            | `(a)`, `(b)`, `(e)`, `(r)`; draws from both scenes | over `MemoryHost.layer`, a hand service with each key reaches the very value (`(r)`); the value has no own key and its prototypes only `constructor`; `probe` with the drawn ask, or target and text, leaves the host as it was (`MemoryHost`'s `get`, before and after); the same for every value `(e)` finds that is a `CommitsAdapter` or `CommentsAdapter`                                                                                                                                                                       | (p1) `CommentsAdapter` keeps the function in a public `readonly post` field; (p2) `Comments` is `Context.Service<Comments, { comment: Post }>` again with `Comments.of({ comment })`; (p3) a public method `post(on, text)` on `CommentsAdapter`; each also in the commit form |
| F2     | test, `it.effect.prop` | `src/github/CodeHostGitHub.test.ts` | `(c)`, `(d)`, `(e)`, `(r)`; `commentScene`         | over `CodeHostGitHub.layer` on the fake, `(c)` reaches the very value and `probe` leaves `commentSubject.comments` empty and `sent` with no `POST`; `(d)` gives `None`                                                                                                                                                                                                                                                                                                                                                               | (p1) and (p2) in `/github`'s wiring; (p4) `/github` adds `Context.add(Commits, ...)` with a stub (then `(d)` is `Some`)                                                                                                                                                        |
| F3     | test, `it.effect.prop` | `src/Write.test.ts` (new)           | `(f)`, `(g)`                                       | a write's own keys are exactly `name` and `attributes`; its prototype's keys are exactly `constructor` and `answered`, no symbol; `answered(a)` for a drawn answer is no Effect; `probe(write, [])` runs no Effect; `write.constructor` is `Write`                                                                                                                                                                                                                                                                                   | (p5) put `[run]()` back on `Write`; (p6) a public `get effect()` that gives `#to`; (p7) store `to` in a public field                                                                                                                                                           |
| F4     | test, `it.effect.prop` | `src/Write.test.ts`                 | `(f)`, `(g)` over `/memory`                        | the README's recorder (a `Writer` built over the context's one with `Layer.effect`) sees each drawn write once, with its `name` and `attributes`, and the host holds what it wrote                                                                                                                                                                                                                                                                                                                                                   | (p8) the memory layer gives `Writer` but `Write.comment`'s effect runs at construction (`Effect.runSync` in the constructor); (p9) `writer` skips `carry` and the recorder's `inner.write`                                                                                     |
| F5     | test, scenario         | `src/Package.test.ts` (K3)          | none: a module's export list is one fixed value    | `Object.keys` of the root's `CodeHost` is `CodeHost`, `Writer`, `make`; of `src/internal/write.ts` is `Comments`, `CommentsAdapter`, `Commits`, `CommitsAdapter`, `Write`, `writer`; of `Write.ts` is `Write`                                                                                                                                                                                                                                                                                                                        | (p10) `export const writer` back in `CodeHost.ts`; (p11) `export { carry }` (or `postOf`, `commitOf`) from `internal/write.ts`                                                                                                                                                 |
| T7     | type                   | `src/CodeHost.types.test.ts`        | none: types                                        | `keyof Write.Comments["Service"]` and `keyof Write.Commits["Service"]` are `never`; `@ts-expect-error` an object literal `{ comment }` as `Write.Comments["Service"]`; `keyof Write.Write<A, E, R>` is `"name" \| "attributes" \| "answered"`; `keyof typeof Codehost.CodeHost` is `"CodeHost" \| "Writer" \| "make"`; `@ts-expect-error` `Codehost.CodeHost.writer`; a program that yields a hand `Mine` keyed `"@kalfa/codehost/Comments"` keeps `Mine` in `R` over `MemoryHost.layer` (`@ts-expect-error` on `Effect.runPromise`) | (p2), (p5), (p10); (p12) `CommentsAdapter` becomes an `interface` with no `#` field                                                                                                                                                                                            |
| G3, G4 | test, existing         | `src/CodeHost.test.ts`              | as today                                           | the core writes once, unchanged; `CodeHost.writer` becomes the internal `writer`                                                                                                                                                                                                                                                                                                                                                                                                                                                     | as today                                                                                                                                                                                                                                                                       |
| T4, T6 | type, existing         | `src/CodeHost.types.test.ts`        | as today                                           | T4's `CodeHost.writer` line becomes `expectTypeOf(writer).toEqualTypeOf<CodeHost.Writer["Service"]>()` with `writer` from `internal/write.ts`; T6's `Codehost.Write.run` line stays an `@ts-expect-error`                                                                                                                                                                                                                                                                                                                            | as today                                                                                                                                                                                                                                                                       |

Every other law of the package (H1 to H10, W1 to W6, J1 to J4, M1 to M4, K1, K2) runs unchanged and stays green: they
are the proof that nothing a caller writes changed.

Why F5 and T7 use no generated input: a module's export list and a type are each one fixed thing; there is no class of
input to draw.

No host-only law: everything runs in memory or on `@kalfa/github/test`'s fake.

## Files

| File                                                                       | What changes                                                                                                                                                                                                                                                                                                              | Product lines expected                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `kalfa/codehost/src/internal/write.ts`                                     | `CommitsAdapter`, `CommentsAdapter`, the three readers, `Write` and `writer` moved in, `Name` and `Attributes`; `run` gone                                                                                                                                                                                                | about 140 (about 110 moved from `Write.ts` and `CodeHost.ts`) |
| `kalfa/codehost/src/Write.ts`                                              | a re-export of `Write` and the types, its doc comment kept                                                                                                                                                                                                                                                                | about 10 left of 115                                          |
| `kalfa/codehost/src/CodeHost.ts`                                           | `writer` and the `run` import go; the doc comments say adapters take `writer` from the internal file                                                                                                                                                                                                                      | about 20 removed                                              |
| `kalfa/codehost/src/MemoryHost.ts`                                         | the write wiring: `new CommitsAdapter`, `new CommentsAdapter`, `writer` from internal                                                                                                                                                                                                                                     | about 6                                                       |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`                              | the same, for comments                                                                                                                                                                                                                                                                                                    | about 3                                                       |
| `kalfa/codehost/src/index.ts`                                              | the `CodeHost` line's doc: "and `make`, which wraps an adapter's reads"                                                                                                                                                                                                                                                   | 1                                                             |
| `kalfa/codehost/src/Comment.test-support.ts`, `HostCommit.test-support.ts` | stand-ins return adapter values                                                                                                                                                                                                                                                                                           | test, about 4 each                                            |
| `kalfa/codehost/src/Write.test-support.ts`                                 | new: `reachable`, `probe`                                                                                                                                                                                                                                                                                                 | test, about 50                                                |
| `kalfa/codehost/src/Write.test.ts`                                         | new: F3, F4                                                                                                                                                                                                                                                                                                               | test, about 110                                               |
| `kalfa/codehost/src/MemoryHost.test.ts`                                    | F1                                                                                                                                                                                                                                                                                                                        | test, about 60                                                |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts`                         | F2                                                                                                                                                                                                                                                                                                                        | test, about 50                                                |
| `kalfa/codehost/src/Package.test.ts`                                       | F5 as K3                                                                                                                                                                                                                                                                                                                  | test, about 20                                                |
| `kalfa/codehost/src/CodeHost.types.test.ts`                                | T7; T4's `writer` line                                                                                                                                                                                                                                                                                                    | test, about 45                                                |
| `kalfa/codehost/src/CodeHost.test.ts`                                      | G3 and G4 import `writer` from internal                                                                                                                                                                                                                                                                                   | test, about 4                                                 |
| `kalfa/codehost/README.md`                                                 | "Write: a host commit" bullet on types only, now "and the services' values hold nothing a program can call"; "Recording a write" says a program reaches no write but through the context's `Writer`; "An adapter's side" sketch uses `new CommentsAdapter`, `new CommitsAdapter` and `writer` from `../internal/write.ts` | prose, about 15                                               |

`kalfa/codehost/GLOSSARY.md`: no change. `CommitsAdapter` and `CommentsAdapter` are words of the adapter's side
inside this package; no caller of the package sees them, and the glossary holds only caller words.

Overlap with the grant lane (https://github.com/kamp-us/tea-fabrika/pull/2701, ticket 1967): it touches
`MemoryHost.ts` (a new `grants` layer and its import line), `README.md`, `GLOSSARY.md`, `MemoryHost.test.ts`,
`Package.test.ts`, `index.ts` and `CodeHostTest.ts`. None of its hunks is in the write wiring (`layer`'s
`Context.add` lines), `Write.ts`, `CodeHost.ts` or `internal/write.ts`. Expect small text conflicts in the import line
of `MemoryHost.ts`, the README and `index.ts`; whichever lands second rebases with plain git.

## Size

One pull request of about 180 product lines (most of them moved) and about 400 test lines, about two agent hours for
laws and build. Commits, each one that lands whole:

1. **The laws, red.** F1 to F5, T7, `Write.test-support.ts`, the T4 line. F1, F2, F3, F5 and T7 are red on main by
   paths 1 to 4; F4 is green on main (it guards that the fix keeps recording).
2. **The build.** `internal/write.ts`, `Write.ts`, `CodeHost.ts`, both adapters, the stand-ins, G3 and G4's import.
   Every law green.
3. **The README and `index.ts` lines.**

## What this plan cannot tell

- **A program that rewrites shared built-ins can still do anything.** One that patches `Effect.withSpan`, or
  `Context`'s service prototype `use` before codehost loads, runs in the same JS realm. Closing that takes a hardened
  realm (SES `lockdown()`), which is far past this ticket and the owner's bar.
- **A relative import across packages into `kalfa/codehost/src/internal/write.ts` still gets `writer`** and so skips
  the app's recorder. The exports map stops `@kalfa/codehost/...` paths; whether `layer-rules.json` stops a relative
  path from another package was not checked here. It is the same wall every `internal/` file stands on.
- **`new write.constructor(...)` makes a write of the caller's own effect.** It runs only the caller's code, under a
  `codehost.<name>` span the recorder sees; it reaches no adapter. A recorder may log such a write as real. A
  run-time-private constructor would need a guard, which the owner ruled out; left as is.
- Whether the reviewer accepts the static block as the Effect way is a taste call this plan cannot settle.

## Open questions

None for the owner. The calls above are mine, each with its why; the lead can overrule call 2 (dropping the public
`writer`) if a caller outside this package is planned.

## Findings

- **The memory host's controls are forgeable by the same key trick.** `MemoryHost` is keyed
  `"@kalfa/codehost/MemoryHost"` (`kalfa/codehost/src/MemoryHost.ts:486`), and its `update` takes any step, `comment`
  and `commit` included, so a program over `/memory` can post past `Writer`. The README says "the controls sit on
  `MemoryHost` and never on `CodeHost` or `Writer`, so product code cannot call them" (`kalfa/codehost/README.md:170`),
  which overstates it. It reaches no real host, so it is not this ticket; the README line wants "cannot call them
  without forging its key", or a ticket if it matters.
