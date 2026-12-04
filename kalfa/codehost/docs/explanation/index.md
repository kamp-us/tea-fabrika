# Explanation

These pages say why the package works the way it does. Read them away from the keyboard: they hold no steps.

## About one contract for every host

[About one contract for every host](about-one-contract.md) covers the package's central idea. A host sits behind a
small contract in its own words. A read is a value whose answer has its own type, and the core checks every answer. Each
kind of write has its own writer, so what a program may do is in its type. No failure means "empty", and a write says
when it may have applied. One suite of laws holds every adapter to the same answers.

## About the GitHub adapter

[About the GitHub adapter](about-the-github-adapter.md) covers what GitHub's API does not say on its own: one number
list for issues and pull requests, paths that ignore letter case, keyset paging for issues, a commit with no clone, the
race the lease cannot close, and grants as installation tokens.

## About access grants

[About access grants](about-access-grants.md) says why a grant needs the app's proof, why the app checks what the host
gives rather than what it asked, why a refused answer is revoked at once, and why the secret is never a fact.

## About the context

[About the context](about-the-context.md) says what a program can do by writing to Effect's context, what it cannot
reach, and why the context is a line only trusted code may cross.
