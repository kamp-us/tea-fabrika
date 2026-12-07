# Fabrika's first run comes before fabrikalfa's remaining jobs

Fabrika's first run (one real ticket taken to a merged pull request by programs on kalfa's six core pieces, decision
0116) is built before fabrikalfa's six remaining jobs. Until then fabrikalfa is frozen as it runs today: no new work and
no rewrite. We chose this because fabrikalfa never uses `@kalfa/program`, so none of its jobs tests programs, tasks or
nodes, and none takes a ticket through plan, build and review. More jobs on that shape would add work to a design we
mean to replace. The run, built on programs from its first step, shows the shape fabrikalfa's jobs are rebuilt in.

## Considered Options

- Finish job 1's last ticket first (the bot pushes a commit, 2670): rejected. The commit already lives in
  `@kalfa/codehost`; the ticket adds only fabrikalfa's own wiring, which the run does not use. 2670 closes as not
  planned.
- Rewrite fabrikalfa on programs first: rejected. It delays the run, and the run is what shows what a program-based job
  looks like.
- Keep 0101's order and build the run after all seven jobs: rejected. Those jobs never test the parts the run needs.

## Consequences

- fabrikalfa keeps running and is fixed only when it breaks.
- 0101's aim holds: leave GitHub one interface at a time. 0102's order of the jobs holds; the jobs start after the
  first run and are rebuilt as programs on the same kalfa packages.
- The packages fabrikalfa uses (`@kalfa/github`, `@kalfa/codehost`, `@kalfa/ledger`, `@kalfa/permissions`,
  `@kalfa/secrets`) are kept and used by the run; only fabrikalfa's app layer waits.
