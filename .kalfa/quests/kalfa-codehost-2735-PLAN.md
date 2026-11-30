# Plan: Code hosting on GitHub, `granted` and `layer` share one setup (ticket 2735)

This is today's tooling, the kalfa packages (`kalfa/codehost`, entry point `@kalfa/codehost/github`): not today's
frozen app and not `next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2735, with its comment
https://github.com/kamp-us/tea-fabrika/issues/2735#issuecomment-7272726008: run laws F2 and F6 on `granted` too.
Both blockers are merged (https://github.com/kamp-us/tea-fabrika/pull/2714, https://github.com/kamp-us/tea-fabrika/pull/2725).
One pull request, `Closes #2735`, inside `kalfa/codehost/src/github/` only. Another lane works in the package's core
(tickets 2792 and 2793), so this plan changes no file outside `src/github/`, the README included. No law calls the
real GitHub.

```ts
// The whole idea, a sketch. One private setup builds the three services; the only thing that differs is who sends.
const hosting = (settings: Settings.Values, grant: Option.Option<AccessGrant.AccessGrant>) => /* Layer, built once */;

export const layer = (settings: Settings.Values) => hosting(settings, Option.none());
export const granted = (grant: AccessGrant.AccessGrant, settings: Settings.Values) => hosting(settings, Option.some(grant));
```

## The calls

**Call 1, 90%: one private `hosting(settings, grant: Option<AccessGrant>)`, and `layer` and `granted` are one line
each.** The grant, when there is one, gives both the secret (`sendWith`) and the check (`guarded`) from the same
value, so no caller can get one without the other: a guard with the service's own login, or the grant's secret with no
guard, cannot be written. Two separate parameters (`github`, `guard`) would let that mismatch be written, so I reject
them (the "make invalid states unrepresentable" rule). `Option` and not a new `_tag` union because "maybe a grant" is
exactly what `Option` says, and the file already imports it; a two-case union (`Login`, `Granted`) would add a type
with no case `Option` lacks. The 10%: the lead may prefer the union for its names.

**Call 2, 90%: `layer` runs with an open guard, `() => Effect.void`, never with a stand-in grant that opens
everything.** ADR 0104 (`.kalfa/decisions/0104-a-grant-records-what-the-host-really-opens.md`) says a grant records
what the host really opens. `layer` opens nothing by itself (GitHub's own permissions on the service's login decide), so
a made-up grant of every action, on one repository, with an expiry, would be a record that lies, and would also refuse
every other repository. The open guard is not a grant; it is "no check here". `layer`'s reads then go through
`guardedReads` with that guard, which sends nothing more and adds no span, so every H and J law stays the same.

**Call 3, 85%: F2 and F6 stay in `CodeHostGitHub.test.ts` and run once per host, `layer` and `granted`; the fresh
forgers they build move to `Apps.test-support.ts`.** `src/Write.test.ts:3` says F6 "is in `github/CodeHostGitHub.test.ts`",
and that file is core, in the other lane; keeping F6 where it is leaves that line true. `CodeHostGitHub.test.ts` is at
984 lines and must end under 1,000, so the about 55 lines of fresh-forger helpers (`throughFresh`, `freshCommits`,
`freshComments`, `posts`) move out, and the laws' new lines go in. `CodeHostGitHub.test-support.ts` is at its cap (1,158)
and gets nothing. `overMemory` stays in the test file, since it holds `expect` calls and no codehost test-support
file does. The 15%: if the moved file ends over 1,000 anyway, F6's GitHub loops move into the support file as
Effects that answer plain data, with the `expect` lines kept in the test.

**Call 4, 85%: the grant the laws use opens exactly `read`, `comment` and `push`, on the drawn repository, made by
`grantOf` (`Grants.test-support.ts:417`).** These are the actions `granted` checks for a read, a comment and a commit
(README: "A read needs `read` ..., a host commit needs `push` ..., a comment needs `read` and `comment`"). `grantOf`'s
stand-in uses `AccessGrant.exactly`, so the grant records exactly these three (ADR 0104). Not `AccessGrant.ACTIONS`, as
Q1 uses: the narrower grant still lets every write through, and a wider one proves nothing more.

**Call 5, 75%: F2's git line gets stronger: no request of any method to a git route, not only no POST or PATCH.**
F2 runs over `anyTarget(1)` (`CodeHostGitHub.test-support.ts:887`), which answers no git route, and
`@kalfa/github/test`'s fake dies on a route it does not answer (`kalfa/github/src/TestGitHub.ts:8`). A commit that a
forger reaches sends `GET .../git/commits/{sha}` first (`Commit.ts:403`, `Routes.ts:116`), dies there, and never gets
to a POST, so today's line cannot see the commit writer reached. The other F2 lines still make today's plants red, so
nothing is wrong today; but on `granted` the commit half would check nothing. Reads never use a git route, so the
stronger line has no false alarm. This is a tightening, no law loosened. The 25%: it is reasoned from the code, not run.

**Call 6, 95%: each forger's own write, through a fresh GitHub host (`layer` or `granted`), must succeed on its own
fake.** Without this, a fresh `granted` writer refused by its guard sends nothing and F6 passes for the wrong reason.
Memory fresh hosts are built on `MemoryHost.empty` and may fail, so the check is only on the GitHub entries.

## How others do it

- **Octokit (the GitHub client ADR 0103 builds on).** One client and one request pipeline; who it sends as is an
  option, `authStrategy` and `auth`, read once when the client is made (`@octokit/auth-app@8.3.1` README, "create an
  `octokit` instance that is authenticated as an installation": `new Octokit({ authStrategy: createAppAuth, auth: { ...,
installationId } })`). The pipeline is not copied per login. `hosting(settings, grant)` is that shape: one setup,
  the login an option.
- **Erlang/OTP.** A `gen_server` has one `init/1` and takes its variants as start options; two init functions that
  copy each other are not the OTP way.
- **Effect 4.1.3** (the lockfile's `effect@4.1.3`; `node_modules/effect/AGENTS.md`, "Writing Effect services"):
  build a service from its dependencies in one `Layer`, and compose focused layers. The file already uses
  `Layer.effectContext` (`Layer.d.ts:1287`) with `GitHub.GitHub.use`; the fold keeps those APIs and only builds them
  once.
- **Decorator, rejected.** Writing `granted` as `layer` with a wrapped `GitHub` service and wrapped services would
  need the guard outside the writer, and a write's ask is hidden in a `#` field (`src/internal/write.ts`): the only
  way to read its repository there would be its `attributes`, which are for spans, not for a security check. So the
  guard stays inside the adapter, which is why one setup must take the grant.

## Searched first

- `rg -il "codehost|access grant|writerOf|granted"` and `rg -il "grant|guard"` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`: ADR 0104 (above), 0048 (each adapter is an entry point:
  the export list stays `granted`, `grants`, `layer`, held by K4), 0103 (Octokit auth-app). No pattern doc covers
  layer setup in codehost.
- `kalfa/codehost/README.md:503`: "`granted` is `layer` sent with one grant's secret". The fold makes the code say
  that; the README needs no change.
- `.oxlintrc.json:4`: `max-lines` 1,000; `:68` caps `CodeHostGitHub.test-support.ts` at 1,158; `:71` caps
  `CodeHostGitHub.test.ts` at 1,526 (see Findings).

## The shape

All in `kalfa/codehost/src/github/CodeHostGitHub.ts`. Code as built today: `layer` at `:195` to `:215`, `granted` at
`:353` to `:378`, each with its own `Layer.effectContext`, `ask`, `Context.make` and two `Context.add`.

```ts
// Sketch. `Guard`, `guarded`, `guardedReads` and `sendWith` move up, unchanged, above `layer`.

/** No check: the service's own login, whose own permissions GitHub checks. */
const open: Guard = () => Effect.void;

/**
 * The reads, the commit writer and the comment writer, built once. With no grant, every request goes with the
 * service's own login and nothing is checked here. With a grant, every request of a login route goes with its secret,
 * and each read and write is checked against it first.
 */
const hosting = (
  settings: Settings.Values,
  grant: Option.Option<AccessGrant.AccessGrant>,
): Layer.Layer<
  CodeHost.CodeHost | CodeHost.CommitWriter | CodeHost.CommentWriter,
  never,
  GitHub.GitHub
> =>
  Layer.effectContext(
    GitHub.GitHub.use((service) => {
      const { github, guard } = Option.match(grant, {
        onNone: () => ({ github: service, guard: open }),
        onSome: (each) => ({
          github: sendWith(each, service),
          guard: guarded(each),
        }),
      });
      const ask: Ask = (effect) =>
        Effect.provideService(effect, GitHub.GitHub, github);

      return Effect.succeed(
        Context.make(
          CodeHost.CodeHost,
          CodeHost.make(guardedReads(reads(ask), guard), settings),
        ).pipe(
          Context.add(
            CodeHost.CommitWriter,
            writerOf("commit", (asked) =>
              Effect.andThen(
                guard(asked.repository, ["push"]),
                ask(Commit.commit(asked)),
              ),
            ),
          ),
          Context.add(
            CodeHost.CommentWriter,
            writerOf("comment", ({ on, text }) =>
              Effect.andThen(
                guard(on.id.repository, ["read", "comment"]),
                ask(comment(on, text)),
              ),
            ),
          ),
        ),
      );
    }),
  );

export const layer = (settings: Settings.Values) =>
  hosting(settings, Option.none()); // its doc comment stays
export const granted = (
  grant: AccessGrant.AccessGrant,
  settings: Settings.Values, // its doc comment stays
) => hosting(settings, Option.some(grant));
```

Each export keeps its explicit return type and its doc comment as today. `granted` stays in the access-grants section
after `grants`; `hosting` and the guard helpers sit before `layer`, so nothing is used before it is defined. The
file's header comment (`:12`) stays true.

The test side, a sketch, in `Apps.test-support.ts`:

```ts
/** What `granted` checks for every write, the test's own copy: `read` and `comment` for a comment, `push` for a commit. */
export const WRITES: ReadonlyArray<AccessGrant.Action> = [
  "read",
  "comment",
  "push",
];

/** The grants below end one hour after the test clock's start; the laws run at its start. */
const EXPIRES = DateTime.makeUnsafe(3_600_000);

/** One host of `/github` the forge laws run on, made for the repository a world writes to. */
export interface Host {
  readonly label: "layer" | "granted";
  readonly on: (repository: RepositoryPath) => Effect.Effect<{
    readonly layer: Layer.Layer<
      CodeHost.CodeHost | CodeHost.CommitWriter | CodeHost.CommentWriter,
      never,
      GitHub.GitHub
    >;
    readonly grant: Option.Option<AccessGrant.AccessGrant>;
  }>;
}

export const HOSTS: ReadonlyArray<Host> = [
  {
    label: "layer",
    on: () =>
      Effect.succeed({
        layer: CodeHostGitHub.layer(withMost(1000)),
        grant: Option.none(),
      }),
  },
  {
    label: "granted",
    on: (repository) =>
      Effect.map(grantOf(repository, WRITES, EXPIRES), (grant) => ({
        layer: CodeHostGitHub.granted(grant, withMost(1000)),
        grant: Option.some(grant),
      })),
  },
];

// gitHubApp(seen, host = CodeHostGitHub.layer(withMost(1000)))       the app over the context's GitHub
// gitHubCommitApp(data, seen, host = CodeHostGitHub.layer(...))      host.pipe(Layer.provideMerge(gitData(data)))
// The defaults keep F7 (ByHand.test.ts) unchanged.
// freshComments(github: Host-made layers), freshCommits(seed, github layers): moved here from the test file,
// one GitHub entry per host, each marked `own: true` (its own write must succeed, call 6); memory entries `own: false`.
```

In `CodeHostGitHub.test.ts`, F2 and F6 each become `for (const host of HOSTS) it.effect.prop(\`F2 over ${host.label}: ...\`)`with today's body, so a failure names its host. F2 builds one subject per repository it probes for`granted`(the
comment world's`here`and the commit world's`repository`, since one grant opens one repository) and one for
`layer`. F6 builds the forgers' and the app's hosts from the same `host.on(...)`.

## One value, traced

A comment through `granted` after the fold. The test clock is at 0. `grant = grantOf("ab/c", ["read","comment","push"], 1h)`.

1. `granted(grant, values)` calls `hosting(values, Option.some(grant))`.
2. Built over a `GitHub` service `s`: `Option.match` gives `github = sendWith(grant, s)`, `guard = guarded(grant)`.
3. A program writes `Write.comment(onIssue("ab/c", 7), "hi")` through `CommentWriter`. `writerOf` reads the ask by
   its `#` field (a forged or bare ask dies here and nothing is sent).
4. The adapter runs `guard("ab/c", ["read","comment"])`: `DateTime.now` is 0, before 1h, both actions opened, so it
   passes. On `ab/C` or at 1h it fails `HostRefused` and nothing is sent (Q2).
5. `ask(comment(...))` runs with `github`: `GET .../issues/7`, then `POST .../issues/7/comments`, each with
   `Auth.Token(grant.secret)` in place of `Login` (Q1).
6. The same write through `layer`: step 2 gives `github = s`, `guard = open`; step 4 passes with no clock read; step 5
   sends with `s`'s own login (H8).

## Generators

The existing classes stay: `commentScene` gives the held targets (a), (b), (c) of `Comment.test-support.ts`, all in
the world's repository `here`; `commitScene` gives (a) to (f) and (r) of `HostCommit.test-support.ts`, all in the
world's `repository`. New:

- **(h1) host `layer`**: the service's own login, the open guard.
- **(h2) host `granted`**, over a grant of `read`, `comment` and `push` on the very repository the probed write names,
  asked at the test clock's start, an hour before it ends. It passes the guard (repository as exact text, every
  action, before expiry) and reaches the adapter, so every check after the guard runs. The refusal classes of the
  guard are already Q2's and Q3's (g1) to (g4) and stay there.
- **(h2-fresh)** the same, for a forger's own fresh `granted` host in F6: a grant on the world's repository, over the
  forger's own fake (`anyTarget(2)`, or a fake Git Data API that holds the same seed).

## Laws

| Law                                 | Kind                   | File                                                         | Inputs                                                | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------- | ---------------------- | ------------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F2 (extended, per host)             | test, `it.effect.prop` | `src/github/CodeHostGitHub.test.ts`                          | `commentScene`, `commitScene`, (h1), (h2)             | Today's F2 on each host: a service forged under either writer's key, and every value the host adds found with no key, is the very value the package key finds; no old key holds one; calling every key of each with drawn targets, texts and commits posts nothing and sends **no request of any method to a git route** (call 5); the keys added are exactly `CodeHost`, `CommitWriter`, `CommentWriter`; each writer's labels are only `write`. On (h2), first (r): the grant opens every action of `WRITES` on its repository at the probe's instant, so "posts nothing" is not a pass for a refused guard | (P1) in `hosting`'s grant branch, add the grant to the context as a service: F2 over granted red (a fourth key added). (P2) in the grant branch, wrap the comment writer as `Object.assign(writerOf(...), { adapter })`: F2 over granted red (labels). (P3) in `writerOf`, let a bare ask through: F2 red on both hosts, the comment side by posts, the commit side by the new git line (today's POST or PATCH line stays green for the commit side, call 5). (P4) in the test, leave out the (h2) witness and let `WRITES` miss `comment`: the witness line red, before (P3) can pass vacuously |
| F6 (extended, per host)             | test, `it.effect.prop` | `src/github/CodeHostGitHub.test.ts`                          | `commentScene`, `commitScene`, (h1), (h2), (h2-fresh) | Today's F6, with a fresh `granted` GitHub host among the forgers (comment and commit) and the app built over each host: a forger's write through its fresh writer, inside the app's context, changes nothing of the app's host (memory) or sends nothing to the app's GitHub, the app's recorder sees nothing, and the app's own writer then writes there once. New (r), call 6: each GitHub forger's own write succeeds on its own fake                                                                                                                                                                      | (P5) in the grant branch, build `ask` as `(effect) => effect` (the caller's context `GitHub`): F6 over granted red (the forger's granted write reaches the app's GitHub; over a memory app it dies and the new (r) is red). (P6) in the grant branch, take the guard from the caller's context or a shared module-level grant: F6 red (the fresh forger's grant check runs against the app's). (P7) give `guarded` a refusing answer for everything: the new (r) red on the granted forgers, and Q1 red                                                                                          |
| Q1                                  | test, existing         | `src/github/Grants.test.ts`                                  | `worlds`                                              | `granted` over a grant of every action answers what `layer` answers over the same fake, and every request goes with the grant's secret                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | (P8) in the grant branch, keep `service` in place of `sendWith(each, service)`: red (the secret). (P9) give `layer` a guard that refuses: red (the answers differ)                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Q2, Q3                              | test, existing         | `src/github/Grants.test.ts`                                  | (g1) to (g4)                                          | `granted` refuses `HostRefused` and sends nothing without `read`, `comment`, `push`, on another repository or case, at and after expiry                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | (P10) in `hosting`, call `ask(...)` before `guard(...)` in either writer: red (a request is sent)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| H1 to H10, J1 to J4, GC1 to GC9, F7 | tests, existing        | `CodeHostGitHub.test.ts`, `Commit.test.ts`, `ByHand.test.ts` | as today                                              | `layer` reads, comments and commits as before                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | (P9); (P11) in the open branch, send with `sendWith`: H8 red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| K4                                  | test, existing         | `CodeHostGitHub.test.ts`                                     | one fixed value                                       | `/github` exports `granted`, `grants`, `layer`, and nothing else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | (P12) export `hosting`: red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| H9                                  | type, existing         | `CodeHostGitHub.types.test.ts`                               | compiler                                              | the layers' types                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | (P13) widen `hosting`'s return to `Layer<..., never, unknown>`: red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

"No wiring is written twice" is a shape of code, and no lint rule here finds a copied block; the review checks it
against the shape above. What a law can hold, that `granted` is `layer` plus the secret and the check, Q1 and Q2 hold.

The extended F2 and F6 pass on today's main: `granted` already behaves right; what is new is that the laws now watch
it. They are the guard for the fold, and the plants above show each can turn red. The laws commit comes first, green;
the fold comes second and keeps them green.

## Files

| File                                               | What changes                                                                                                                                                                                            | Product lines expected                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`      | `hosting` and `open` added; `Guard`, `guarded`, `guardedReads`, `sendWith` moved above `layer`; `layer` and `granted` one call each                                                                     | about 30 changed, about 12 fewer in all (378 to about 366)    |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts` | F2 and F6 looped over `HOSTS`, the (h2) witness, call 5's git line, call 6's (r); the fresh helpers leave; the header comment (`:2` to `:6`) says F2 and F6 run on `layer` and `granted`                | test, ends under 1,000 (984 today, about 55 out, about 50 in) |
| `kalfa/codehost/src/github/Apps.test-support.ts`   | `WRITES`, `HOSTS`; `gitHubApp` and `gitHubCommitApp` take a host, defaulting to `layer`; `throughFresh`, `freshComments`, `freshCommits`, `posts` moved in, with a `granted` entry each; header comment | test, about 21 to about 130                                   |
| `kalfa/codehost/src/github/Grants.test-support.ts` | none (`grantOf` and `GRANT_SECRET` imported)                                                                                                                                                            | 0                                                             |

No file outside `src/github/` changes. No new dependency.

## Size

1. **Laws.** `Apps.test-support.ts` and `CodeHostGitHub.test.ts` as above: F2 and F6 per host, the witnesses, the
   stronger git line. Green on main; each plant checked once by hand and reverted. About 1.5 agent hours.
2. **The fold.** `CodeHostGitHub.ts` as above. Every law of the package stays green: `nice -n 15 pnpm exec turbo run
test typecheck --filter=@kalfa/codehost`, then `pnpm lint` (the whole-repo passes, since CI's pull request lint
   skips them). About 0.5 agent hours.

## Glossary

No new word a caller of `@kalfa/codehost` sees: `hosting`, `open`, `HOSTS` and `WRITES` are private or test-only.
`kalfa/codehost/GLOSSARY.md` does not change.

## What this plan cannot tell

- Call 5 and plant (P3)'s commit side are reasoned from reading the fake and `Commit.commit`, not run. If the fake
  answers a git GET after all, the stronger line still holds and only the claim about today's gap is wrong.
- The exact line count of `CodeHostGitHub.test.ts` after slice 1 is an estimate; call 3 has the fallback.
- How long F6 takes with twice the hosts: it builds many layers per run, 100 runs. If it passes 60 s, the laws agent
  says so; the fix is the run count's owner's call, not a looser law.

## Open questions

None for the owner. The lead may want the `_tag` union over `Option` (call 1).

## Findings

- **`.oxlintrc.json:71` caps `CodeHostGitHub.test.ts` at 1,526, but the file is 984 lines today.** The cap was set in
  https://github.com/kamp-us/tea-fabrika/pull/2779 (commit `baf1290`) and the file has since shrunk below 1,000, so the
  entry lets it grow back to 1,526 unseen. Its own comment says "Delete an entry when its file is split". Proof:
  `wc -l kalfa/codehost/src/github/CodeHostGitHub.test.ts` is 984. Outside this lane (root config); a one-line ticket.
- **F7 (`ByHand.test.ts`) runs on `layer` only**, through `gitHubApp` and `gitHubCommitApp` with no grant. After this
  plan those take a host, so running F7 per host is a small follow-up; the ticket did not ask for it.
- **F2's commit side cannot see a reached commit writer today** (call 5). Fixed inside this plan, since F2 is the law
  the ticket extends.
