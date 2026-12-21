---
"@kalfa/github": minor
---

`GitHub.watch` reads one GET again and again as a Stream: its first answer at once, then each answer that differs from
the one before, every `every` or the service's `poll` (`github.poll-interval`). On the live Layer each repeat goes with
the last tag, so an unchanged answer costs a `304`. A failed read ends the stream with the error `call` gives. New
types: `Watchable` and `WatchOptions`.
