---
"@kalfa/program": minor
---

First release: a program with named states, run as a stream of messages on a journal, with Effect. Programs, states
and tools; each step's delivery id and metadata; the Journal, Process and Supervisor services with their memory layers;
processes with names, messages sent by name, links, monitors, timers and supervision; takeover, where the newest open
of a process's journal owns it and an older copy ends `taken_over`; the journal, processes and Supervisor records on
the Ledger, with each process's inbox read from the Ledger and checked on every append (`/ledger`); the Supervisor's
records in memory (`/memory`); a page's view of a process with the inbox admission (`/view`); and a runner that hosts
processes in Cloudflare Durable Objects that sleep between wakes, woken by a start, the Ledger's Waker and one alarm,
keeping nothing in memory, where a step's `send`, `whereis` and timers run, and each step's output or refusal is
appended to the process's output stream; supervised programs and the other Process calls do not run there yet
(`/cloudflare`).

The engine, `@demlik/tea`, is bundled inside the package, with its license, until tea ships
https://github.com/kamp-us/demlik/issues/1059 and https://github.com/kamp-us/demlik/issues/1060.
