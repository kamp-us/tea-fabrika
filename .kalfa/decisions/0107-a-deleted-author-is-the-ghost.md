# A deleted author is the ghost

A change request whose author was deleted reads as the ghost. In `@kalfa/codehost`, `author` is one of two cases,
`Author.Account` holding a host account or `Author.Ghost` holding nothing, and never empty. The owner chose this
over the empty `Option` of https://github.com/kamp-us/tea-fabrika/pull/2848, because a deleted author is not a
missing one: the host says someone stood there, GitHub says it two ways that must give one answer, and the ghost must
be impossible to act on by type.

## Considered options

- **An empty `Option`** (2848's call, overturned here). It reads as "no author", and GitHub's `ghost` login then read
  as a real account, so one fact had two answers.
- **Tagging `HostAccount` itself** and making the author `HostAccount | Ghost`. It changes how an access grant and its
  record encode, so the ghost wraps nothing and the present case wraps the host account.
- **A made-up account for the ghost.** It lies about who it is, and `AccountId` refuses the ids it would need.

## Consequences

- A gone fork (`SourceBranch.repository`) stays an empty `Option`: only the author changed.
- On GitHub, `user: null` and the exact login `ghost` both read as the ghost; a login that only looks like it is an
  account. That rule lives in the `/github` translator, never in the core.
- A filter can name the ghost, as it can an account (`Filter.author`).
- Settled on https://github.com/kamp-us/tea-fabrika/issues/2921.
