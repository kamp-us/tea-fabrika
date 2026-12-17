Approved by the lead agent, builds ticket 1950, the CodeHost service, its reads, memory adapter and laws; body 52292ca27b3d
Plancheck-Version: 3

# Plan: @kalfa/codehost, read a change request from a host held in memory (ticket 1950)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket
is https://github.com/kamp-us/tea-fabrika/issues/1950, a GitHub issue, so its pull request says `Closes #1950`
and carries no `fabrika close ticket` line. One pull request, one slice. It makes the package `kalfa/codehost/`,
which holds only its glossary on main today. No slice of the ticket has landed. Its two blockers are closed:
https://github.com/kamp-us/tea-fabrika/issues/1839 (Config) and https://github.com/kamp-us/tea-fabrika/issues/1932
(Git).

```ts
// The whole idea, a sketch. A caller yields CodeHost and asks one read; each read gives its own type back.
import { CodeHost, Read, ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import * as MemoryHost from "@kalfa/codehost/memory";

const program = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const one = yield* host.get(Read.changeRequest(id)); // Option<ChangeRequest>
  const open = yield* host.get(
    Read.changeRequests(repo, new ChangeRequest.Filter({ states: ["Draft", "Open"] })),
  ); // ReadonlyArray<ChangeRequest>, by number
  return { one, open };
}); // Effect<..., HostUnavailable | HostRefused | HostUnreadable | TooMany, CodeHost>

// The adapter fills one typed function per kind of read: no cast, no switch.
CodeHost.make(reads, settings); // CodeHost["Service"], with the span, the limit and the guards
MemoryHost.layer(MemoryHost.empty, settings); // Layer<CodeHost | MemoryHost>
CodeHostTest.suite("memory", subject, { runs: 100 }); // the laws every adapter passes, run on /memory here
```

## Doubts, read first

The owner is away, so every call is taken. Two are under 80%:

- **The three host errors carry no cause in this ticket, 75%.** The ticket fixes the core's imports at
  `@kalfa/git` and `@kalfa/config`. A cause that may quote GitHub's text must be `Hidden.Cause` from
  `@kalfa/diagnostics` (`.kalfa/patterns/effect-errors-keep-their-cause.md`), a third import. `/memory` has
  no cause to give. So the errors hold plain fields now, and the GitHub ticket
  (https://github.com/kamp-us/tea-fabrika/issues/1969) adds `cause: Schema.optional(Hidden.Cause)` and the
  diagnostics edge. Errors are never stored (Code hosting records nothing), so adding the field later
  loses no fact. What would settle it: the 1969 plan, once it maps `GitHubError`.
- **A repository path is compared as exact text, 75%.** GitHub treats `kamp-us/Tea-Fabrika` and
  `kamp-us/tea-fabrika` as one repository; this package does not know that. The core's guards compare the
  path a caller asked with the path in the answer, so the GitHub adapter must build each id from the asked
  path, not from GitHub's `full_name`. Written into "What the next tickets need". What would settle it: a
  run of 1969's laws on `@kalfa/github/test` with a path in another letter case.

## Searched first

- The ticket, its parent https://github.com/kamp-us/tea-fabrika/issues/1755 (the protocol, its rulings,
  the type sketch in its comment, and the owner's answers on host settings and `markMerged`), and the
  issues it cites: https://github.com/kamp-us/tea-fabrika/issues/1869 (ruling 8, refs in full),
  https://github.com/kamp-us/tea-fabrika/issues/1870 (`HostUnavailable` keeps its name, no Ledger reason),
  https://github.com/kamp-us/tea-fabrika/issues/1896 (the app sets a `ready`'s author from a linked host
  account), and Delivery's protocol https://github.com/kamp-us/tea-fabrika/issues/1760 (self-approval,
  `target = "main"` in its settings).
- The tickets this one blocks, for what they need from it: 1955, 1957, 1961, 1962, 1963, 1967, 1969,
  2248, 2264 and 2283 (all open).
- Decisions 1712, 1715, 1746, 1788, 1799, 1807 and 1882, read whole.
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and every
  `kalfa/*/GLOSSARY.md` for "change request id", "numeric id", "host account", "codehost", "read value" and
  "correlated|as unknown as". Hits: Identity's glossary (an outside account is known by its numeric id,
  never its login), decision 1788, Code hosting's and the map's glossary, 0017, 1799, 1882. No note
  settles the shape of a read value or a change request id.
- The code as built on main: `kalfa/git/src/` (`CommitId.ts`, `Ref.ts`, `Settings.ts`, `Repository.ts`'s
  `Raw` and `make`, `MemoryRepository.ts`'s plain `Store` and `MemoryStore` service, `RepositoryTest.ts`),
  `kalfa/secrets/` (the newest core plus `/memory` plus `/test` package, its `Settings.ts`, `StoreTest.ts`
  and `Package.test.ts`), `kalfa/github/src/Settings.ts`, `kalfa/config/src/SettingGroup.ts` (`Values`
  keys a setting by the last word of its name), `layer-rules.json`, `boundary-rules.json`,
  `oxlint-plugins/layers.test.ts`, `oxlint-plugins/no-type-assertions.ts`, `oxlint-plugins/no-static-layer.ts`
  and the `kalfa/git` and `kalfa/secrets` blocks of `.oxlintrc.json`.
- Installed versions in `pnpm-workspace.yaml`'s catalog and `pnpm-lock.yaml`: `effect` 4.1.3 (with the
  repo's own Effect patch), `@effect/vitest` 4.1.3, `typescript` 7.0.2, `vitest` 5.1.2. Read in
  `node_modules/effect`: `AGENTS.md` whole, `src/Request.ts` (`Request<out A, out E, out R>`, `Request.Class`),
  `src/Schema.ts` (`Schema.Class` extends `Data.Class`, so its values are equal by their fields), `src/Hash.ts`
  (`Hash.number`), `src/Equal.ts` (a class may set `[Equal.symbol]` and `[Hash.symbol]`).
- A search finds both versions: `next/packages/libfabrika/src/codehost/CodeHost.ts` is `next/`'s own code
  host (pinned reads and squash merges, layer row `next-codehost`). It is not this package, shares no
  file with it, and nothing here imports or changes it.

## How others do it

- **Elm's `Http`** (not fetched; from the published `elm/http` 2.0 API): a request value carries its
  `Expect a`, the decoder that fixes its answer's type, so one `Http.request` runs any request and each
  gives its own type. This plan's `Read<A>` does the same: the read value carries the function that turns
  the adapter's answers into its `A`.
- **Effect's `Request`** (read in the installed `src/Request.ts`): a request value is typed by its
  answer, `Request<A, E, R>`, and `Effect.request(request, resolver)` runs it. It descends from Haxl
  (Facebook's data-fetching library, not fetched). It is not taken here: one resolver answers one request
  type, so one resolver for every kind of read must switch on the request's tag, and the ticket forbids a
  switch at the adapter.
- **Octokit and go-github** (not fetched): one typed method per endpoint, each with its own answer type.
  That is the adapter side here (`Reads`, one typed function per kind), and the 1969 GitHub entry point
  declares one GitHub route per function.
- **Erlang/OTP** has no part for this; nothing was looked up there.
- **OpenTelemetry's version control names** (fetched,
  https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/): `vcs.change.id` for a change
  request's number, `vcs.change.state` with the values `open`, `wip`, `merged` and `closed`, and
  `vcs.repository.name` for the name alone, never the owner. So a repository path goes in
  `kalfa.codehost.repository`, and `Draft` is written `wip`.

## The type question, settled

The ticket asks whether the helper that makes a `Read` still needs its one cast. **It does not, and it
cannot have one:** `fabrika/no-type-assertions` (`.oxlintrc.json` line 45, `oxlint-plugins/no-type-assertions.ts`)
refuses `x as unknown as T` in every file, so the protocol sketch's helper would fail the repo's own lint.
The cast came from one generic helper, `read(kind)`, that indexed the adapter's functions by a generic key,
which TypeScript cannot correlate with the arguments. This plan writes each constructor by hand, each one
line over its own typed adapter function, so every type comes from a signature and nothing is cast. A
sixth kind of read is one more constructor of the same shape. Lint law L1 holds it; type law T1 holds that
each read still gives its own type. 90%.

## The shape

Every block is a sketch: the names, fields and types are the plan; the bodies are the build's. Every class
carries the brand parameter, as `kalfa/git` does, since `schemaClassMissingBrand` is an error in the
package's `tsconfig.json`. No file uses a constructor parameter property: `erasableSyntaxOnly` is on.

```ts
// kalfa/codehost/src/RepositoryPath.ts
// Two parts or more split by "/", none empty, "." or ".."; no space, control character or lone surrogate;
// the text is never trimmed and keeps its letter case.
export const RepositoryPath = Schema.String.check(
  Schema.makeFilter(isPath, { title: "a repository path" }),
).pipe(Schema.brand("@kalfa/codehost/RepositoryPath"));
export type RepositoryPath = typeof RepositoryPath.Type;
```

```ts
// kalfa/codehost/src/HostAccount.ts
export const AccountId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/AccountId"),
);

/** A name the host knows. Two are the same when their ids are; `name` is only shown. */
export class HostAccount extends Schema.Class<HostAccount, { readonly brand: unique symbol }>(
  "@kalfa/codehost/HostAccount",
)({ id: AccountId, name: Schema.String }) {
  [Equal.symbol](that: unknown): boolean {
    return Schema.is(HostAccount)(that) && that.id === this.id;
  }
  [Hash.symbol](): number {
    return Hash.number(this.id);
  }
}
```

```ts
// kalfa/codehost/src/ChangeRequest.ts
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";

export const ChangeNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/ChangeNumber"),
);

/** This package's own id of a change request: Delivery and Incidents import it. Equal by its fields. */
export class ChangeRequestId extends Schema.Class<
  ChangeRequestId,
  { readonly brand: unique symbol }
>("@kalfa/codehost/ChangeRequestId")({ repository: RepositoryPath, number: ChangeNumber }) {}

/** A source branch says which repository it is in: a fork's is another than the target's. */
export class SourceBranch extends Schema.Class<SourceBranch, { readonly brand: unique symbol }>(
  "@kalfa/codehost/SourceBranch",
)({ repository: RepositoryPath, name: Ref.BranchName }) {
  get ref(): Ref.RefName {
    return Ref.toRef(this.name);
  } // git's full ref, refs/heads/<name>
}

// The fields every class has. The target branch sits in the id's repository.
const fields = {
  id: ChangeRequestId,
  source: SourceBranch,
  target: Ref.BranchName,
  newest: CommitId,
  title: Schema.String,
  description: Schema.String, // "" when the host has none
  author: HostAccount, // the host account that opened it
};

export class Draft extends Schema.TaggedClass<Draft, { readonly brand: unique symbol }>()(
  "Draft",
  fields,
) {}
export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()(
  "Open",
  fields,
) {}
export class Merged extends Schema.TaggedClass<Merged, { readonly brand: unique symbol }>()(
  "Merged",
  {
    ...fields,
    mergedAs: CommitId,
  },
) {}
export class Closed extends Schema.TaggedClass<Closed, { readonly brand: unique symbol }>()(
  "Closed",
  fields,
) {}

export const ChangeRequest = Schema.Union([Draft, Open, Merged, Closed]);
export type ChangeRequest = typeof ChangeRequest.Type;

export const State = Schema.Literals(["Draft", "Open", "Merged", "Closed"]);

/** Which change requests of one repository a list read gives. No key: all of them. */
export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Filter",
)({
  states: Schema.optionalKey(Schema.NonEmptyArray(State)),
  source: Schema.optionalKey(SourceBranch),
}) {
  matches(changeRequest: ChangeRequest): boolean; // its state is listed (or no list), its source equals (or none)
}
```

```ts
// kalfa/codehost/src/Errors.ts. A read fails with one of four; none ever means "empty".
export class HostUnavailable extends Schema.TaggedError<HostUnavailable, { readonly brand: unique symbol }>()(
  "HostUnavailable", {},
) {}   // the host could not answer now; a retry may help
export class HostRefused ... ("HostRefused", {})       // the host said no: access, or not allowed
export class HostUnreadable ... ("HostUnreadable", {}) // an answer this package cannot read, or one that is not about what was asked
export class TooMany ... ("TooMany", { most: Schema.Int }) // a list longer than codehost.list.most; never cut
export type ReadError = HostUnavailable | HostRefused | HostUnreadable | TooMany;
```

```ts
// kalfa/codehost/src/Settings.ts
export const Most = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("@kalfa/codehost/Most"),
);
export const listMost = Setting.make("codehost.list.most", Most).pipe(
  Setting.withDefault(Most.make(500)),
  Setting.withDescription(
    "The most change requests one list read gives. A longer list fails with TooMany; it is never cut.",
  ),
);
export const all = [listMost] as const;
export type Values = Pick<SettingGroup.Values<typeof all>, "most">; // { readonly most: Most }
```

```ts
// kalfa/codehost/src/Read.ts
export type Name = "changeRequest" | "changeRequests";

/** What an adapter fills: one typed function per kind of read. `most` lets it stop paging past most + 1. */
export interface Reads {
  readonly changeRequest: (
    id: ChangeRequestId,
  ) => Effect.Effect<Option.Option<ChangeRequest>, ReadError>;
  readonly changeRequests: (
    repository: RepositoryPath,
    filter: Filter,
    most: Most,
  ) => Effect.Effect<ReadonlyArray<ChangeRequest>, ReadError>;
}

/** A question to the host, as a value, whose answer has its own type. Only its own constructors make one. */
export class Read<out A> {
  readonly name: Name;
  readonly attributes: Readonly<Record<string, string>>; // the span's attributes before the answer
  readonly from: (reads: Reads, most: Most) => Effect.Effect<A, ReadError>;
  private constructor(
    name: Name,
    attributes: Readonly<Record<string, string>>,
    from: Read<A>["from"],
  );

  // One read of one change request: none when the host has none. An answer for another id is HostUnreadable.
  static changeRequest(id: ChangeRequestId): Read<Option.Option<ChangeRequest>>;

  // A repository's change requests that pass the filter, ordered by number. Past `most`: TooMany. An item
  // of another repository, or one the filter does not pass: HostUnreadable.
  static changeRequests(
    repository: RepositoryPath,
    filter: Filter,
  ): Read<ReadonlyArray<ChangeRequest>>;
}
```

The private constructor makes `Read` nominal: an object literal is not a `Read`, so a caller cannot make
one with a made-up answer type (T1). The answer's own span attributes (`found`, state, count) are written
inside `from`, so they land on `get`'s span.

```ts
// kalfa/codehost/src/CodeHost.ts
export class CodeHost extends Context.Service<
  CodeHost,
  { readonly get: <A>(read: Read<A>) => Effect.Effect<A, ReadError> }
>()("@kalfa/codehost/CodeHost") {}

/** Wraps an adapter's reads: one `codehost.get` span per call, and the list limit from the settings. */
export const make = (reads: Reads, settings: Settings.Values): CodeHost["Service"] => ({
  get: (read) =>
    read.from(reads, settings.most).pipe(
      Effect.withSpan("codehost.get", {
        attributes: { "kalfa.codehost.read": read.name, ...read.attributes },
      }),
    ),
});
```

```ts
// kalfa/codehost/src/MemoryHost.ts, the /memory entry point. It imports only the core's files.
/** A host as a plain value: change requests by id, and the reads made to fail. */
export interface Host {
  readonly changeRequests: HashMap.HashMap<ChangeRequestId, ChangeRequest>;
  readonly failing: ReadonlyMap<Read.Name, ReadError>;
}
export const empty: Host;
export class BadHost extends Schema.TaggedError<BadHost, { readonly brand: unique symbol }>()("BadHost", {
  reason: Schema.Literals(["held", "not held"]),
}) {}
export const add: (host: Host, changeRequest: ChangeRequest) => Result.Result<Host, BadHost>;    // "held" if the id is
export const change: (host: Host, changeRequest: ChangeRequest) => Result.Result<Host, BadHost>; // "not held" if it is not
export const fail: (host: Host, name: Read.Name, error: ReadError) => Host;
export const answer: (host: Host, name: Read.Name) => Host;                                     // that read answers again

/** The controls: read the host, and take one step on it. A step that fails changes nothing. */
export class MemoryHost extends Context.Service<
  MemoryHost,
  {
    readonly get: Effect.Effect<Host>;
    readonly update: (step: (host: Host) => Result.Result<Host, BadHost>) => Effect.Effect<void, BadHost>;
  }
>()("@kalfa/codehost/MemoryHost") {}

export const layer: (host: Host, settings: Settings.Values) => Layer.Layer<CodeHost | MemoryHost>;
```

The controls sit on `MemoryHost`, never on `CodeHost`, so product code cannot call them (the owner's rule
for `markMerged` on 1755, applied to every control). `/memory` answers every change request exactly as held,
ignores `most` (the core counts), and gives `[]` for a repository it holds nothing for.

```ts
// kalfa/codehost/src/CodeHostTest.ts, the /test entry point: the laws every adapter passes.
export interface Subject<R> {
  /** A new host holding these change requests, with these settings: one for each run of each law. */
  readonly host: (held: ReadonlyArray<ChangeRequest>, settings: Settings.Values) => Layer.Layer<CodeHost | R>;
  /** The host changes a change request it holds, as a person or the host itself would. */
  readonly change: (changeRequest: ChangeRequest) => Effect.Effect<void, never, R>;
  /** One kind of read fails from now on with this error, or answers again with none. */
  readonly fail: (name: Read.Name, error: Option.Option<ReadError>) => Effect.Effect<void, never, R>;
}
export const suite: <R>(name: string, subject: Subject<R>, options: { readonly runs: number; readonly timeout: number }) => void;
```

The package's entry points: `.` (`src/index.ts`: the modules `CodeHost`, `Read`, `ChangeRequest`,
`HostAccount`, `RepositoryPath`, `Errors`, `Settings`), `./memory`, `./test` and `./package.json`, as
`kalfa/secrets` has them.

## One value traced: one change request, read

1. Delivery holds `id = new ChangeRequestId({ repository: "kamp-us/tea-fabrika", number: 2392 })`.
2. `Read.changeRequest(id)` makes a `Read<Option<ChangeRequest>>` named `changeRequest`, with the attributes
   `kalfa.codehost.repository = "kamp-us/tea-fabrika"` and `vcs.change.id = "2392"`.
3. `host.get(read)` opens the span `codehost.get` with `kalfa.codehost.read = "changeRequest"` and those
   two, then runs `read.from(reads, 500)`.
4. `from` calls the adapter's `reads.changeRequest(id)`. `/memory` reads its host value and finds a `Merged`
   with `source = { repository: "a-fork/tea-fabrika", name: "fix-x" }`, `target = "main"`, `newest = d944...`,
   `mergedAs = 7c1e...` and `author = { id: 8812, name: "someone" }`.
5. The guard checks the answer's `id` equals the asked one: it does. A different one would fail
   `HostUnreadable`.
6. `from` annotates `kalfa.codehost.found = true` and `vcs.change.state = "merged"`, and answers
   `Option.some(merged)`. No title, description or account goes in the span.
7. Delivery's self-approval later compares a reviewer's `HostAccount` with `merged.author` by
   `Equal.equals`: same id, same account, whatever the name shows.
8. To push or read git, Delivery takes `merged.source.ref`, which is `refs/heads/fix-x`, the full ref
   ruling 8 asks for.

## Every caller's need, traced

| Caller                   | What it needs from this ticket                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delivery, 2248 and 2264  | `ChangeRequestId` as a type in its entries; a change request's class, target branch and newest commit; `HostAccount` equal by id for self-approval; `/memory` with controls for its own tests |
| Incidents, 2283          | `ChangeRequestId` imported as a type only                                                                                                                                                     |
| Watch, 1957              | `Read` values `watch` can take as `get` does; answers that compare with `Equal.equals` (every value is a `Schema.Class`, lists ordered by number so the same answer is equal)                 |
| Reviews and checks, 1955 | `HostAccount` for a reviewer; the `TooMany` limit and the `Reads` shape to add two functions to                                                                                               |
| Open and close, 1963     | the change request classes and `ChangeRequestId`; a `Filter` by states and source for `openOrFind`; `MemoryHost` to add `markMerged` and an unclear-write control to                          |
| GitHub, 1969             | `Reads` to fill, `make`, the four errors to map into, and `CodeHostTest.suite` to run on `@kalfa/github/test`                                                                                 |

## What the next Code hosting tickets need from it

- **1969 (GitHub):** fill `Reads` over the two routes; build each id from the asked repository path, never
  from `full_name` (doubt two); stop paging once it holds `most + 1`; map a null `body` to `""`; decide what
  a deleted fork's source branch is, since GitHub gives `head.repo: null` then and a source branch must name
  its repository (lean: `HostUnreadable`, 60%; the 1969 plan settles it); add the errors' cause (doubt
  one); and move the `kalfa-codehost` row in `layer-rules.json` to layer 3 with `kalfa-github`, or give
  `/github`'s file its own row, since the row covers all of `kalfa/codehost/src`.
- **1955, 1961, 1962 (more reads):** add one function to `Reads` and one static constructor to `Read` per
  read, the same shape, with `TooMany` from the same `codehost.list.most`.
- **1957 (watch):** a second call on `CodeHost`; T4 below pins `get` alone and changes with it.
- **1963 (writes):** the write errors, `markMerged(id, commit)` as a pure function on `Host` plus a step
  through `MemoryHost.update`.
- **1967 (grant):** nothing beyond `CodeHost` and the settings group, which gains its grant settings.

## What fact is lost if not recorded now

Nothing. Code hosting records nothing (1755's answer) and keeps no state of its own: a read is asked
and answered, and no read or error is stored. The one shape that becomes stored data is
`ChangeRequestId`'s encoding, `{ repository, number }`, once Delivery and Incidents write it in Ledger
entries. They do not exist yet, and before the first release a change to a stored shape wipes the data.

## Generators

Laws use `it.effect.prop` from `@effect/vitest` 4.1.3 with Effect's own `Arbitrary` (no fast-check, as
`kalfa/git`). The generators live in `kalfa/codehost/src/CodeHost.test-support.ts`; the shared suite takes
them from there. Each run checks its drawn value and one made from it for every class below, so a missing
class fails loudly, as `kalfa/git` and `kalfa/secrets` do.

- (a) a `Draft`; (b) an `Open`; (c) a `Merged`, whose `mergedAs` differs from its `newest`; (d) a `Closed`.
- (e) a source branch in another repository than the target's (a fork).
- (f) an id with a held number in another repository; (g) an id with another number in the held repository.
- (h) a list of exactly `most`; (i) a list of `most + 1`; (j) a list of three times `most`, with `most`
  drawn small (1 to 5) so a run stays fast.
- (k) a repository the host holds nothing for.
- (l) two host accounts with one id and different names, and two with one name and different ids.
- (m) an adapter that answers another id than the one asked.
- (n) an adapter whose list holds a change request of another repository.
- (o) an adapter whose list holds a change request the filter does not pass.
- (p) a filter by states that leaves some held change requests out; (q) a filter by a source branch held by
  one of several change requests, one of them with the same branch name in another repository.
- (r) a title and a description that hold a marker word, characters past U+024F in and outside the Basic
  Multilingual Plane, line breaks, and an empty description; an account name that holds a marker word.
- (s) branch names from git's own accept classes (`kalfa/git/src/HistoryTest.ts` exports them), slashes and
  characters past ASCII included.
- (t) repository paths refused: the empty text, one part, an empty part (`a//b`), a leading or trailing
  `/`, a part `.` or `..`, a space, a tab, a line break, a control character, a lone surrogate; and
  accepted: three parts (`group/sub/repo`), characters past ASCII, mixed letter case kept as written.
- (u) settings values refused: 0, a negative number, a fraction, and a number written as text.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Kind (lint, type or test?) | Generator                                                            | Plant                                                                                                                                                                                                                                          | Where                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| V1, repository paths: `RepositoryPath` accepts each accept class and refuses each refuse class, and never trims or folds case. 200 runs                                                                                                                                                                                                                                                                                                                | test                       | Effect Arbitrary: repositoryPaths                                    | allow an empty part, (t) red; trim before checking, (t) red; lower-case the text, (t) red                                                                                                                                                      | kalfa/codehost/src/Values.test.ts         |
| V2, ids: `ChangeNumber` and `AccountId` take whole numbers above 0 and refuse 0, negatives and fractions; two `ChangeRequestId`s with the same fields are `Equal` and one `HashMap` key, and differ when either field does. 200 runs                                                                                                                                                                                                                   | test                       | Effect Arbitrary: changeRequestIds                                   | drop `isGreaterThan(0)`: red; compare the number only, (f) red                                                                                                                                                                                 | kalfa/codehost/src/Values.test.ts         |
| V3, host accounts: two accounts with one id are `Equal` with one `Hash`, whatever their names; two with different ids are not, even with one name. 200 runs                                                                                                                                                                                                                                                                                            | test                       | Effect Arbitrary: hostAccounts                                       | delete the `Equal.symbol` method, (l) red; hash by name, (l) red; compare by name, (l) red                                                                                                                                                     | kalfa/codehost/src/Values.test.ts         |
| V4, change requests: every class decodes what it encodes, keeps its tag, and `source.ref` is `refs/heads/<name>`; a fork's source keeps its own repository. 200 runs                                                                                                                                                                                                                                                                                   | test                       | Effect Arbitrary: changeRequests                                     | tag `Closed` as `Merged`, (d) red; give `ref` the bare name, (s) red; fill the source's repository from the id's, (e) red; drop `mergedAs` from the encoding, (c) red                                                                          | kalfa/codehost/src/Values.test.ts         |
| V5, filters: `Filter.matches` passes a change request exactly when its tag is listed (or no list) and its source equals the filter's (or none). 200 runs                                                                                                                                                                                                                                                                                               | test                       | Effect Arbitrary: filters                                            | ignore `states`, (p) red; compare the source branch's name only, (q) red                                                                                                                                                                       | kalfa/codehost/src/Values.test.ts         |
| V6, no bare `by`: no field of any exported Schema in the core, at any depth, is named `by`                                                                                                                                                                                                                                                                                                                                                             | test                       | scenario: the core's exported schemas at head, walked field by field | rename `author` to `by`: red                                                                                                                                                                                                                   | kalfa/codehost/src/Values.test.ts         |
| S1, the setting: `codehost.list.most` defaults to 500, has a description, takes every whole number from 1 and refuses each value of (u); a group joined with `all` gives it as `most`. 200 runs                                                                                                                                                                                                                                                        | test                       | Effect Arbitrary: mostValues                                         | default 100: red; allow 0, (u) red; name it `codehost.most`: red                                                                                                                                                                               | kalfa/codehost/src/Settings.test.ts       |
| T1, each read its own type: `get(Read.changeRequest(id))` is `Effect<Option<ChangeRequest>, ReadError>`; `get(Read.changeRequests(repo, filter))` is `Effect<ReadonlyArray<ChangeRequest>, ReadError>`; a read typed as the union of both gives the union; `get<string>(Read.changeRequest(id))`, an object literal shaped like a `Read`, `Read.changeRequest(repo)`, `Read.changeRequests(id, filter)` and `Read.changeRequests(repo)` do not compile | type                       | type                                                                 | make the constructor public, the literal compiles: red; type `get` as `(read: Read<unknown>) => Effect<unknown, ReadError>`: red; make `filter` optional: red                                                                                  | kalfa/codehost/src/CodeHost.types.test.ts |
| T2, the errors: `ReadError` is exactly the four classes, each with its own tag                                                                                                                                                                                                                                                                                                                                                                         | type                       | type                                                                 | add a fifth error to `ReadError`: red; give `TooMany` the tag `HostRefused`: red                                                                                                                                                               | kalfa/codehost/src/CodeHost.types.test.ts |
| T3, the adapter and its inputs: an object of the two typed functions is `Reads` with no cast; a `changeRequest` that answers a list, or a `changeRequests` that answers an `Option`, is not; `make(reads, { most: 500 })` does not compile and `make(reads, values)` does; `new Filter({ source: undefined })` does not compile (`exactOptionalPropertyTypes`); a `Merged` with no `mergedAs` and a `Draft` with one do not compile                    | type                       | type                                                                 | type `most` in `Values` as `number`: red; make `mergedAs` optional: red; make `source` `Schema.optional`: red                                                                                                                                  | kalfa/codehost/src/CodeHost.types.test.ts |
| T4, the service: `CodeHost`'s shape is exactly `{ get }`, and `MemoryHost.layer` is `Layer<CodeHost \| MemoryHost>` with no error and no requirement                                                                                                                                                                                                                                                                                                   | type                       | type                                                                 | put `update` on `CodeHost`: red; give the layer a requirement: red                                                                                                                                                                             | kalfa/codehost/src/CodeHost.types.test.ts |
| C1, one read: each held change request of every class is read back `Equal` to what was held; an id not held gives none, never an error. 100 runs                                                                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: hosts                                              | answer by number alone, (f) red; answer by repository alone, (g) red; lose `mergedAs` in the held value, (c) red; give a fork's source the target's repository, (e) red; read a `Draft` as `Open`, (a) red; read an `Open` as `Draft`, (b) red | kalfa/codehost/src/CodeHostTest.ts        |
| C2, a list: the held change requests of the repository asked and no other, ordered by number; a repository with none gives `[]`. 100 runs                                                                                                                                                                                                                                                                                                              | test                       | Effect Arbitrary: hosts                                              | give other repositories' too, (f) red; fail `HostUnavailable` on an empty repository, (k) red; drop the sort in `Read.changeRequests`: red                                                                                                     | kalfa/codehost/src/CodeHostTest.ts        |
| C3, the limit: a list of exactly `most` is given whole; one longer fails with `TooMany` holding `most`, and is never cut. 100 runs                                                                                                                                                                                                                                                                                                                     | test                       | Effect Arbitrary: hosts                                              | cut the list to `most`, (i) red; check `>=` in place of `>`, (h) red; give `most` from the default and not the settings, (j) red                                                                                                               | kalfa/codehost/src/CodeHostTest.ts        |
| C4, filters: a list read gives exactly the held change requests the filter passes, ordered by number. 100 runs                                                                                                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: hosts                                              | `/memory` ignores `states`, (p) red; it compares the source's name only, (q) red                                                                                                                                                               | kalfa/codehost/src/CodeHostTest.ts        |
| C5, failures: each of `HostUnavailable`, `HostRefused` and `HostUnreadable`, set on one kind of read, fails that read with that error and never an empty answer; the other kind still answers; after `fail(name, none)` it answers again. 100 runs                                                                                                                                                                                                     | test                       | Effect Arbitrary: hosts                                              | answer `[]` or none while failing: red; fail both kinds: red; keep failing after `none`: red                                                                                                                                                   | kalfa/codehost/src/CodeHostTest.ts        |
| C6, change: after the subject changes a held change request (another class, title or newest commit), the next read of either kind gives the new one. 100 runs                                                                                                                                                                                                                                                                                          | test                       | Effect Arbitrary: hosts                                              | keep the first answer of each id: red                                                                                                                                                                                                          | kalfa/codehost/src/CodeHostTest.ts        |
| C7, the span: each `get` ends one span `codehost.get` with `kalfa.codehost.read`, `kalfa.codehost.repository`, and for one read `vcs.change.id`, `kalfa.codehost.found` and, when found, `vcs.change.state` (`wip`, `open`, `merged`, `closed`); for a list `kalfa.codehost.count`; no span, attribute or event holds a title, description, account name or account id. 100 runs                                                                       | test                       | Effect Arbitrary: hosts                                              | annotate the title, (r) red; annotate the author's name, (r) red; write `draft` for a `Draft`, (a) red; name the span `codehost.read`: red                                                                                                     | kalfa/codehost/src/CodeHostTest.ts        |
| G1, the answer is about the ask: on a stand-in adapter, an answer for another id fails `HostUnreadable`, and so does a list item of another repository or one the filter does not pass. 100 runs                                                                                                                                                                                                                                                       | test                       | Effect Arbitrary: lyingReads                                         | delete the id check, (m) red; delete the repository check, (n) red; delete the filter check, (o) red                                                                                                                                           | kalfa/codehost/src/CodeHost.test.ts       |
| G2, the core counts: a stand-in adapter that answers `most + 1` items or more fails `TooMany` though it never counts; the adapter is handed the settings' `most`. 100 runs                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: lyingReads                                         | delete the length check in `Read.changeRequests`, (i) red; hand the adapter the default 500, (j) red                                                                                                                                           | kalfa/codehost/src/CodeHost.test.ts       |
| M1, the memory host: `add` of a held id and `change` of an unheld id fail `BadHost` with their reason and change nothing; a host value read before an `update` is unchanged after it. 100 runs                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: hosts                                              | let `add` replace a held one: red; change the map in place: red                                                                                                                                                                                | kalfa/codehost/src/MemoryHost.test.ts     |
| M2, `/memory` passes the shared suite: `CodeHostTest.suite("memory", subject, { runs: 100, timeout: 60_000 })`                                                                                                                                                                                                                                                                                                                                         | test                       | scenario: the suite's own generated laws, C1 to C7, run on `/memory` | leave the suite call out of the file: no C law runs, so L6's count of named laws fails red                                                                                                                                                     | kalfa/codehost/src/MemoryHost.test.ts     |
| K1, the manifest: a private package whose only kalfa dependencies are `@kalfa/git` and `@kalfa/config`, with `effect` as a peer and `vitest` and `@effect/vitest` as optional peers, and the exports `.`, `./memory`, `./test`, `./package.json`, each to a file that exists                                                                                                                                                                           | test                       | scenario: the package's own manifest at head                         | add `@kalfa/github`: red; drop `./test`: red; make `vitest` required: red                                                                                                                                                                      | kalfa/codehost/src/Package.test.ts        |
| K2, the root entry: it gives the modules, the very ones their files make                                                                                                                                                                                                                                                                                                                                                                               | test                       | scenario: the root entry point at head                               | leave `Errors` out: red; export a copy of `Read`: red                                                                                                                                                                                          | kalfa/codehost/src/Package.test.ts        |
| L1, no cast: no file of the package asserts a type                                                                                                                                                                                                                                                                                                                                                                                                     | lint                       | lint                                                                 | write the protocol sketch's `as unknown as` in `Read.ts`: `fabrika/no-type-assertions` red                                                                                                                                                     | .oxlintrc.json                            |
| L2, the core's imports: product files import only `effect`, `@kalfa/git/CommitId`, `@kalfa/git/Ref`, `@kalfa/config`'s root and their own folder; never `@kalfa/github`, a Telemetry package, a Node module or test tools                                                                                                                                                                                                                              | lint                       | lint                                                                 | import `@kalfa/github` in `CodeHost.ts`: red; import `node:fs` in `Read.ts`: red; import `vitest` in `Read.ts`: red                                                                                                                            | .oxlintrc.json                            |
| L3, `/memory` and `/test` import only the core: `MemoryHost.ts` and `CodeHostTest.ts` import `effect`, their own folder and, in `CodeHostTest.ts` alone, `@effect/vitest`; no other package                                                                                                                                                                                                                                                            | lint                       | lint                                                                 | import `@kalfa/git/CommitId` in `MemoryHost.ts`: red; import `@kalfa/config` in `CodeHostTest.ts`: red                                                                                                                                         | .oxlintrc.json                            |
| L4, the rank: the `kalfa-codehost` row is on layer 2 and imports `kalfa-git` and `kalfa-config`; `boundary-rules.json` gives the same two                                                                                                                                                                                                                                                                                                              | lint                       | lint                                                                 | add `kalfa-github` to the row's imports, then import it: `lint:layers` red; put the row on layer 1: `oxlint-plugins/layers.test.ts`'s pin red                                                                                                  | layer-rules.json                          |
| L5, the pinned layers: `oxlint-plugins/layers.test.ts` pins `"kalfa-codehost": 2`                                                                                                                                                                                                                                                                                                                                                                      | test                       | pinned: main's layer table plus the new row                          | put the row on layer 3: red                                                                                                                                                                                                                    | oxlint-plugins/layers.test.ts             |
| L6, the law ids: each law above is named once in the test files                                                                                                                                                                                                                                                                                                                                                                                        | lint                       | lint                                                                 | name C3 twice: `node oxlint-plugins/law-ids.ts` red                                                                                                                                                                                            | kalfa/codehost/src/CodeHostTest.ts        |

No law is host-only: nothing here touches a real machine resource, and there is no `.integration.` file.
Every law runs in memory on every pull request.

## Files

| File                                        | Owner | Product lines expected | Change                                                                                                                                                                                                                  |
| ------------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/codehost/package.json                 | tests | tests                  | new: name, `private`, `typecheck`, exports, the two workspace dependencies, peers, dev dependencies; the tests step owns it with the lockfile so its laws install and run red                                           |
| kalfa/codehost/tsconfig.json                | tests | tests                  | new: as `kalfa/secrets/tsconfig.json`, with the Effect checks                                                                                                                                                           |
| kalfa/codehost/src/RepositoryPath.ts        | build | 30                     | new: `RepositoryPath`                                                                                                                                                                                                   |
| kalfa/codehost/src/HostAccount.ts           | build | 40                     | new: `AccountId`, `HostAccount` with its `Equal` and `Hash`                                                                                                                                                             |
| kalfa/codehost/src/ChangeRequest.ts         | build | 120                    | new: `ChangeNumber`, `ChangeRequestId`, `SourceBranch`, the four classes, `ChangeRequest`, `State`, `Filter`                                                                                                            |
| kalfa/codehost/src/Errors.ts                | build | 45                     | new: the four errors, `ReadError`                                                                                                                                                                                       |
| kalfa/codehost/src/Settings.ts              | build | 30                     | new: `Most`, `listMost`, `all`, `Values`                                                                                                                                                                                |
| kalfa/codehost/src/Read.ts                  | build | 100                    | new: `Name`, `Reads`, `Read` with its two constructors, the guards, the sort and the limit                                                                                                                              |
| kalfa/codehost/src/CodeHost.ts              | build | 35                     | new: `CodeHost`, `make`                                                                                                                                                                                                 |
| kalfa/codehost/src/index.ts                 | build | 20                     | new: the root entry point                                                                                                                                                                                               |
| kalfa/codehost/src/MemoryHost.ts            | build | 110                    | new: `Host`, `empty`, `add`, `change`, `fail`, `answer`, `BadHost`, `MemoryHost`, `layer`                                                                                                                               |
| kalfa/codehost/README.md                    | build | docs                   | new: the service and its two reads, the adapter's `Reads` and `make`, `/memory` and its controls, running `/test` on another adapter, the setting, the spans, what it never does (cast, import GitHub, record anything) |
| kalfa/codehost/GLOSSARY.md                  | build | docs                   | the terms under Records                                                                                                                                                                                                 |
| kalfa/AGENTS.md                             | build | docs                   | the rank sentence in "No import cycles": Code hosting imports Source control and Configuration and ranks above both                                                                                                     |
| kalfa/codehost/src/CodeHost.test-support.ts | tests | tests                  | new: every generator under Generators, the lying stand-in adapter, and a span recorder                                                                                                                                  |
| kalfa/codehost/src/CodeHostTest.ts          | tests | tests                  | new: `Subject`, `suite`, C1 to C7                                                                                                                                                                                       |
| kalfa/codehost/src/Values.test.ts           | tests | tests                  | V1 to V6                                                                                                                                                                                                                |
| kalfa/codehost/src/Settings.test.ts         | tests | tests                  | S1                                                                                                                                                                                                                      |
| kalfa/codehost/src/CodeHost.types.test.ts   | tests | tests                  | T1 to T4                                                                                                                                                                                                                |
| kalfa/codehost/src/CodeHost.test.ts         | tests | tests                  | G1, G2                                                                                                                                                                                                                  |
| kalfa/codehost/src/MemoryHost.test.ts       | tests | tests                  | M1, M2                                                                                                                                                                                                                  |
| kalfa/codehost/src/Package.test.ts          | tests | tests                  | K1, K2                                                                                                                                                                                                                  |
| .oxlintrc.json                              | tests | tests                  | L1 to L3: a `kalfa/codehost/src/**` override like `kalfa/secrets`', and one for `MemoryHost.ts` and `CodeHostTest.ts`                                                                                                   |
| layer-rules.json                            | tests | tests                  | L4: the `kalfa-codehost` row, layer 2, imports `kalfa-git` and `kalfa-config`, and `kalfa/codehost/src` in `roots`                                                                                                      |
| boundary-rules.json                         | tests | tests                  | L4: the `kalfa-codehost` library and its `libraries` entry                                                                                                                                                              |
| oxlint-plugins/layers.test.ts               | tests | tests                  | L5: the pin, with its reason comment                                                                                                                                                                                    |
| package.json                                | tests | tests                  | `@kalfa/codehost` as a root dev dependency, so `pnpm lint:reach` finds it                                                                                                                                               |
| pnpm-lock.yaml                              | tests | tests                  | the new importer and the root's link, from one `pnpm install --offline`                                                                                                                                                 |
| vitest.config.ts                            | tests | tests                  | no change: `kalfa/*/src/**/*.test.{ts,tsx}` already finds the laws                                                                                                                                                      |
| kalfa/git/src/HistoryTest.ts                | tests | tests                  | no change: its branch-name generators feed class (s)                                                                                                                                                                    |
| kalfa/secrets/tsconfig.json                 | tests | tests                  | no change: the model for the new tsconfig                                                                                                                                                                               |
| oxlint-plugins/no-type-assertions.ts        | tests | tests                  | no change: the rule L1 rests on                                                                                                                                                                                         |
| oxlint-plugins/no-static-layer.ts           | tests | tests                  | no change: read to learn it holds service classes only, so `Read`'s static constructors pass                                                                                                                            |
| oxlint-plugins/law-ids.ts                   | tests | tests                  | no change: the check L6 rests on                                                                                                                                                                                        |
| pnpm-workspace.yaml                         | tests | tests                  | no change: read for the installed versions                                                                                                                                                                              |

## Existing tools

- `kalfa/codehost/src/RepositoryPath.ts`: searched the repo (`rg "RepositoryPath|owner/repo"`: only the
  protocol sketch, an unchecked brand) and `@kalfa/github` (it takes GitHub's own route parameters, no
  host-neutral path). None fits; new, on `Schema.makeFilter` and `Schema.brand`.
- `kalfa/codehost/src/HostAccount.ts`: searched Identity's glossary and package (no code yet; it says an
  outside account is known by its numeric id) and Effect's `Equal` and `Hash` (used for the id equality).
- `kalfa/codehost/src/ChangeRequest.ts`: searched `@kalfa/git` (`CommitId`, `BranchName`, `RefName` and
  `toRef` are used as they are) and `next/packages/libfabrika/src/codehost/CodeHost.ts` (`next/`'s `Change`
  holds no source, target or author, and `next/` may not be imported). New schemas.
- `kalfa/codehost/src/Errors.ts`: searched `@kalfa/git`'s `TooMany` (its `limit` names git's own limits,
  and this package may not reuse git's error for its own setting) and the four names the ticket fixes.
- `kalfa/codehost/src/Settings.ts`: searched `@kalfa/config` (`Setting.make`, `withDefault`,
  `withDescription`, `SettingGroup.Values`, used as `kalfa/github` and `kalfa/secrets` use them).
- `kalfa/codehost/src/Read.ts`: searched Effect's `Request` and `RequestResolver` (one resolver per request
  type, so it needs a switch at the adapter; see "How others do it") and the protocol sketch's generic
  helper (needs a cast, which lint refuses). New, one constructor per read.
- `kalfa/codehost/src/CodeHost.ts`: searched `@kalfa/git`'s `Repository.make` (the model for `make`: the
  adapter's raw calls in, the service with its spans out) and Effect's `Effect.withSpan`.
- `kalfa/codehost/src/index.ts`: searched `kalfa/secrets/src/index.ts` (the model).
- `kalfa/codehost/src/MemoryHost.ts`: searched `kalfa/git/src/MemoryRepository.ts` (a plain `Store` value,
  pure functions over it and a `MemoryStore` service: the model) and Effect's `HashMap` (keys by `Equal`, so
  a `ChangeRequestId` is a key as it is).

## Calls taken

- **A branch is held by its own name, git's `BranchName` (`main`), and a source branch gives the full ref
  as `source.ref`, 85%.** This is the ticket's question to settle with git's first ticket. Git's first
  ticket built `BranchName` as "the text after `refs/heads/`" with a total `toRef`, so git's own answer is
  that a branch's name is the short form and its ref is made from it. A change request's branches are
  always branches, so holding a `RefName` would let `refs/tags/x` be a target, a state that should not be
  writable. Delivery's own setting writes `target = "main"`. Ruling 8 still holds: every ref handed to git
  is the full one, from `Ref.toRef`.
- **No cast; each `Read` constructor written by hand, 90%** ("The type question, settled").
- **Only `Read`'s own constructors make a read, 85%.** A private constructor makes the class nominal, so a
  caller cannot hand `get` a made-up answer type (T1).
- **A host account is equal to another by id alone, through `Equal` and `Hash`, 80%.** The ticket says two
  are the same when their ids are, and Delivery's compare, `HashSet`s and 1957's "an equal answer is not
  given again" then all agree. The cost: a renamed login alone is not a new answer to `watch`, which is
  right for a name that is only shown.
- **Lists are ordered by number, in the core, 80%.** GitHub's list order is its own and can change between
  two pages; one order in the core makes the same answer equal for 1957's `watch` and for the shared laws.
- **The core checks the answer is about the ask, 80%:** the id of a one read, and each list item's
  repository and filter, else `HostUnreadable`. An adapter's decoding slip then fails loudly in one place
  for every adapter, as git's `make` checks a commit before it writes.
- **The filter has states and a source branch only, 80%.** That is what `openOrFind` (1963) and
  Reconciliation's adopt need. A target filter waits for a caller; an optional key added later breaks none.
- **`/memory` mirrors `kalfa/git`'s memory adapter, 85%:** a plain value, pure functions that give
  `Result`s, and one `MemoryHost` service with `get` and `update`. One shape across the suite.
- **The adapter is handed `most`, and the core still counts, 80%.** GitHub's adapter can stop paging at
  `most + 1`; an adapter that forgets still cannot give a long list.
- **`most` is branded, 85%,** so only a value that passed the setting reaches `make`, as
  `kalfa/github`'s `Values` does.
- **A read's kind is its `name`, not `kind`, 80%.** The design reference keeps `kind` for today's code only.
- **A description the host has none of is `""`, 80%.** GitHub's `body` is null then; "no text" and "empty
  text" mean the same to every caller here.
- **Spans hold no title, description or account, 85%** (decision 1807: message text stays out of spans by
  default; an account is a person's).
- **Three entry points and a root index, as `kalfa/secrets`, 85%.** The GitHub entry point comes with 1969.
- **Is any of this a setting?** `codehost.list.most` is, with its default of 500. Not settings: the list
  order (a protocol every adapter and caller reads alike), the guards (turning one off lets a wrong answer
  through), which fields a span holds (a choice about secrets and text, held by C7).

## Validation

- tests step: one `pnpm install --offline` (a new workspace package cannot go in with `--frozen-lockfile`),
  then each law file alone, `nice -n 15 pnpm exec vitest run <file>`, red on the missing modules. L1 to L4's
  plants by hand with `pnpm lint`, each undone.
- build step: each law file green, `pnpm format`, `pnpm lint` (it runs `lint:layers`, `lint:boundaries`,
  `lint:reach` and `lint:dead`), and each plant in the laws table run once and undone.
- The lead: its own typecheck run for T1 to T4. The lockfile change makes the changed-tests run select every
  test, so that full run is left to CI.

## Size

1. One slice, the package: about 530 product lines (`Read.ts` 100, `ChangeRequest.ts` 120, `MemoryHost.ts`
   110, `Errors.ts` 45, `HostAccount.ts` 40, `CodeHost.ts` 35, `RepositoryPath.ts` 30, `Settings.ts` 30,
   `index.ts` 20), plus the laws, the README, the glossary terms, the `kalfa/AGENTS.md` sentence and the rule
   rows. It lands whole: a caller can read change requests from `/memory`, and the GitHub ticket has the
   laws to run. Cutting the values from the service was weighed and not taken: neither half closes a
   criterion alone.

About 5 agent hours across the steps, 75% sure. The doubt: the shared suite and its generators, the largest
test file. Priced at about $11 a step at list price for tests, build, review, one send-back fix and a
second review, against `kalfa/secrets`' first slice of about the same size.

Estimate: 5 steps, $55

## New names

- `CodeHost`, `Read`, `Reads`, `make`; `get`. The protocol's names (1755).
- `ChangeRequest`, `Draft`, `Open`, `Merged`, `Closed`, `SourceBranch`, `HostAccount`, `RepositoryPath`:
  the glossary's words. `mergedAs`, `newest`, `source`, `target`, `author`, `title`, `description`.
- `ChangeRequestId`, `ChangeNumber`, `AccountId`, `State`, `Filter` with `matches`, `Most`, `listMost`.
- `HostUnavailable`, `HostRefused`, `HostUnreadable`, `TooMany`, `ReadError`: the ticket's names.
- `MemoryHost`, `Host`, `empty`, `add`, `change`, `fail`, `answer`, `BadHost`; `CodeHostTest.suite`,
  `Subject`.
- The span `codehost.get`; attributes `kalfa.codehost.read`, `kalfa.codehost.repository`,
  `kalfa.codehost.found`, `kalfa.codehost.count`; OpenTelemetry's `vcs.change.id` and `vcs.change.state`.
- `Filter` and `HashMap` are the industry's and Effect's words, not new domain words.

## Records

- `kalfa/codehost/GLOSSARY.md`, in the build, under "Change requests":

  **Change request id**:
  The repository path and the number the host gave a change request. Other packages name a change
  request by it.
  _Avoid_: PR number, ref, key, change id

  **Read**:
  A question to the host, as a value, whose answer has its own type: one change request, or a
  repository's list of them.
  _Avoid_: query, request, fetch

  And "Host account" is reworded: "A name the host knows, a person's or the bot's, by the host's own
  numeric id. Its name is only shown; two are the same when their ids are. Identity says which human or
  agent is behind it." Its _Avoid_ line stays.

- `kalfa/AGENTS.md`'s rank sentence, as in the files table.
- No new decision: the owner's answers on 1755 hold the design, and each call above is cheap to change
  before the first release. No pattern doc yet; a second host-shaped package would earn one.
- `field/runs/` rows for each step, by the lead.

## What this cannot tell us

- Whether `/memory`'s answers are what GitHub gives: only 1969's run of the same laws on
  `@kalfa/github/test` shows that.
- Whether the case of a repository path matters in practice (doubt two).
- Whether the private-constructor `Read` and its `out A` type check without complaint under the repo's
  Effect language service; the protocol's type file ran under plain `tsc` only, and this plan ran nothing.
- Whether the guards fire on a real host for a reason that is not an adapter bug, such as a change request
  moved to another repository: nobody tried a transfer on GitHub.
- Whether the filter's two keys are enough for Reconciliation; its plan is not written.

## Open questions

None.

The owner is away, so the two calls under 80% are taken and listed at the top as doubts.

## Findings

1. **The protocol's type sketch would fail this repo's lint.** The comment on
   https://github.com/kamp-us/tea-fabrika/issues/1755 holds `reads[kind] as unknown as (...)`, which
   `fabrika/no-type-assertions` (`.oxlintrc.json` line 45) refuses everywhere. This plan answers it; the
   comment itself stays as the record of what was tried.
2. **Two packages will say `CodeHost`.** `next/packages/libfabrika/src/codehost/CodeHost.ts` (layer row
   `next-codehost`) is `next/`'s own, with other words (`Change`, `Commit`). Moving `next/` onto
   `@kalfa/codehost` is a later cut (https://github.com/kamp-us/tea-fabrika/issues/1866), so both live side
   by side until then; a search finds both, as `AGENTS.md` warns.
