# Plan: `@kalfa/ledger` docs in the diataxis shape (ticket 3214)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3214. Parent: line 11 of the readiness bar
(https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696), cut on the map
https://github.com/kamp-us/tea-fabrika/issues/3179. A kalfa package: neither `next/` nor today's app.

Markdown only. The 521-line `kalfa/ledger/README.md` becomes a short home page, and its content moves into `docs/`
with `tutorials/`, `how-to/`, `reference/` and `explanation/`, written with the diataxis skill
(`.agents/skills/diataxis/`). The shape copies the two sibling pull requests already merged:
https://github.com/kamp-us/tea-fabrika/pull/3264 (`kalfa/transport/docs`) and
https://github.com/kamp-us/tea-fabrika/pull/3265 (`kalfa/codehost/docs`). No product code, no test and no manifest
line changes.

## Doubt first (under 80%)

- **No law keeps the docs' code blocks compiling after this pull request** (70% sure). The build proves every block
  once, by hand, as PR 3264's Evidence did. Three earlier siblings (diagnostics, markdown, github) instead added a
  `docs.types.test.ts` that holds every block word for word, plus a check in `Package.test.ts`. The two latest
  (transport, codehost) and git did not. See open question 1.

## What the docs describe: origin/main, and only that

Main at `41803e49b` holds, and the docs describe:

- The Ledger and the `RemoteLedger`, the ids, the entries, the errors, settings, stamps and admissions (root entry).
- The memory ledger (`/memory`) and the SQLite ledger (`/sqlite`).
- On Cloudflare (`/cloudflare`): parked waits and the Waker (ticket https://github.com/kamp-us/tea-fabrika/issues/2089,
  closed), and `LedgerObject(settings, { admissions?, waker })` with a required `waker` (ticket
  https://github.com/kamp-us/tea-fabrika/issues/3221, PR https://github.com/kamp-us/tea-fabrika/pull/3229, merged).
  The shape, from `kalfa/ledger/src/cloudflare/LedgerObject.ts`:

```ts
export const LedgerObject = <const List extends ReadonlyArray<AnyAdmission> = readonly [], Env = unknown>(
  settings: Settings,
  options: { readonly admissions?: { list: List; layer: Layer.Layer<List[number]["Identifier"]> }; readonly waker: (env: Env) => Layer.Layer<Waker> },
): LedgerClass<Env>;

export const stub: (
  namespace: { readonly getByName: (name: string) => Reached },
  name: string,
  options?: { readonly recheck?: Duration.Input },
) => Layer.Layer<RemoteLedger | ParkedWaits, never, Reader>;
```

**Left out:** the remote ledger over the signed-in connection, `@kalfa/ledger/transport` (ticket
https://github.com/kamp-us/tea-fabrika/issues/2090, PR https://github.com/kamp-us/tea-fabrika/pull/3269). It is open
and not merged, so no page names that entry point. A follow-up ticket adds its pages (a how-to for serving the ledger
over a connection, its reference page, and a line in the explanation of `RemoteLedger`). The lead files it when this
plan is approved, blocked by 2090. The `RemoteLedger` service itself is on main and is documented: it is what `stub`
gives and what read code asks for.

**Clash to watch:** PR 3269 edits `kalfa/ledger/README.md` too. Whichever lands second takes the conflict. See open
question 2.

## How others do it

- **Diátaxis** (Daniele Procida, https://diataxis.fr, copied in this repo at `.agents/skills/diataxis/references/`):
  four kinds of page, by what the reader is doing. A tutorial is a lesson that always works; a how-to is one job for a
  reader who knows the basics; reference describes and only describes, shaped like the code; explanation says why.
  The skill's rule "do not create empty sections and fill them" is met here: the README already holds content for all
  four.
- **Our own siblings.** Five kalfa packages already have this shape: transport (PR 3264), codehost (PR 3265), git
  (PR 3248), github (PR 3244), markdown (PR 3247), and diagnostics. The README keeps four parts: what it is, install
  with peers, the entry points meant for outside use, and links into `docs/`. Each index page is an overview with a
  line per page. The tutorial runs on the in-memory adapter with `tsx`, from packed archives.
- **EventStoreDB's docs** put "append with an expected revision" as its own how-to beside reads and subscriptions.
  Decision 0090 already takes its expected-revision append as our model
  (https://github.com/kamp-us/tea-fabrika/issues/1920#issuecomment-7091204466), so the first user's calls get one
  how-to each, the same way.
- **Cloudflare's own docs** bind a SQLite Durable Object with a `durable_objects.bindings` entry plus either the newer
  `exports` field (`{ "type": "durable-object", "storage": "sqlite" }`) or the older `migrations` array with
  `new_sqlite_classes`. A Worker uses one or the other, not both
  (https://developers.cloudflare.com/changelog/post/2026-06-30-declarative-do-class-exports/,
  https://developers.cloudflare.com/agents/getting-started/add-to-existing-project/).
- **Elm and Erlang/OTP** have no answer specific to this: Elm packages ship a README plus generated API docs, and OTP
  splits a User's Guide from a Reference Manual, which is the same split as how-to and explanation versus reference.

## The shape

```diff
 kalfa/ledger/
 ├── README.md                      # home page (was the whole 521-line manual)
 ├── GLOSSARY.md                    # unchanged, linked
+└── docs/
+    ├── tutorials/    index, first-entries
+    ├── how-to/       index, append-with-an-expected-revision, read-a-stream, wait-for-a-stream-to-grow,
+    │                 bind-the-ledger-object-in-a-wrangler-app, handle-refusals-and-failures,
+    │                 run-a-transaction, add-an-admission, stamp-every-entry,
+    │                 keep-the-ledger-in-sqlite, test-with-the-memory-ledger
+    ├── reference/    index, Ledger, values, errors, append-order, LedgerMiddleware, LedgerAdmission,
+    │                 memory, sqlite, cloudflare, spans, laws
+    └── explanation/  index, about-the-log, about-read-decide-append, about-parked-waits,
+                      about-stamps-and-admissions, about-one-core
```

### README (the home page)

1. **What it is**, in three or four sentences, and one short block: append with an expected revision, then read. The
   block must compile whole (today's top block does; the Cloudflare block does not, see "Drift" below).
2. **Install.** Node 26 or newer (`engines`). `effect` as a peer at the version it builds with, 4.1.3 today (the
   `catalog:` in `pnpm-workspace.yaml`). `better-sqlite3` is an optional peer, only for `fromBetterSqlite3`; `/sqlite`
   also takes Node's own `node:sqlite`. `/cloudflare` runs in a Worker and reads the platform's types from
   `@cloudflare/workers-types`. Not on npm yet: the pack-and-install recipe for `@kalfa/ledger` and
   `@kalfa/diagnostics`, as transport's README writes it. The archive holds TypeScript source, so run with `tsx` or a
   bundler such as Wrangler's.
3. **Entry points meant for outside use**, a table: `@kalfa/ledger`, `/memory`, `/sqlite`, `/cloudflare`. A line
   under it: `/test` is the provider laws, not meant for outside use; it leaves `exports` with ticket
   https://github.com/kamp-us/tea-fabrika/issues/3205 (readiness line 6). `/package.json` is for tools. `internal/` and
   test files are private.
4. **Documentation**: one line per kind, as transport's README does, and the glossary link.

### Tutorial

`tutorials/first-entries.md`: from an empty folder to a Node program on the memory ledger. Steps, each with output
shown:

1. Pack and install (as transport's tutorial does): `@kalfa/ledger`, `@kalfa/diagnostics`, `effect@4.1.3`, `tsx`.
2. Append one entry to `ci/requests` with `expectedRevision: 0`, and print the `Placed`.
3. Send the same entry again with the same id, and see the same `Placed` (a resend).
4. Append a different entry with the stale `expectedRevision: 0`, and see `RevisionConflict` with `expected: 0` and
   `actual: 1`.
5. Read the stream from revision 0 and print each entry.

"What we did" links to the four how-tos for the first user's calls.

### How-to guides

The first user's calls (need 6 of the table at
https://github.com/kamp-us/tea-fabrika/issues/3177#issuecomment-7401886399) come first, under one heading:

| Page                                          | Job                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Runs on        |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `append-with-an-expected-revision.md`         | Read the head (`wait` at 0 or a read), decide, append with `expectedRevision`, catch `RevisionConflict`, read again and retry a bounded number of times. Resend with the same id after a lost answer. One act, several entries: `child(name, parent)`.                                                                                                                                                                                                               | memory, run    |
| `read-a-stream.md`                            | Read after a revision, keep some types, remember the last revision read, and know `EmptyTypes`. A read gives the stream as it stood at its first page.                                                                                                                                                                                                                                                                                                               | memory, run    |
| `wait-for-a-stream-to-grow.md`                | `wait(stream, after)`, then read from `after`. Bound it with `Effect.timeout`. Follow a stream in a loop. On Cloudflare, the same call through `stub` parks; link to the binding guide.                                                                                                                                                                                                                                                                              | memory, run    |
| `bind-the-ledger-object-in-a-wrangler-app.md` | The wrangler config (binding plus `exports` with SQLite storage; the `migrations` form as the alternative); `export class WorkspaceLedger extends LedgerObject(defaults, { waker })`; a reader's own Durable Object class that builds `Reader.layer(ctx.id.name)` once and has a `woken(call)` method; `stub(env.WORKSPACE_LEDGER, name)` provided with that reader; an app with no reader passes `Waker.layer(() => Effect.void)`; admissions as `{ list, layer }`. | typecheck only |

Then the rest of today's README, one job each: `handle-refusals-and-failures.md` (the `ChatUnavailable` and
`ChatRefused` wrap, reading a hidden cause on purpose), `run-a-transaction.md`, `add-an-admission.md`,
`stamp-every-entry.md`, `keep-the-ledger-in-sqlite.md` (with `node:sqlite`, the app owns the file),
`test-with-the-memory-ledger.md`.

The wrangler guide's class code is modeled on the test worker that runs on real workerd today,
`kalfa/ledger/src/cloudflare/ledger-worker.test-support.ts` (`LedgerFactoryLaws`, `wakerOf`, `LedgerLawCallers`). It
states the compatibility date the laws run at, `2026-10-12` (`Laws.integration.test.ts`), as the one proven. The
`Env` interface is written by hand in the guide, with a line saying `wrangler types` writes it for a real app.

### Reference

One page per module, mirroring the code. Every export of the four outside entry points is named on some page (the
build checks it against the list below).

| Page                  | Covers (exports on main)                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ledger.md`           | `RemoteLedger`, `Ledger`, `AppendOptions`, `ReadOptions`, `Head`, `Transaction`, `Step`; the rules of `append`, `read`, `wait`, `streams`, `transaction`                                                                                                            |
| `values.md`           | `EntryId`, `EntryName`, `child`, `Revision`, `Position`, `Metadata`, `NewEntry`, `Entry`, `Placed`, `Settings`, `defaults`                                                                                                                                          |
| `errors.md`           | `BadEntry`, `IdReused`, `TooBig`, `AdmissionRefused`, `RevisionConflict`, `EmptyTypes`, `Unreachable`, `BadRow`, `StorageFailed`, `Refusal`, `Failure`                                                                                                              |
| `append-order.md`     | the twelve steps of one append, which refusal wins                                                                                                                                                                                                                  |
| `LedgerMiddleware.md` | `Stamp`, `Fill`, `LedgerMiddleware`, `ServiceClass`, `AnyService`, `Service`, `layer`, `stamp`, `wrap`, `wrapRemote`                                                                                                                                                |
| `LedgerAdmission.md`  | `Incoming`, `Admit`, `LedgerAdmission`, `AnyAdmission`                                                                                                                                                                                                              |
| `memory.md`           | `/memory`'s `layer`                                                                                                                                                                                                                                                 |
| `sqlite.md`           | `Value`, `Database`, `NodeSqlite`, `BetterSqlite3`, `fromNodeSqlite`, `fromBetterSqlite3`, `layer`                                                                                                                                                                  |
| `cloudflare.md`       | `LedgerObject`, `ObjectOptions`, `Admissions`, `LedgerClass`, `layer`, `serve`, `Calls`, `ObjectState`, `Storage`, `ROW_LIMIT`, `ParkedWaits`, `Waited`, `Reader` (`Reader`, `layer`), `Waker` (`Wake`, `WakeCall`, `Waker`, `TIMEOUT`, `layer`), `stub`, `RECHECK` |
| `spans.md`            | every span of the providers and of the stub, the parked wait's and `ledger.wake`                                                                                                                                                                                    |
| `laws.md`             | `/test`: `suite`, `transactions`, `spans`, `waits`, `streams`, `stamps`, `admissions`, `admissionSpans`, `Subject`, `RemoteSubject`, `AdmissionSubject`, `SuiteOptions`; marked not for outside use, as codehost's `laws.md` is                                     |

### Explanation

- `about-the-log.md`, the central idea: one append-only log of named streams; the writer makes the id, so a lost
  answer is safe to resend; revision (place in the stream) against position (place in the log); a refusal against a
  failure; no error holds a body.
- `about-read-decide-append.md`: why a program on Cloudflare reads, decides and appends once with an expected
  revision, and why `RemoteLedger` has no `transaction` (decisions 1878 and 0090).
- `about-parked-waits.md`: why a wait in the Ledger object holds nothing running, a wake is only a hint, the recheck
  catches a lost one, and what only a real deploy shows (today's README section of that name).
- `about-stamps-and-admissions.md`: the caller's side against inside the append, and why a slot belongs to its stamp.
- `about-one-core.md`: every provider shares `internal/provider.ts` (the Book and Draft); the memory ledger, SQLite
  and the object are three Drafts. This is today's "For a provider" section.

### Drift to fix while moving (the docs follow the code)

- The README's Cloudflare block uses `yield*` outside a generator and free `ctx` and `env`, so it does not compile
  alone. The how-to writes the reader class whole.
- Every other block is typechecked; any other gap the check finds is fixed in the page and listed in the PR body, as
  codehost's PR listed its drift.

## Tests that read the README

None in this package. `kalfa/ledger/src/Package.test.ts` reads only `package.json` (P1) and the root module (E1, E2);
`rg -n "README|docs/" kalfa/ledger` finds no reader outside the README itself. So the split cannot break a ledger law,
and the README needs nothing kept for one. (Transport's `Package.test.ts` P2 and P4 do read its README's code blocks;
the ledger has no such law.)

## The tarball

`kalfa/ledger/package.json` has no `files` field, and there is no `.npmignore` in the package or at the root, so
`pnpm pack` ships every file that is not git-ignored: `docs/` included, and the README always. **No manifest change.**
When https://github.com/kamp-us/tea-fabrika/issues/3205 adds `files` (and moves `exports` to `dist/`), it must keep
`docs`; the PR body says so, as codehost's did.

No Changesets note: no code or API changes, and the three merged sibling docs PRs added none.

## One value traced through

The tutorial's run, on a fresh memory ledger:

1. `append("ci/requests", "req-1", { type: "Requested", body: { commit: "abc123" } }, { expectedRevision: 0 })`: the
   stream is empty, its head is 0, steps 1 to 11 pass, so it answers `Placed { revision: 1, position: 1 }`.
2. The same call again: step 9 finds `req-1` with the same type and body and answers the first
   `Placed { revision: 1, position: 1 }`, before step 10 could see the stale revision. Nothing is kept.
3. `append("ci/requests", "req-2", …, { expectedRevision: 0 })`: step 9 finds no `req-2`; step 10 sees head 1, so it
   fails `RevisionConflict { expected: 0, actual: 1 }`. Nothing is kept.
4. `read("ci/requests", 0)` gives one entry: `req-1`, revision 1, position 1.

The page shows exactly what the run prints; the build pastes real output.

## Laws

A docs-only change has no product code to plant a bug in, so each law is a check the build runs and records in the
PR's Evidence, and each plant is a wrong line in a docs page or the manifest that turns it red. No generated inputs:
the input is the fixed set of pages and code blocks at head, and every block is checked, not sampled. Nothing runs
workerd, wrangler, Electron or any `*.integration.test.ts` on the laptop.

| Id  | Law                                                       | Kind           | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Plant that turns it red                                                                     |
| --- | --------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| D1  | Every `ts` block of the README and `docs/` compiles       | type           | Each block copied into its own file in a scratch project (named `t3214-blocks/`), installed from the packed archives with `effect@4.1.3`, `@cloudflare/workers-types@5.20261027.1` and `@types/node`, compiled with the repo's `tsc` (TypeScript 7.0.2) under the package's own settings (`tsconfig.base.json`: strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `allowImportingTsExtensions`). A block that is only a signature is named in the Evidence as not checked. | Write `LedgerObject(defaults, {})` with no `waker` in the wrangler guide; `tsc` refuses it. |
| D2  | The tutorial prints what its page shows                   | test (by hand) | Run each tutorial program with `npx tsx` in a fresh scratch folder (`t3214-tutorial/`) from the packed archives, and diff the output against the page's `text` blocks.                                                                                                                                                                                                                                                                                                                     | Change the page's `actual: 1` to `actual: 0`.                                               |
| D3  | The how-tos marked "run" above print what their pages say | test (by hand) | Same scratch install, each program run with `tsx` on `/memory` (and `node:sqlite` for the SQLite guide).                                                                                                                                                                                                                                                                                                                                                                                   | Drop the retry's re-read in the expected-revision guide; the second try conflicts again.    |
| D4  | `docs/` ships                                             | test (by hand) | `pnpm --filter @kalfa/ledger pack`, then list the archive and check every `docs/**/*.md` path is in it.                                                                                                                                                                                                                                                                                                                                                                                    | Add `"files": ["src"]` to `package.json`; the docs are missing.                             |
| D5  | Reference covers every outside export                     | test (by hand) | A scratch script (`t3214-coverage.ts`) holds the export list of the reference table above, re-read from the four entry files at head, and checks each name appears in backticks on some `docs/reference/` page.                                                                                                                                                                                                                                                                            | Drop `RECHECK` from `cloudflare.md`.                                                        |
| D6  | Every relative link and anchor resolves                   | test (by hand) | A scratch script (`t3214-links.ts`) walks the README and `docs/`, resolves each relative link and `#anchor` (GitHub's slug rule).                                                                                                                                                                                                                                                                                                                                                          | Link `../how-to/wait.md`.                                                                   |
| D7  | The package's own laws stay green                         | test           | `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ledger`.                                                                                                                                                                                                                                                                                                                                                                                                                    | Any edit under `src/` that breaks P1 or E1 (none is planned).                               |
| D8  | Prose and repo checks pass                                | lint           | `pnpm lint-prose`, then `pnpm lint` (the change is Markdown only, but `lint` is cheap insurance). Note: `lint-prose` checks `.kalfa/` records and runbooks only, so it reads none of these pages; D1 and D6 are the real checks.                                                                                                                                                                                                                                                           | A malformed plan file under `.kalfa/quests/`.                                               |
| D9  | Each claim of a page about behavior matches a law on main | review         | Each how-to and reference rule cites, in the PR body's table, the law that proves it (such as `Cloudflare.types.test.ts` C1 for "the platform's namespace fits `stub`", `Class.test.ts` for the constructor's refusals, `StubWait.test.ts` K6 for `Reader.layer`'s name). A claim with no law is cut or marked as untested.                                                                                                                                                                | Claim "a wake is retried"; no law says so.                                                  |

The wrangler config block (`jsonc`) is not checked by any tool here: wrangler is not installed in the repo, and it
must not run on this laptop. It copies the shape of Cloudflare's own examples, cited on the page.

## Files

| File                                       | What                       | Product lines expected                   |
| ------------------------------------------ | -------------------------- | ---------------------------------------- |
| `kalfa/ledger/README.md`                   | rewritten as the home page | 0 (about 70 lines of Markdown, from 521) |
| `kalfa/ledger/docs/tutorials/` (2 files)   | index, first-entries       | 0 (about 170 lines)                      |
| `kalfa/ledger/docs/how-to/` (11 files)     | index and ten guides       | 0 (about 700 lines)                      |
| `kalfa/ledger/docs/reference/` (13 files)  | index and twelve pages     | 0 (about 900 lines)                      |
| `kalfa/ledger/docs/explanation/` (6 files) | index and five pages       | 0 (about 300 lines)                      |
| `.kalfa/quests/t3214-ledger-docs-PLAN.md`  | this plan                  | 0                                        |

No file under `src/`, no `package.json`, no glossary change.

## Size

About 33 Markdown files, 2,100 lines, mostly moved text. About 4 to 6 agent hours: the slow part is D1 to D3 (one
scratch install, then each block compiled and each runnable program run). Slices, each one lands whole on the branch:

1. Reference and explanation: move today's README text into the 12 reference and 5 explanation pages, with their
   indexes, fixing drift as found. D1, D5, D6 on these pages.
2. Tutorial and the four first-user how-tos, written new, with D1 to D3 run and real output pasted.
3. The other six how-tos.
4. The README home page, then D4, D6 to D8 over everything, and the PR body's Evidence and claim-to-law table (D9).

## Glossary

No new domain word. Every word the pages use is already in `kalfa/ledger/GLOSSARY.md` (Log, Stream, Entry, Revision,
Position, Head, Append, Read, Wait, Transaction, Step, Admission, Stamp, Remote ledger, Ledger object, Stub, Parked
wait, Reader, Wake, Waker, Recheck). The pages use those words and their _Avoid_ lines hold.

## Calls I made (no owner needed)

- **The tutorial runs on the memory ledger, not on Cloudflare** (90%). A tutorial must always work, and a Worker needs
  an account and a deploy; the wrangler path is a how-to. Same as transport and codehost.
- **`/test` gets a reference page marked not for outside use** (85%). Codehost did the same while ticket 3204 takes its
  `/test` out of `exports`; ledger's 3205 does the same later.
- **The wrangler guide shows the `exports` form first and `migrations` as the alternative** (80%). Cloudflare now calls
  `migrations` the older way, and both work; an older project already has a `migrations` array.
- **Install names `effect@4.1.3`** (90%), what main builds with today; the move to `^4.2.0` is 3205's (readiness
  line 1), and that ticket updates the line.
- **No Changesets note** (85%): no API changes, and the merged siblings added none.

## Open questions

1. **Add a law that keeps the code blocks compiling?** Lean: no, prove them once now as PR 3264 did; file one ticket
   later for all kalfa docs. 70% sure. Why: the latest two siblings skipped it and the brief asks for 3264's way. Cost
   of the law: a `docs.types.test.ts` holding every block word for word, about 400 lines, and every docs edit then
   touches two files. Cost of no law: blocks can rot unseen until kalfa.sh or a reader trips on them.
2. **If PR 3269 merges before this one, what happens to its README section?** Lean: move its text as it stands into
   `docs/reference/transport.md`, linked only from the reference index, and leave the how-to and explanation to the
   follow-up. 75% sure. The other way (leave it in the README) breaks "the README is a home page".

## Findings

- **A stale release note.** `.changeset/ledger-object-class.md` says `LedgerObject(settings, { list, layer })`. The
  code is `LedgerObject(settings, { admissions?, waker })`, with `waker` required
  (`kalfa/ledger/src/cloudflare/LedgerObject.ts`, `ObjectOptions`). The first release's notes would show a call that
  does not compile. Not fixed here.
- **The docs-only classifier's comment is out of date.** `kalfa/ci/src/DocsOnly.ts` says no test reads `kalfa/`
  Markdown but `kalfa/config/README.md`, and `kalfa/ci/README.md` says the same. Tests do read others:
  `kalfa/transport/src/Package.test.ts` (lines 210 and 256 read the README), `kalfa/diagnostics/src/Package.test.ts`
  (line 55 reads `docs/`), and the github and markdown packages' docs laws. So `kind()` calls those files `docs` when a
  test reads them. Low harm today: the same README says no program outside `@kalfa/ci` imports the classifier. Not
  fixed here; this plan adds no reader, so ledger's pages are rightly `docs`.

## What this plan cannot tell us

- Whether the wrangler guide deploys: nothing here runs wrangler or workerd. Its class code copies the shape that
  `Laws.integration.test.ts` runs on workerd in CI, and its types are checked, but the `jsonc` config is checked by no
  tool.
- Line counts and hours are estimates from the siblings' sizes.
