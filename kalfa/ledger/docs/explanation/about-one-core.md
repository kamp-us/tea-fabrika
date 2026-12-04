# About one core

The package has three providers: the memory ledger, the SQLite ledger and the Ledger object on Cloudflare. They hold
their entries in very different places, but they behave the same, down to their spans. That is because none of them
writes the Ledger. They share one core, and each gives only a view of its storage.

## What the core holds

`internal/provider.ts` builds the Ledger for every provider: the five calls and their spans, the gate that lets one
write run at a time, the step runner, the handle, and the admissions' place in an append. `internal/checks.ts` holds the
order of an append's checks as two pure functions, and `internal/admissions.ts` holds step 11. No provider writes any
of these again.

So a rule changes in one place. A new check, a new span attribute, a fix to how a resend compares bodies: each is one
edit, and every provider has it.

## What a provider gives

A provider gives a **Book**: a way to run a change on its storage atomically, a way to look at the storage as kept,
and a signal when a change kept an entry. Inside a change, it gives a **Draft**: the storage seen synchronously, with a
few calls to get an entry, read a head, list entries and names, and keep one.

The memory ledger is a Draft over one value in a `SubscriptionRef`. The SQLite ledger is a Draft over its statements.
The Ledger object is the SQLite ledger over the object's own storage, with parked waits added around it.

A Draft is synchronous on purpose. A transaction's step and an admission are synchronous, and they run on the Draft. An
async store, such as D1, cannot be a Draft, so it cannot be a provider. That is a real limit, and the price of a step
that sees a true log.

## Failures, once

A Draft call may throw only a failure. The core records the first, lets no later Draft call reach the storage, and
fails the whole change with it, keeping nothing. So a provider does not need its own rules for half-done work: it throws,
and the core undoes.

The core also checks every stream name and id before any Draft call, so a value sent past the types never reaches a
provider's storage.

## One set of laws

Because the providers share a core, they also share their laws. `@kalfa/ledger/test` holds every law, and each provider
runs the same groups against its own layer. A provider that passes them behaves as the others do.

## Further reading

- The laws and a provider's side: [The laws](../reference/laws.md).
- The storage of each: [The memory ledger](../reference/memory.md), [The SQLite ledger](../reference/sqlite.md),
  [The Ledger on Cloudflare](../reference/cloudflare.md).
