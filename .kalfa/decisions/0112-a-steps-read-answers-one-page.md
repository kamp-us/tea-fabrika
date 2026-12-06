# A step's read answers one page

A transaction's step read the whole rest of a stream in one call, so one step over a long stream of big entries could
fill the 128 MB Ledger object, while the plain read already took one page at a time (ticket 2832). So `Transaction.read`
answers `Page { entries, next: Option<Revision> }`: at most one page of the same size as a plain read's, and the
revision to read after next, none at the stream's end. `{ limit }` asks for fewer rows, never more than a page, and it
counts rows taken before the type filter. A step that needs the whole stream reads again after each `next`, and each
read sees the step's own appends (ticket 2900).

## Considered Options

- **Keep the array and document that a step reads short streams:** nothing stops a step from filling the object.
- **A bare array with a limit:** a partial read looks like a whole one, so a step that forgets to read on misses data
  in place of crashing.
- **A lazy iterator over the stream:** it stretches the one transaction over the step's pulls, and transactions stay
  short and plain.

## Consequences

- Every caller walks `next`: Program's two admissions and Identity's membership admission do. The Ledger exports no
  walk helper; a third caller that needs one is its own ticket.
- A page can hold no entries and still have a `next`, when none of its rows has a type asked for.
- Memory is bounded, time is not: a step that walks a whole long stream still holds the object's one transaction for
  every page.
- A step that must see a whole long stream at once needs another design, not paging.
