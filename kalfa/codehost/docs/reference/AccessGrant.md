# `AccessGrant`

`AccessGrant` is a module of `@kalfa/codehost`'s root. An access grant is a short-lived secret a host gives one host
account for one repository and some actions. The module holds the ask, what was given, the service that gives one, and
`make`, which wraps an adapter's function.

## Actions

`AccessGrant.ACTIONS` lists every action, in the order an ask and a grant keep them:

`read`, `push`, `open`, `close`, `postCheck`, `comment`, `putRefRule`, `putHostSettings`, `putRepositoryVariable`.

`Action` is the Schema of one. `Actions` is the Schema of a list: at least one, no repeat, in that order.

## The ask

```ts
ask<I>(repository, actions: [Action, ...Action[]], options: { proof: Context.Key<I, Proof> }): Ask<I>
```

Makes an ask of one repository and at least one action. It drops repeats and puts the actions in `ACTIONS` order. The
ask is frozen. Its members:

| Member       | Is                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `repository` | The repository path.                                                                                                                |
| `actions`    | The asked actions, an `Actions`.                                                                                                    |
| `object`     | `repository:` and the path: what a proof must name.                                                                                 |
| `attributes` | An `AskAttributes`: `{ "kalfa.codehost.repository": string, "kalfa.codehost.grant.asked": ReadonlyArray<Action> }`, safe to record. |

An ask does not give its proof key back: only the app that made the key can fill it.

| Export               | Is                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| `Proof`              | `{ object: string, actions: ReadonlyArray<Action> }`: what the grant reads from the app's proof. |
| `object(repository)` | `` `repository:${repository}` ``.                                                                |
| `Asked`              | `{ repository, actions }`: what an adapter is asked, with no proof and no key.                   |

## `AccessGrants`

The service that gives grants. It is its own service, beside `CodeHost` and the writers.

| Member           | Is                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gives(actions)` | What this host gives for an ask: the asked actions and every one it cannot give apart from them, in order. Pure and known before the host is asked. |
| `grant(ask)`     | `Effect<AccessGrant, GrantError, I>`: the grant, needing the ask's proof key `I`.                                                                   |

### The rule `grant` keeps

In order, the same on every host:

1. What the host gives holds every asked action, once, in order. Else the grant dies: the adapter is wrong.
2. The proof's `object` is `ask.object`, and its `actions` hold everything the host gives. Else the grant dies, naming
   the objects or the missing actions, and the host is never asked.
3. The host answers, or fails `HostUnavailable`, `HostRefused` or `HostUnreadable`, passed on as they are.
4. The answer opens exactly the asked repository, never `"all"` or another as well. Else `GrantRefused` `repositories`.
5. It opens every asked action. Else `narrower`.
6. It opens no action outside what the host gives, unless `codehost.grant.wider` is true. Else `wider`.
7. It is not already out of time. Else `expired`.

An answer that opens every asked action but less than the host gives is a grant of what it opened. A refused answer's
secret is revoked once, before the refusal returns, and never on a grant; the refusal is the same whether the revoke
worked or not, and it is not retried. An interrupt waits while the host answers, except where the adapter lets it in,
and an answer the interrupt keeps from the caller is revoked the same way. `AccessGrants` never retries.

## What is given

`AccessGrant.AccessGrant` is a class, not a Schema, so no codec can write its secret.

| Member                            | Is                                                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `given`                           | A `Fresh`: `{ account, repository, repositoryId, gives, actions, expires }`. A `Given`, so a record keeps it as one. |
| `secret`                          | A `Redacted<string>`.                                                                                                |
| `revoke`                          | Ends the secret at the host.                                                                                         |
| `opens(repository, action, at)`   | True only on that repository (exact text), for an opened action, before `expires` and never at it.                   |
| `refusal(repository, action, at)` | Why it does not open that: `expired` from `expires` on, else `grant`; none when it does.                             |

`repositoryId` is the host's own number for the repository (an `AccessGrant.RepositoryId`), taken from the answer's entry for it; it stays the same when the repository is renamed. A `Given` is what a record reads back: one made before the id was kept has none, so its `repositoryId` is optional. `Fresh` is a `Given` whose id is always there.

`expires` is the sooner of the host's own expiry and `codehost.grant.lasts` counted from before the host was asked.

## For an adapter

| Export                                                  | Is                                                                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Answer`                                                | `{ account, repositories: "all" \| { path, id }[], actions, expires, secret, revoke }`: what the host really gave, each listed path with the host's own number. |
| `Give`                                                  | `(asked, restore) => Effect<Answer, HostUnavailable \| HostRefused \| HostUnreadable>`. Run with interrupts held; `restore` lets them back in.                  |
| `Gives`                                                 | `(asked: Actions) => Actions`.                                                                                                                                  |
| `exactly`                                               | The `Gives` of a host that gives any set exactly: the ask itself.                                                                                               |
| `make({ give, gives }, settings: Settings.GrantValues)` | The service, with the proof check, the rule and the span.                                                                                                       |
| `Answered`                                              | The answer without its secret, as `GrantRefused` holds it.                                                                                                      |

The core checks every answer, so an adapter never trusts the ask: it answers what the host said. A host that cannot end
a secret early answers `revoke` as `Effect.void`. An adapter that gives no grants offers no `AccessGrants`.
