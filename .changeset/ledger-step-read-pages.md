---
"@kalfa/ledger": minor
---

A step's read answers one page: `tx.read(stream, after, options?)` gives `{ entries, next }` in place of every entry
after `after`, so a step that reads a long stream holds one page at a time. `entries` holds at most one page, of the
types asked for, and `next` is the revision to read after next, or none at the stream's end. A page may hold no entries
and still have a `next`. `options.limit` asks for fewer rows than a page; it is never more than one. An admission's
handle reads the same way.

Before:

```ts
const entries = tx.read("orders", Revision.make(0));
```

After:

```ts
let after = Option.some(Revision.make(0));
while (Option.isSome(after)) {
  const page = tx.read("orders", after.value);
  for (const entry of page.entries) {
    // ...
  }
  after = page.next;
}
```
