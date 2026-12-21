# How to ask for an access grant

An access grant is a short-lived secret the host gives for one repository and some actions, such as `read` and
`comment`. Asking for one needs a proof from your own permission check: the grant does not run until your check has
filled it.

## Make the proof's key

The proof's key is yours. Make it a service only your permission check provides:

```ts
import { AccessGrant } from "@kalfa/codehost";
import { Context } from "effect";

class AskProof extends Context.Service<AskProof, AccessGrant.Proof>()("app/AskProof") {}
```

A `Proof` is `{ object, actions }`: the object your check was for, and the actions it allowed there.

## Ask, check, grant

```ts
import { Effect } from "effect";

const ask = AccessGrant.ask(repository, ["comment", "read"], { proof: AskProof });
// ask.actions: ["read", "comment"], in the order of AccessGrant.ACTIONS
// ask.object: "repository:acme/board"

const granted = AccessGrant.AccessGrants.use((grants) =>
  Effect.gen(function* () {
    const gives = grants.gives(ask.actions); // what this host gives for the ask, known before it is asked

    // Your permission check runs here, on every action in `gives`, and records each decision.
    const proof: AccessGrant.Proof = { object: ask.object, actions: gives };

    return yield* grants.grant(ask).pipe(Effect.provideService(AskProof, proof));
  }),
);
```

- **Check what the host gives, not what you asked.** Some hosts cannot give one action apart from another: on GitHub,
  `open` brings `close`. `grants.gives(ask.actions)` names them all, and your check must allow all of them.
- **The proof must match.** Its `object` must be `ask.object` exactly, and its `actions` must hold every action in
  `gives`. Any other proof is a bug in your code: the grant dies, and the host is never asked.
- **One ask is one repository.** For two repositories, make two asks.

## Limit a program to particular branches

In kalfa OS, the reviewed project settings supply the branch limit. For example, this relationship lets the
change request program write branches under `fabrikalfa/` in `example/project`:

```toml
[[relationships]]
subject = "program:fabrika/changerequest"
relation = "pusher"
object = "branches:example/project/fabrikalfa/**"
```

The host compares the repository exactly. In the branch pattern, `*` matches within one part, `**` spans
whole parts and a final `/**` requires a child. The example permits `fabrikalfa/7/help` and excludes
`fabrikalfa`. No row grants access to `main`. Without a matching row the host refuses the push.

The OS checks every sender's room access and the running program's branch permission before opening the
writer. An access grant covers repository actions. A hosted writer still needs the check on every action
the provider opens, even after the branch check passes.

## Use the grant

```ts
import { DateTime } from "effect";

const use = Effect.gen(function* () {
  const grant = yield* granted;
  console.log(grant.given); // account, repository, gives, actions, expires: plain and safe to record
  // grant.secret is a Redacted: read it on purpose with Redacted.value, and never log it.
  return grant.opens(repository, "comment", yield* DateTime.now); // true until it expires
});
```

On GitHub, hand the grant to `CodeHostGitHub.granted` to read and write with its secret, as
[How to connect to GitHub](connect-to-github.md) shows.

## Handle a refused grant

`GrantRefused` means the host answered, but its answer is not what was asked. Its `reason`:

| `reason`       | Means                                                                                |
| -------------- | ------------------------------------------------------------------------------------ |
| `repositories` | The answer opens another repository, more than one, or every repository.             |
| `narrower`     | It opens less than you asked.                                                        |
| `wider`        | It opens an action outside what the host gives, and `codehost.grant.wider` is false. |
| `expired`      | It is already out of time.                                                           |

The package ends a refused answer's secret at once, so nobody holds it. The grant can also fail `HostUnavailable`,
`HostRefused` or `HostUnreadable`, as a read does.

## Record the decision and the grant

The package records neither. Record your permission decisions in your check, and the grant with `grant.given` or the
`GrantRefused` error. Neither holds the secret.
