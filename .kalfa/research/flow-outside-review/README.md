# What is in this folder

- `BRIEF.md`: what we ask of you.
- `design/01-flow-language.md`: the written record of the flow language (steps, edges, caps, holes, endings).
- `design/02-fabsh-words.md`: the written record of the shell (what a typed line is, the seven words).
- `design/03-decided-since.md`: what was decided after those two. It wins where they disagree. Read it first.
- `prototype/`: a throwaway prototype that runs the flow rules in memory. `README.md`, the two `.fab` scripts,
  `trace.txt` (every run), and the code.
- `repo/`: a copy of the public repository's tracked files, for checking a claim against the real code and the older
  decisions. Useful places: `repo/.kalfa/decisions/` (numbered decisions), `repo/.kalfa/research/fabsh-prior-systems.md`
  (the earlier systems this design descends from), `repo/kalfa/program/` (processes, programs, supervision),
  `repo/kalfa/ledger/` (the log), `repo/kalfa/permissions/`, `repo/kalfa/identity/`, and each package's `GLOSSARY.md`.
  `repo/frozen/` is an older version nothing builds on.

Write only in this folder: your answer in `review.md`, and working notes in `notes/` if you want them.
