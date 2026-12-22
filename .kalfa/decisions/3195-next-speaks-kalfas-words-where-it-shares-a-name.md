# Programs and clients speak Kalfa's words where they share a context

A program or client that shares a subject with a Kalfa context uses that context's glossary. Its own glossary
covers the words unique to its context. The [glossary map](../glossary/GLOSSARY-MAP.md) shows where contexts
meet. We chose one word list per subject in
[the naming decision](https://github.com/kamp-us/tea-fabrika/issues/3164).

## Considered Options

- Give a client its own words and keep a translation on the glossary map: rejected. A second vocabulary and
  its translation add two records to maintain for one subject.

## Consequences

- A restart keeps the same process with a new pid (1811). The process name is the registered name.
- The Ledger's revision and position each have their own meaning.
- Transport names the gateway. Identity names the human, sender and membership. Session means a harness session.
