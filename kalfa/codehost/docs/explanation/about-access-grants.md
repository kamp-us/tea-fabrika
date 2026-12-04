# About access grants

A program that writes to a host needs a credential. A long-lived token that can do everything is the easy answer, and
the dangerous one: whoever reads it can do everything too. An access grant is the narrow answer: a secret for one
repository and a few actions, that runs out on its own, usually within the hour.

## Why the grant needs a proof

Whether a program may push to a repository is a permission decision, and it belongs to the app, not to this package.
So the package will not hand out a grant unless the app's own check ran. It makes that a type rule: an ask carries the
key of the app's proof, and `grant(ask)` needs that key in its Effect's requirements. A program with no check does not
compile, and only the app, which made the key, can fill it. The ask never gives the key back.

The grant then reads the proof. Its `object` must be the ask's exact object, and its actions must cover everything the
host gives. A proof for another repository, or one that allows less, is a bug in the app, so the grant dies at once and
the host is never asked. That is a crash, not a refusal, on purpose: a wrong proof should fail a test loudly, not be
handled.

## Why "what the host gives" comes first

Hosts do not give actions one at a time. On GitHub, the permission that opens a pull request also closes one. If the
app checked only what was asked, a grant for `open` would quietly carry `close` past the check. So each host says, before
it is asked, what it gives for an ask: `gives`. The app checks all of it, and the core refuses an answer that opens
more, unless the `codehost.grant.wider` setting allows it. Even then, a grant never opens another repository.

## Why a refused answer is revoked

The core checks every answer: the exact repository, every asked action, nothing wider, not already expired. When it
refuses one, the host has already made a secret that nobody holds. The core ends it at once with the revoke the answer
carries, and the refusal reads the same whether that worked or not. The secret would also run out on its own, so the
revoke is never retried. An interrupt that keeps an answer from the caller is handled the same way.

## Why the secret is never a fact

A grant's record is `grant.given`: the account, the repository, what the host gives, the actions opened and the
expiry. It is a Schema, plain and safe to keep. The secret sits beside it, `Redacted`, in a class that is not a Schema,
so no codec can write it by accident. No span, error or log line holds it.
