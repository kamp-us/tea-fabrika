# Plan: @kalfa/codehost, ask for an access grant (ticket 1967)

This is the kalfa packages (`kalfa/`): not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/1967. Its "Amended 2026-11-30" note wins over its original text, and its
two comments hold (a setting is plain data; `codehost.grant.lasts` is text read with `Schema.DurationFromString`,
decision 1981). It is on the path of the map https://github.com/kamp-us/tea-fabrika/issues/2659 (job 1). One pull
request, https://github.com/kamp-us/tea-fabrika/pull/2701, branch `fabrikalfa/codehost-grant-1967`: the core, `/memory`
and `/test` of `kalfa/codehost`, with the laws run on `/memory`. `/github` stays without grants; that is
https://github.com/kamp-us/tea-fabrika/issues/2662.

```ts
// The whole idea, a sketch. An ask names one repository, the actions, and the key of the app's proof. The proof stays
// in the requirements until the app's guard gives it, and the grant refuses a proof made for any other object.
import { AccessGrant } from "@kalfa/codehost";

const ask = AccessGrant.ask(repository, ["read", "comment"], { proof: MayAsk }); // MayAsk: the app's Permission class
// ask.object === "repository:kamp-us/tea-fabrika"

const program = Effect.gen(function* () {
  const grants = yield* AccessGrant.AccessGrants;
  return yield* grants.grant(ask); // AccessGrant: given (account, repository, actions, expires) and a redacted secret
}); // Effect<AccessGrant, GrantError, AccessGrants | MayAsk>: does not run yet

program.pipe(MayAsk.guard("asker:lead", ask.object)); // MayAsk left the needs: runs once the layers are given

Layer.provideMerge(MemoryHost.grants(grantValues), MemoryHost.layer(host, values)); // no key at all
```

## Doubts, read first

1. **One repository per ask, 70%.** The ticket says "some repositories". A permission check is one subject, one
   permission, one object (`kalfa/permissions/README.md`, "Make a permission"), and a Permission class is one slot in
   an Effect's needs, so one guard gives one proof for one object. Decision 1796's reason ("one honest check on one
   secret would open every secret") then says the object must be the one repository, and an ask of two repositories
   would need two proofs of one class, which one slot cannot hold. Job 1 needs one repository
   (https://github.com/kamp-us/tea-fabrika/issues/2411 is in this repository). A GitHub installation token covers
   repositories of one account only, so a multi-repository grant is narrow on GitHub anyway. What would change it: an
   object for an owner (`owner:kamp-us`), which opens every repository of the owner from one check, the thing 1796
   rejected for secrets. A later many-repository ask is many asks, or its own ticket. The lead may take this call or
   send it to the owner; nothing is built on it before then.
2. **A grant that opens less than asked is refused too, 80%.** The ticket only names "wider". A narrower grant moves
   the failure to a later write that may be half done (the comment posts, the push is refused). GitHub itself refuses
   an ask for permissions the App lacks, so a narrower answer is rare there. `codehost.grant.wider` never allows it.
3. **The failures of a grant drop `TooMany`, 85%.** The original ticket said `ReadError`; a grant reads no list, so
   `GrantError` is `GrantRefused | HostUnavailable | HostRefused | HostUnreadable`. No `WriteMayHaveApplied`: a token
   made but never received opens nothing for us and expires.

## What changes, in one paragraph

A new module `AccessGrant.ts` holds the words of a grant (`Action`, `Ask`, `Given`, `AccessGrant`), its own service
`AccessGrants` with one call, `grant(ask)`, and `make`, which wraps an adapter's one function the way `CodeHost.make`
wraps `Reads`. The core checks the proof's `object` before the host is asked (a defect, as Secrets does), asks the
adapter, then checks the answer in a fixed order: the repositories, the actions (narrower, then wider), the expiry.
Two settings join `Settings.all`: `codehost.grant.lasts` (text, default `"1 hour"`) and `codehost.grant.wider` (true
or false, default false). `Errors.ts` gains `GrantRefused` and `GrantError`. `/memory` gains a plain `access` part of
`Host`, four pure controls and a `grants(settings)` layer that needs no key. `/test` gains the grant suite N1 to N7.
The package records nothing and imports nothing of `@kalfa/permissions` or `@kalfa/ledger`; the README shows how the
app records each grant and each permission decision.

## Searched first

- The ticket, its amendment and both comments; the map 2659 and its settled comment (decisions 2 and 4, "the app
  records; the packages do not"); 2662 (GitHub's side), 2663 (the comment, in flight), 2667 (the app records grants
  and decisions), 1954 (the narrowed installation token), 1755 (the protocol, with the original `grant(ask, key)`
  sketch and "the app's program keeps the ask and the grant's public fields").
- Decisions 1712, 1746, 1796, 1807, 1981, 2655; `rg -il "access grant|grant"`, `"proof|object field"`,
  `"plural service|service name"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`:
  every hit read. Nothing settles the grant's object; 1796 settles how a proof is checked.
  `.kalfa/glossary/GLOSSARY-MAP.md` line 182 still says "Code hosting uses Secrets for the key", which 2655 ended.
- Main at 3a86af5: all of `kalfa/codehost/src`, its README and glossary; `kalfa/secrets/src/Secret.ts`, `Name.ts`
  (`Proof`, `object`), `internal/use.ts` (`prove`), `Recorder.ts`; `kalfa/permissions/README.md` ("Record a decision",
  the reference rule), `src/Proof.ts`; `kalfa/config/src/SettingGroup.ts` (a value's field is the last word of its
  name, so the new settings read as `lasts` and `wider`), `kalfa/config/README.md`, `kalfa/git/src/Settings.ts`
  (duration text above zero); `kalfa/diagnostics/src/Hidden.ts` ("`Schema.Redacted` alone does not do this:
  `Schema.toCodecJson` writes the value it holds in full"); `layer-rules.json` (`kalfa-codehost` imports only
  `kalfa-git` and `kalfa-config`, checked by `pnpm lint`).
- The comment lane's branch, `git show origin/fabrikalfa/codehost-comment:<path>` (PR
  https://github.com/kamp-us/tea-fabrika/pull/2693): its plan `.kalfa/quests/kalfa-codehost-2663-PLAN.md` makes each
  write kind an adapter service in `Write<A, E, R>`, adds `cause` to the host errors, `answered(answer)` for records,
  and the law ids W1 to W6, G4, T6, V8, E1, M4, J1 to J4. This plan takes none of those ids and touches none of its
  lines.
- Installed: `effect` 4.1.3 (`Context.Service`, `Context.Key<out I, out S>`, `Redacted`, `DateTime.now`,
  `DateTime.addDuration`, `DateTime.min`, `DateTime.isLessThan`, `DateTime.formatIso`, `Schema.DateTimeUtc` with an
  ISO JSON codec, `Schema.DurationFromString`, `Schema.Boolean`, `Effect.fn`), `@octokit/openapi-types` 29.0.1
  (`apps/create-installation-access-token`, `installation-token`, `app-permissions`).

## How others do it

- **GitHub** (`@octokit/openapi-types` 29.0.1, "Create an installation access token for an app"): the ask takes
  `repositories` (names in the installation's one account) and `permissions`; "Installation tokens expire one hour from
  the time you create them"; "By default the installation token has access to all repositories that the installation
  can access". The answer has `token`, `expires_at`, `permissions`, `repository_selection` (`all` or `selected`) and
  `repositories`. So the host says what it really opened, and an ask that was not narrowed opens everything: the core
  must read the answer, never trust the ask.
- **OAuth 2.0** (RFC 6749, sections 3.3 and 5.1, from memory, not read this session): the server may give a narrower
  scope than asked and must then say which scope it gave. The same rule as "a grant says which actions it really
  opens".
- **Short-lived credentials** (AWS STS session policies, HashiCorp Vault leases; from memory, not read this session):
  a session's rights are capped by what was asked, and its life is the sooner of the asked time and the issuer's cap.
  That is `min(asked + lasts, host's expiry)`.
- **Secrets in this repo** (decision 1796, `kalfa/secrets/src/internal/use.ts` `prove`): a use asks the app's proof by
  a key in its requirements, reads only the proof's `object`, and dies on a mismatch before any store is asked. The
  grant does exactly this.
- **Effect** (`node_modules/effect/AGENTS.md`, "Context.Service"): a need left in `R` does not run, which is the whole
  guard. `Redacted` hides a value from `toString`, `toJSON` and Node's inspect.
- **Elm and Erlang/OTP** have no say here: no update loop, and no process.

## The shape

### AccessGrant.ts (new)

```ts
// Sketch.
import { Context, DateTime, Duration, Effect, Redacted, Schema } from "effect";

/** One thing an access grant lets its holder do. The glossary's list, in its order. */
export const ACTIONS = ["read", "push", "open", "close", "postCheck", "comment", "putRefRule", "putHostSettings"] as const;
export const Action = Schema.Literals(ACTIONS);
export type Action = typeof Action.Type;

/** Actions with no repeat, in the order of ACTIONS, at least one. */
export const Actions = Schema.Array(Action).check(Schema.isMinLength(1), inOrderNoRepeat);
export type Actions = typeof Actions.Type;

/** What the grant reads from a proof: the object the app's permission check was for. Any value with it counts (1796). */
export interface Proof { readonly object: string }

/** The object a permission check names for an ask of this repository: `repository:` and the path, as written. */
export const object = <P extends string>(repository: P): `repository:${P}` => `repository:${repository}`;

/** An ask: one repository, the actions, and the key of the app's proof. Only `ask` makes one. */
export class Ask<I> {
  readonly #brand: undefined; // no literal is an Ask
  readonly repository: RepositoryPath;
  readonly actions: Actions;
  readonly object: `repository:${string}`;
  readonly proof: Context.Key<I, Proof>;
  /** The span's attributes, and what a record keeps of the ask: no proof, no key. */
  readonly attributes: { readonly "kalfa.codehost.repository": string; readonly "kalfa.codehost.grant.asked": ReadonlyArray<Action> };
  private constructor(...) {}
  static make<I>(repository, actions: readonly [Action, ...Array<Action>], options: { readonly proof: Context.Key<I, Proof> }): Ask<I>;
}
export const ask = Ask.make; // drops repeats and puts the actions in ACTIONS order

/** What the adapter is asked: the ask without its key. */
export class Asked extends Schema.Class<Asked, { readonly brand: unique symbol }>("@kalfa/codehost/AccessGrant/Asked")({
  repository: RepositoryPath,
  actions: Actions,
}) {}

/** An access grant as given, everything but its secret: plain, a Schema, safe to record. */
export class Given extends Schema.Class<Given, { readonly brand: unique symbol }>("@kalfa/codehost/AccessGrant/Given")({
  account: HostAccount.HostAccount, // who the grant acts as
  repository: RepositoryPath, // the one it opens
  actions: Actions, // what it really opens
  expires: Schema.DateTimeUtc, // the first instant it opens nothing
}) {}

/** A short-lived credential: what was given, and the secret. Not a Schema, so no codec can write the secret. */
export class AccessGrant {
  readonly given: Given;
  readonly secret: Redacted.Redacted<string>;
  constructor(fields: { readonly given: Given; readonly secret: Redacted.Redacted<string> }) {}
  /** True when the grant opens this action on this repository at this instant: before `expires`, never at it. */
  opens(repository: RepositoryPath, action: Action, at: DateTime.Utc): boolean;
}

/** What an adapter answers: who, which repositories, which actions, the host's own expiry, and the secret. */
export interface Answer {
  readonly account: HostAccount.HostAccount;
  readonly repositories: "all" | ReadonlyArray<RepositoryPath>;
  readonly actions: ReadonlyArray<Action>;
  readonly expires: DateTime.Utc;
  readonly secret: Redacted.Redacted<string>;
}

/** What an adapter fills: one function. */
export type Give = (asked: Asked) => Effect.Effect<Answer, HostUnavailable | HostRefused | HostUnreadable>;

/** The service that gives access grants. Its own service, beside CodeHost and Writer, so reading or writing never grants. */
export class AccessGrants extends Context.Service<
  AccessGrants,
  { readonly grant: <I>(ask: Ask<I>) => Effect.Effect<AccessGrant, GrantError, I> }
>()("@kalfa/codehost/AccessGrants") {}

/** Wraps an adapter's `give`: the proof check, the rule below, one `codehost.grant` span. Never retries. */
export const make = (give: Give, settings: Settings.GrantValues): AccessGrants["Service"];
```

`make`, as a sketch:

```ts
export const make = (give: Give, settings: Settings.GrantValues): AccessGrants["Service"] => {
  const lasts = Schema.decodeSync(Schema.DurationFromString)(settings.lasts);

  return {
    grant: Effect.fn("codehost.grant")(function* <I>(ask: Ask<I>) {
      yield* Effect.annotateCurrentSpan(ask.attributes);
      const proof = yield* ask.proof; // I stays in R until the app's guard gives it
      if (proof.object !== ask.object) {
        return yield* Effect.die(`the proof is for ${proof.object}, not for ${ask.object}`);
      }
      const asked = yield* DateTime.now; // before the host is asked, so a slow answer never lives longer
      const answer = yield* give(new Asked({ repository: ask.repository, actions: ask.actions }));
      return yield* check(ask, answer, { asked, lasts, wider: settings.wider }); // the rule, then the success attributes
    }),
  };
};
```

### The rule a grant follows, in order, the same on every host

1. The proof's `object` is `ask.object`, exact text, else a defect naming both objects. The host is not asked.
2. The host answers, or fails `HostUnavailable`, `HostRefused` (for example, no access to give for that repository)
   or `HostUnreadable`, passed on as they are.
3. The answer opens exactly the asked repository (`repositories` is the one path, exact text), else
   `GrantRefused { reason: "repositories" }`. `"all"`, another path, a path in another letter case, or the path and
   another all fail here. `codehost.grant.wider` never allows it: the proof was for this repository only.
4. Every asked action is in the answer, else `GrantRefused { reason: "narrower" }`.
5. No answered action is outside the ask, unless `wider` is true, else `GrantRefused { reason: "wider" }`.
6. `expires` is the sooner of `asked + lasts` and the host's expiry. If that is not after the time the answer came
   back, `GrantRefused { reason: "expired" }`.
7. The grant: `Given` with the answer's account, the asked repository, the answered actions (with repeats dropped, in
   `ACTIONS` order) and `expires`; and the secret. On the span: `kalfa.codehost.grant.opened`,
   `kalfa.codehost.grant.expires` (ISO text) and `kalfa.codehost.grant.wider` (true when it opens more than asked).

A refusal sets `kalfa.codehost.grant.refused` to its reason. No span holds the secret or the account.

### Errors.ts (adds, after `WriteError`)

```ts
/** The host's grant is not the one asked: another repository, less or more than asked, or already out of time. */
export class GrantRefused extends Schema.TaggedError<
  GrantRefused,
  { readonly brand: unique symbol }
>()("GrantRefused", {
  reason: Schema.Literals(["repositories", "narrower", "wider", "expired"]),
  asked: Schema.Array(Schema.Literals(ACTIONS)), // imported from AccessGrant.ts as a type-only value list
  opened: Schema.Array(Schema.Literals(ACTIONS)), // may be empty: a host that opened nothing is "narrower"
}) {}

/** Every failure of a grant. */
export type GrantError = GrantRefused | HostUnavailable | HostRefused | HostUnreadable;
```

To keep `Errors.ts` free of a cycle, `ACTIONS` lives in `AccessGrant.ts` and `Errors.ts` imports it; `AccessGrant.ts`
imports the error classes. If the typecheck or the build finds a cycle, `ACTIONS` moves to `src/internal/action.ts`.

### Settings.ts (adds)

```ts
// Duration text above zero, as kalfa/git/src/Settings.ts checks it.
const Lasts = Schema.String.check(
  Schema.makeFilter(isDurationTextAboveZero /* "a length of time above zero, as 1 hour" */),
);

export const grantLasts = Setting.make("codehost.grant.lasts", Lasts).pipe(
  Setting.withDefault("1 hour"),
  Setting.withDescription(
    "How long an access grant lasts at most. The host's own time wins when it is sooner.",
  ),
);

export const grantWider = Setting.make("codehost.grant.wider", Schema.Boolean).pipe(
  Setting.withDefault(false),
  Setting.withDescription(
    "Whether an access grant may open actions that were not asked. Never another repository.",
  ),
);

export const all = [listMost, grantLasts, grantWider] as const;
export type Values = Pick<SettingGroup.Values<typeof all>, "most">; // unchanged, so every read caller stays as it is
export type GrantValues = Pick<SettingGroup.Values<typeof all>, "lasts" | "wider">; // what AccessGrant.make takes
```

### index.ts (adds one export)

```ts
/** An access grant: the ask, what was given, the service that gives one, and `make`, which wraps an adapter's `give`. */
export * as AccessGrant from "./AccessGrant.ts";
```

### MemoryHost.ts (adds)

```ts
// Sketch, beside the fields already there.
export interface Access {
  readonly installed: HashSet.HashSet<RepositoryPath>; // the repositories it gives grants for, exact text
  readonly account: HostAccount.HostAccount; // the account every grant acts as
  readonly opens: Option.Option<ReadonlyArray<AccessGrant.Action>>; // none: exactly what was asked
  readonly lasts: Duration.Duration; // the host's own time for a grant
  readonly failing: Option.Option<HostUnavailable | HostRefused | HostUnreadable>;
}
export interface Host { /* ...the fields there now */ readonly access: Access }
// empty.access: nothing installed, account { id: 1, name: "memory" }, opens none, lasts 1 hour, failing none.

export const install = (host: Host, repository: RepositoryPath): Host;
export const grantAs = (host: Host, how: Partial<Pick<Access, "account" | "opens" | "lasts">>): Host;
export const failGrants = (host: Host, error: HostUnavailable | HostRefused | HostUnreadable): Host;
export const answerGrants = (host: Host): Host;

/** The memory host's rule, pure: a repository it has not installed is HostRefused; else it opens `opens` or the asked actions. */
export const give = (host: Host, asked: AccessGrant.Asked, at: DateTime.Utc, n: number)
  : Result.Result<AccessGrant.Answer, HostUnavailable | HostRefused | HostUnreadable>;
// The secret is the text `memory-access-grant-<n>`, n counting from 1 in each layer build. No key signs anything.

/** The memory host's grants, over its controls: Layer<AccessGrants, never, MemoryHost>. */
export const grants = (settings: Settings.GrantValues): Layer.Layer<AccessGrant.AccessGrants, never, MemoryHost>;
```

`grants` reads the host with the `MemoryHost` control `get`, so `MemoryHost.layer`, its service and its layer type do
not change, and the comment lane's hunks in `MemoryHost.ts` meet none of these. The count lives in a `Ref` of the
`grants` layer.

### /test: the grant suite, in its own file

`src/AccessGrantTest.ts` (new, not a test file) holds `GrantSubject`, `GrantSeed`, `GrantTrouble`, `GRANT_LAWS` and the
suite N1 to N7. `CodeHostTest.ts` gains one small hunk: a re-export and `accessGrants(name, subject, options)`, which
calls the suite with its own `done`, so every suite still writes to the one tally `lawsRun` reads.

```ts
export interface GrantSeed {
  readonly installed: ReadonlyArray<RepositoryPath>;
  readonly account: { readonly id: number; readonly name: string };
  readonly opens: Option.Option<ReadonlyArray<AccessGrant.Action>>; // none: exactly what is asked
  readonly lasts: Duration.Duration; // the host's own time
}
export type GrantTrouble = HostUnavailable | HostRefused | HostUnreadable;

export interface GrantSubject<R> {
  /** A new host from this seed, with these settings: one for each case of each run. */
  readonly host: (
    seed: GrantSeed,
    settings: Settings.GrantValues,
  ) => Layer.Layer<AccessGrant.AccessGrants | R>;
  /** The next grants fail with this trouble, or answer again with none. */
  readonly fail: (trouble: Option.Option<GrantTrouble>) => Effect.Effect<void, never, R>;
}

CodeHostTest.accessGrants("memory", subject, { runs: 100, timeout: 60_000 });
```

The suite gives each ask a proof of its own stand-in key (`Context.Service<..., { readonly object: string }>`), so a
runner needs no Permissions. `GrantSeed` and `GrantTrouble` are plain, so 2662's runner over `@kalfa/github/test` needs
no `/memory`.

### /github

No change to code. Its README section says it gives no `AccessGrants` yet, and that the grant on GitHub is
https://github.com/kamp-us/tea-fabrika/issues/2662.

## The calls

- **The proof's object is `repository:<path>`, 80% (with doubt 1 above).** Codehost declares it as `object(path)`, as
  Secrets declares `secret:<name>`, so the app's model has a type `repository` and checks `ask.object`. The path is
  kept exactly, letter case included, like every repository path in this package. A proof for another object is a
  defect, never a typed error, and the host is never asked (1796, Secrets' `prove`). A path that holds `:` or `#` is a
  valid repository path here but no Permissions reference, so a real Permissions check of it dies; GitHub's names
  hold neither, and the README says so.
- **Codehost reads only `object`, never `permission`, 90%.** Which Permission class goes with which actions is the
  app's code, written once beside the ask, as a Secret's key is written beside its name. Reading `permission` would
  make the app name its permissions after this package's actions, which 1712 rules out.
- **`AccessGrants` is its own service with its own layer function, 85%.** As `Writer` is beside `CodeHost`: a program
  that only reads or writes cannot ask for a grant, and an adapter that has none (`/github` today) offers none, with no
  stub. `grant` stays the ticket's one call. Plural like Secrets' `Secrets`, the service that gives secrets.
- **`AccessGrant` is not a Schema; `Given` is, 85%.** `Schema.Redacted` writes its value in full under
  `Schema.toCodecJson` (`kalfa/diagnostics/src/Hidden.ts`), and a secret written back as an empty `Redacted` would be
  a grant that opens nothing. So the secret sits beside a Schema of everything else, and a record keeps `given`.
- **Actions are a list with no repeat in a fixed order, not a set, 75%.** Two equal asks are equal values and record
  the same bytes. A set would need its own equality and a JSON order.
- **`codehost.grant.wider` is true or false, 85%.** The ticket names one switch. A list of actions allowed beyond the
  ask is a later setting if one is ever needed; nothing is lost by a boolean now, since records keep asked and opened.
- **Settings stay split: `Values` (reads) and `GrantValues` (grants), 85%.** Every read caller, test and adapter of
  today keeps `{ most }`, and the comment lane's call sites do not move.
- **The account is in the answer, never in a span, 80%.** "An access grant is given to one host account." A span holds
  no account in this package (README, "No title, description or account is ever an attribute"); a record may keep it.
- **Expiry counts from before the host is asked, 85%.** A slow answer cannot stretch a grant past `lasts`. The
  refusal for "expired" compares with the time the answer came back.

## One value, traced: job 1's grant for the comment

1. The app (2667) declares `class MayAsk extends Permission<MayAsk>()("fabrikalfa/MayAsk", { model, on: "repository",
   permission: "comment" }) {}` and builds `ask = AccessGrant.ask(repository, ["comment", "read"], { proof: MayAsk })`,
   with `repository` the decoded path `kamp-us/tea-fabrika`. The ask holds `actions: ["read", "comment"]` (ACTIONS
   order) and `object: "repository:kamp-us/tea-fabrika"`. Nothing ran.
2. `grants.grant(ask)` is `Effect<AccessGrant, GrantError, AccessGrants | MayAsk>`. It cannot be run as it is.
3. The app checks: `MayAsk.check("asker:lead", ask.object)` gives a proof `{ subject: "asker:lead", permission:
   "comment", object: "repository:kamp-us/tea-fabrika" }`. The app records the decision as allowed, then runs the grant
   with `MayAsk.provide(proof)`.
4. Span `codehost.grant` opens with `kalfa.codehost.repository: "kamp-us/tea-fabrika"` and
   `kalfa.codehost.grant.asked: ["read", "comment"]`. The core yields `MayAsk`, reads `proof.object`, and finds it is
   the ask's object.
5. It reads the clock: 10:00:00Z. It asks the adapter with `Asked { repository, actions }`: no key, no proof.
6. On `/memory` with `install(host, repository)` done: the answer is the account `{ id: 1, name: "memory" }`,
   repositories `["kamp-us/tea-fabrika"]`, actions `["read", "comment"]`, expires 11:00:00Z (the host's hour), secret
   `memory-access-grant-1`. (On GitHub, 2662: the narrowed installation token's answer, turned into the same words.)
7. The rule: one repository, the asked one; nothing narrower; nothing wider; expires is the sooner of 11:00:00Z and
   10:00:00Z + 1 hour, 11:00:00Z, after the answer's time.
8. The grant: `given = Given { account, repository, actions: ["read", "comment"], expires: 11:00:00Z }` and the
   secret. The span gets `opened: ["read", "comment"]`, `expires: "...T11:00:00.000Z"`, `wider: false`, and ends.
9. The app records `{ asker: "asker:lead", attributes: ask.attributes, answer: grant.given }`. The record has no token.
   `grant.opens(repository, "comment", 10:59:59.999Z)` is true; at 11:00:00Z it is false; `"push"` is false at any time.
10. Had the host opened `["read", "comment", "push"]` with `wider: false`: `GrantRefused { reason: "wider", asked:
    ["read", "comment"], opened: ["read", "push", "comment"] }`, the span's `refused: "wider"`, and the record keeps the
    refusal, a Schema value. Had the app's check been denied: Permissions' `Denied`, recorded as refused, and the host
    was never asked.

The app's code for steps 3 and 9, which the README shows (a sketch, the app's, not this package's):

```ts
const granted = <I>(subject: `asker:${string}`, ask: AccessGrant.Ask<I>) =>
  MayAsk.check(subject, ask.object).pipe(
    Effect.tap(({ subject, permission, object }) =>
      record({ subject, permission, object, result: "allowed" }),
    ),
    Effect.tapErrorTag("Denied", ({ subject, permission, object }) =>
      record({ subject, permission, object, result: "refused" }),
    ),
    Effect.flatMap((proof) =>
      AccessGrant.AccessGrants.use((grants) => grants.grant(ask)).pipe(
        Effect.onExit((exit) =>
          recordGrant(
            subject,
            ask.attributes,
            Exit.map(exit, (grant) => grant.given),
          ),
        ),
        MayAsk.provide(proof),
      ),
    ),
  );
```

## What fact is lost if not recorded now

Who asked, for which repository and actions, what the host really opened, until when, and why a grant was refused
exist only at the moment of the grant. This package gives all of them as plain values at that moment (`ask.attributes`,
`grant.given`, a `GrantRefused` with `asked` and `opened`) so the app's record (2667) loses none. Who asked is the
app's (its token names the asker). The secret is never a fact.

## Generators

Asks, over drawn repository paths (two to four parts, dots, dashes, mixed case):

- `(a)` one action; `(b)` two to seven actions with `comment` among them, drawn in any order with repeats; `(c)` all
  eight.

Host answers (on `/memory` through `GrantSeed`, in core laws through a stand-in `give`):

- `(e)` exactly the asked repository and actions.
- `(w)` the asked actions and one more that was not asked. Passes the repository and narrower checks, reaches wider.
- `(n)` the asked actions less one (asks of two or more), and `(n0)` no actions at all. Pass the repository check,
  reach narrower.
- `(nw)` one asked action swapped for one not asked: narrower and wider at once, for the order.
- `(r1)` another repository of the same owner; `(r2)` the asked path in another letter case; `(r3)` the asked path and
  another; `(r4)` `"all"`. Core only, since `/memory` always answers the asked path. Each reaches the repository check.
- `(t1)` host time shorter than `lasts`; `(t2)` longer; `(t3)` equal; `(t0)` host time zero or already past (passes
  repository, narrower and wider, reaches expired). Drawn `lasts` texts: `"1 hour"`, `"90 seconds"`, `"2 days"`.
- `(x)` a repository not installed, and `(x2)` the installed path in another letter case. Reach `/memory`'s installed
  check.
- `(f)` each `GrantTrouble`: `HostUnavailable`, `HostRefused`, `HostUnreadable`.

Proofs, each one present and well formed, so each passes "a proof is there" and reaches the object check:

- `(p1)` the ask's object; `(p2)` another repository's object; `(p3)` the ask's path in another letter case; `(p4)` the
  same path under another type, `secret:<path>`; `(p5)` a prefix and an extension of the path
  (`repository:kamp-us/tea`, `repository:kamp-us/tea-fabrika-x`).

Settings: `(s0)` `wider: false`; `(s1)` `wider: true`. Instants: `(i)` a drawn start, and the instants `expires - 1 ms`,
`expires`, `expires + 1 ms`.

Settings texts: `(d1)` good duration texts above zero; `(d2)` refused: `""`, `"ten"`, `"0 seconds"`, `"-1 hour"`,
`"Infinity"`, a number as text.

## Laws

All run in memory on every pull request, with `@effect/vitest` property runs (100, the package's `SEED`) and
`TestClock`, unless said. New ids only: N for the suite, and G5 to G7, T7, V9, S2, M5 beside the comment lane's G4, T6,
V8, M4.

| Id  | Kind                          | What holds                                                                                                                                                                                                                                                                                                                                                                                                                                                | Inputs                                                                       | Plant (product code wrong, law red)                                                                                                                  |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | test, `/test` suite           | A grant answered `(e)` gives `given` with the seed's account, the asked repository, exactly the asked actions in ACTIONS order, and the secret; `opens` is true for each asked action on that repository before `expires`, false for every other action and for `(r1)`, `(r2)` paths                                                                                                                                                                      | `(a)` to `(c)` × `(e)` × `(s0)`, `(s1)` × `(i)`                              | answer every action in `/memory`; `opens` ignores the repository; `ask` keeps repeats (`(b)` red)                                                    |
| N2  | test, `/test` suite           | `(w)` under `(s0)` fails `GrantRefused` `wider` with `asked` and `opened`; under `(s1)` gives a grant whose actions are the opened ones and whose span has `wider: true`                                                                                                                                                                                                                                                                                  | `(a)`, `(b)` × `(w)` × `(s0)`, `(s1)`                                        | read `wider` inverted; give the asked actions when wider is allowed                                                                                  |
| N3  | test, `/test` suite           | `(n)` and `(n0)` fail `GrantRefused` `narrower` under both settings                                                                                                                                                                                                                                                                                                                                                                                       | `(b)`, `(c)` × `(n)`, `(n0)` × `(s0)`, `(s1)`                                | let `wider: true` pass a narrower answer; skip the narrower check                                                                                    |
| N4  | test, `/test` suite           | `expires` is the sooner of start plus `lasts` and the host's time; `opens` is true at `expires - 1 ms` and false at `expires` and after, for every action; `(t0)` fails `GrantRefused` `expired`                                                                                                                                                                                                                                                          | `(a)` × `(t0)` to `(t3)` × `(i)` × drawn `lasts`                             | take the later time; `opens` with `<=`; skip the expired check (`(t0)` red)                                                                          |
| N5  | test, `/test` suite           | `(x)`, `(x2)` fail `HostRefused`; each `(f)` fails with that very error; after `fail(none)` the same ask is granted                                                                                                                                                                                                                                                                                                                                       | `(a)` × `(x)`, `(x2)`, `(f)`                                                 | `/memory` checks installed case-insensitively (`(x2)` red); the core maps `HostUnreadable` to `HostRefused`                                          |
| N6  | test, `/test` suite           | The secret's text is in no span name, attribute, event or status, no log line, no error's message or JSON, not in `String(grant)`, `JSON.stringify(grant)`, Node's inspect of the grant, or `Given`'s JSON                                                                                                                                                                                                                                                | `(e)` × `(s0)`, `(w)` × `(s1)`, `(t1)`; a test logger and the suite's tracer | annotate the secret; hold it as a plain string; put it in `Given`                                                                                    |
| N7  | test, `/test` suite           | Each grant ends one span `codehost.grant` with the repository and the asked actions; on success the opened actions, `expires` as ISO text and `wider`; on a refusal `refused` and its reason, and no success attribute; no attribute holds the account's name or id                                                                                                                                                                                       | every class above                                                            | annotate `opened` before the checks (red on refusals); annotate the account                                                                          |
| G5  | test, core                    | With `(p1)` the stand-in `give` is called once with `Asked` of the very repository and actions; with `(p2)` to `(p5)` the grant dies (a defect, no typed error) with a message naming both objects, and `give` is never called                                                                                                                                                                                                                            | `(a)`, `(b)` × `(p1)` to `(p5)`                                              | compare with `startsWith` (`(p5)` red); compare lowercased (`(p3)` red); compare only after the colon (`(p4)` red); call `give` before the check     |
| G6  | test, core                    | `(r1)` to `(r4)` fail `GrantRefused` `repositories` under both settings; an answer wrong in two ways fails with the first in the rule's order: `(r1)` with `(w)` is `repositories`, `(nw)` is `narrower`, `(w)` with `(t0)` is `wider`                                                                                                                                                                                                                    | stand-in answers × `(s0)`, `(s1)`                                            | let `wider: true` pass another repository; check wider before narrower (`(nw)` red)                                                                  |
| G7  | test, core                    | `make` hands `give` each ask once and never retries a failure; `expires` counts from the time before `give` (a stand-in `give` that moves the `TestClock` on by a drawn length)                                                                                                                                                                                                                                                                           | `(f)` × stand-in; drawn lengths                                              | wrap `give` in `Effect.retry`; read the clock after the answer for the base                                                                          |
| T7  | type                          | `grant(ask)` is `Effect<AccessGrant, GrantError, I>`; a program with no guard does not run (`@ts-expect-error` on `Effect.runPromise`); with a stand-in guard (`Effect.provideService(key, proof)`) it runs; `AccessGrants` is on neither `CodeHost` nor `Writer`; an object literal is no `Ask`; `ask` with no action does not compile; a key whose shape has no `object` does not compile; `GrantError` holds no `TooMany` and no `WriteMayHaveApplied` | none: types                                                                  | give `grant` `R = never` (take the proof with `Effect.orDie` or as a plain argument); make `Ask`'s constructor public; add `TooMany` to `GrantError` |
| V9  | test, values                  | `ACTIONS` is the glossary's eight, in order; `Actions` refuses empty, repeats and another order; `ask` drops repeats and orders; `object(path)` is `repository:` and the path, byte for byte; `Asked`, `Given` and `GrantRefused` round trip through JSON (`expires` as ISO text) and are equal by fields                                                                                                                                                 | `(a)` to `(c)`, drawn paths with mixed case                                  | lowercase in `object`; sort `Actions` by name (red: `postCheck` before `push`)                                                                       |
| S2  | test, settings                | `codehost.grant.lasts` defaults to `"1 hour"`, takes `(d1)`, refuses `(d2)`; `codehost.grant.wider` defaults to false and takes true and false; both have a description and are in `all`; a group joined with `all` gives them as `lasts` and `wider`, the defaults and the environment's values                                                                                                                                                          | `(d1)`, `(d2)`, both booleans                                                | default `"2 hours"`; accept `"0 seconds"`; leave `grantWider` out of `all`                                                                           |
| M5  | test, `/memory`               | `install`, `grantAs`, `failGrants`, `answerGrants` and `give` leave the host they were given as it was; `give` refuses an uninstalled path by exact text; each grant of one layer build has its own secret, and no key or Secrets service is in the layer's needs                                                                                                                                                                                         | the classes `(x)`, `(x2)`, `(e)`, `(w)` as seeds                             | change `access` in place; give every grant one secret                                                                                                |
| M2  | scenario, `/memory` (updated) | The tally names every law of every suite on `/memory`, N1 to N7 among them                                                                                                                                                                                                                                                                                                                                                                                | the suites' own tally                                                        | leave the `accessGrants` call out                                                                                                                    |
| K1  | scenario, package (updated)   | The dependencies are still only Source control, Configuration (and Diagnostics once 2663 lands): no `@kalfa/permissions`, no `@kalfa/ledger`, in dependencies, peers or dev dependencies                                                                                                                                                                                                                                                                  | the manifest at head                                                         | add `@kalfa/permissions` as a dev dependency                                                                                                         |
| K2  | scenario, package (updated)   | The root gives `AccessGrant`, the very module                                                                                                                                                                                                                                                                                                                                                                                                             | the root at head                                                             | export a copy of `AccessGrant`                                                                                                                       |
| L   | lint                          | `pnpm lint`, whose `lint:layers` holds `kalfa-codehost` to `kalfa-git` and `kalfa-config`, so an import of `@kalfa/permissions` anywhere in `kalfa/codehost/src` fails                                                                                                                                                                                                                                                                                    | the repo                                                                     | import `Proof` from `@kalfa/permissions` in `AccessGrant.ts`                                                                                         |

No law reads the real GitHub. No law uses a real Permissions proof, since Code hosting imports nothing of Permissions:
that law belongs to the app, where both are joined (Findings, 2667).

## Files

| File                                             | Change                                                                                                                                                                                                                                                                                                                                                                                                        | Product lines expected |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/codehost/src/AccessGrant.ts`              | new: `ACTIONS`, `Action`, `Actions`, `Proof`, `object`, `Ask`, `ask`, `Asked`, `Given`, `AccessGrant`, `Answer`, `Give`, `AccessGrants`, `make` and the rule                                                                                                                                                                                                                                                  | 190                    |
| `kalfa/codehost/src/Errors.ts`                   | adds `GrantRefused`, `GrantError` (one hunk after `WriteError`)                                                                                                                                                                                                                                                                                                                                               | 20                     |
| `kalfa/codehost/src/Settings.ts`                 | adds `grantLasts`, `grantWider`, `GrantValues`; `all` holds three                                                                                                                                                                                                                                                                                                                                             | 35                     |
| `kalfa/codehost/src/index.ts`                    | adds the `AccessGrant` export                                                                                                                                                                                                                                                                                                                                                                                 | 7                      |
| `kalfa/codehost/src/MemoryHost.ts`               | adds `Access`, `Host.access`, `empty.access`, `install`, `grantAs`, `failGrants`, `answerGrants`, `give`, `grants`                                                                                                                                                                                                                                                                                            | 90                     |
| `kalfa/codehost/src/AccessGrantTest.ts`          | new: `GrantSeed`, `GrantTrouble`, `GrantSubject`, `GRANT_LAWS`, N1 to N7                                                                                                                                                                                                                                                                                                                                      | test                   |
| `kalfa/codehost/src/CodeHostTest.ts`             | one hunk: re-export the grant types and `accessGrants`, which writes to the one tally                                                                                                                                                                                                                                                                                                                         | test, 10               |
| `kalfa/codehost/src/AccessGrant.test-support.ts` | new: the generators above, a stand-in `give` that counts, a stand-in proof key and guard                                                                                                                                                                                                                                                                                                                      | test                   |
| `kalfa/codehost/src/AccessGrant.test.ts`         | new: G5, G6, G7, V9                                                                                                                                                                                                                                                                                                                                                                                           | test                   |
| `kalfa/codehost/src/AccessGrant.types.test.ts`   | new: T7                                                                                                                                                                                                                                                                                                                                                                                                       | test                   |
| `kalfa/codehost/src/Settings.test.ts`            | adds S2                                                                                                                                                                                                                                                                                                                                                                                                       | test                   |
| `kalfa/codehost/src/MemoryHost.test.ts`          | adds M5 and the `accessGrants` call; M2's list gains N1 to N7                                                                                                                                                                                                                                                                                                                                                 | test                   |
| `kalfa/codehost/src/Package.test.ts`             | K1's "no Permissions, no Ledger" words; K2 gains `AccessGrant`                                                                                                                                                                                                                                                                                                                                                | test                   |
| `kalfa/codehost/README.md`                       | first lines name grants; new "Access grants" (the ask, the proof and its object, the rule, failures, the span, the two settings) with "Recording an access grant and its permission decision" in the shape of "Recording a write"; the adapter's side gains `make(give, grantValues)`; the memory host's access controls and `grants`; the grant suite; "On GitHub" says it gives no access grants yet (2662) | prose                  |
| `kalfa/codehost/GLOSSARY.md`                     | under "### Access": "Wider" and "Narrower"; "Action" keeps its list                                                                                                                                                                                                                                                                                                                                           | prose                  |
| `kalfa/codehost/package.json`                    | the description names access grants                                                                                                                                                                                                                                                                                                                                                                           | 1                      |
| `.kalfa/glossary/GLOSSARY-MAP.md`                | line 182, "Code hosting uses Secrets for the key ...", becomes "Code hosting takes a Permissions proof by its object" (1796, 2655)                                                                                                                                                                                                                                                                            | prose                  |

About 340 product lines and 1 100 test lines. No new dependency, script or setting file; `layer-rules.json` and
`pnpm-lock.yaml` do not change.

## Size

Each slice lands whole, with its laws, on main as it is (2680 merged). The comment lane (2663) may land before or after;
both touch `Errors.ts`, `index.ts`, `MemoryHost.ts`, `CodeHostTest.ts`, `MemoryHost.test.ts`, `Package.test.ts`, the
README and the glossary only in separate, added hunks, so a rebase is plain git.

1. **The words and settings.** `AccessGrant.ts` values (no service yet), `GrantRefused`, the two settings, the root
   export; V9, S2, K1, K2. About 1.5 agent hours.
2. **The service and the rule.** `AccessGrants`, `make`, the rule and the span; G5, G6, G7, T7. About 2 agent hours.
3. **The memory host and the suite.** `MemoryHost`'s access part and `grants`, `AccessGrantTest.ts`, the
   `CodeHostTest` hunk; N1 to N7 on `/memory`, M5, M2. About 3 agent hours.
4. **The words for people.** README, glossary, map line, package description. About 1 agent hour.

## New names

For `kalfa/codehost/GLOSSARY.md`, under "### Access":

**Wider**:
An access grant that opens an action that was not asked. It is refused unless `codehost.grant.wider` allows it, and
it never opens another repository.
_Avoid_: broader, extra, over-scoped, escalated

**Narrower**:
An access grant that does not open every action that was asked. It is always refused.
_Avoid_: partial, reduced, degraded

Code names, no glossary entry: `Ask` (the README already says "the ask" for a host commit), `Given` (an access grant
as given, without its secret), `AccessGrants` (the service), `GrantRefused`, `GrantError`.

## Validation

`pnpm format`, `pnpm lint`, the codehost test files by path while building, then
`nice -n 15 pnpm exec turbo run test --affected -- --maxWorkers=3`, `pnpm check` and `pnpm typecheck`, as `AGENTS.md`
says. Nothing runs on the laptop's real services; nothing needs a key.

## What this cannot tell us

- How GitHub's permission list maps to these eight actions, and whether every GitHub grant comes back wider (GitHub
  always adds `metadata: read`). That is 2662's to settle and test; it may mean the app asks `read` with every grant.
- Whether a real Permissions proof's `object` still passes this check if Permissions ever renames the field: no type
  says so, and no law here can see it (1796's own consequence).
- Whether one repository per ask is the owner's wish (doubt 1).
- Clock skew between this process and the host: `expires` trusts the host's time as sent.

## Open questions

None the lead cannot take. The calls at the top, one repository per ask (70%) and the narrower refusal (80%), are the
lead's to take or send to the owner.

## Findings

- **The map's relationship line is stale.** `.kalfa/glossary/GLOSSARY-MAP.md` line 182 says "Code hosting uses
  Secrets for the key it asks the host with when it makes an access grant"; decision 2655 moved the key to
  `@kalfa/github`. This plan's files table fixes that one line, since the grant is what it describes.
- **The app's law for the proof.** 2667 should hold the law 1796 asks for: a real Permissions proof for
  `AccessGrant.object(repository)` passes the grant, and one for another repository dies. Only the app imports both.
  https://github.com/kamp-us/tea-fabrika/issues/2667
- **GitHub's grant needs an account.** GitHub's token answer has no bot account; 2662 must read it (the App's bot user)
  to fill `Answer.account`. https://github.com/kamp-us/tea-fabrika/issues/2662
- **Job 1's comment needs `read` too.** The comment lane's plan reads the issue before it posts, so the grant 2668 asks
  for is `["read", "comment"]`, as traced above. https://github.com/kamp-us/tea-fabrika/issues/2668
- **A repository path may hold `:` or `#`,** which a Permissions reference refuses, so no real proof exists for such a
  path and the app's check dies on it. GitHub's names hold neither. Whether `RepositoryPath` should refuse them is its
  own small question, not this ticket's.
