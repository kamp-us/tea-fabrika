# About stamps and admissions

An app adds two kinds of thing around the Ledger's calls. They look alike, both are per package and both touch every
append, but they sit on opposite sides of the append and answer different questions.

## A stamp is on the caller's side

A stamp fills one slot of an entry's metadata before the Ledger sees the entry: who asked, which trace it was in, which
build wrote it. It runs where the caller is, in the caller's context, so it can read what the caller knows. A route
that says who asked, by providing a service around its handler, has that name stamped on every entry it writes, with
no argument passed down.

That is why a stamp's layer reads the caller's context merged over its own: the caller wins. And it is why a stamp makes
no span and runs before the append's own span, so a trace stamp records the writer's span and not the Ledger's.

## A slot belongs to its stamp

Metadata is a record of slots, one per package. The Ledger keeps it and never reads it. Each package owns one slot,
fills it, and reads it back with its own schema.

A slot that anyone could fill would be worth nothing: a writer could send `asker: "admin"` and be believed. So whatever
a writer sent under a stamp's slot is replaced, and removed when the stamp has nothing to say. The writer's other slots
pass through as sent. A reader that finds a stamp's slot knows the stamp put it there.

## An admission is inside the append

An admission is a rule that lets an entry in or refuses it: a quota, a check of who may write a stream. It must run
where the log is, inside the append, because what it decides depends on the log and what it writes must be kept with
the entry or not at all. A quota that charged in one call and appended in another could charge for an entry that was
never kept.

So an admission is synchronous, gets the append's handle, and may append its own charges. Its charges and the entry
are one change. If any admission refuses, nothing is kept, charges included.

Admissions run after the id and the checks, steps 1 to 10. A resend, a reused id or a moved head answers before any
rule spends work, so nothing is charged twice, and a writer that must read again hears it first.

## Why not one mechanism

A stamp cannot refuse: it is the caller's, and a caller that wants to refuse simply does not append. An admission
cannot see the caller: by the time it runs, the entry may have crossed a wire into another object, and only what the
entry holds came with it. So an admission reads the stamps' slots, as the entry will be kept with them, and that is how
the two meet: the stamp says who, and the admission decides.

## Further reading

- The steps: [How to stamp every entry](../how-to/stamp-every-entry.md) and
  [How to add an admission](../how-to/add-an-admission.md).
- The rules: [`LedgerMiddleware`](../reference/LedgerMiddleware.md) and
  [`LedgerAdmission`](../reference/LedgerAdmission.md).
