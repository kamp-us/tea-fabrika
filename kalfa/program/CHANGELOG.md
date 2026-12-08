# @kalfa/program

## 0.2.0

### Minor Changes

- 7f46f4b: Each step's output entry is kept under one id, `end:<delivery id>`, a `shown` and a `refused` alike (they were `shown:<delivery id>` and `refused:<delivery id>`). So a `refused` whose answer was lost is no longer followed by a `shown` for the same step. A page reads the entry's body, not its id, so a page that does needs no change.

## 0.1.2

### Patch Changes

- 03496d1: Program's admissions read a process's facts a page at a time, as the Ledger's step read now answers. No API changes.
- Updated dependencies [03496d1]
  - @kalfa/ledger@0.2.0
  - @kalfa/transport@0.1.2

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/transport@0.1.1
  - @kalfa/ledger@0.1.1

## 0.1.0

### Minor Changes

- fc52e92: First release: a program with named states, run as a stream of messages on a journal, with Effect. Programs, states
  and tools; each step's delivery id and metadata; the Journal, Process and Supervisor services with their memory layers;
  processes with names, messages sent by name, links, monitors, timers and supervision; takeover, where the newest open
  of a process's journal owns it and an older copy ends `taken_over`; the journal, processes and Supervisor records on
  the Ledger, with each process's inbox read from the Ledger and checked on every append (`/ledger`); the Supervisor's
  records in memory (`/memory`); a page's view of a process with the inbox admission (`/view`); and a runner that hosts
  processes in Cloudflare Durable Objects that sleep between wakes, woken by a start, the Ledger's Waker and one alarm,
  keeping nothing in memory, where a step's `send`, `whereis` and timers run, and each step's output or refusal is
  appended to the process's output stream; supervised programs and the other Process calls do not run there yet
  (`/cloudflare`).
  
  A process log written by a build of this package from before this release, stopped in the middle of a step that used
  tools, keeps each of that step's saved answers once more when it runs again, under the engine's new answer id; no tool
  runs again.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [0a21a82]
- Updated dependencies [6b9d119]
- Updated dependencies [ee63b05]
- Updated dependencies [0a7b354]
- Updated dependencies [3c253bd]
- Updated dependencies [f900094]
- Updated dependencies [11a404b]
  - @kalfa/ledger@0.1.0
  - @kalfa/transport@0.1.0
