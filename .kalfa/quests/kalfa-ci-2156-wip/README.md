# Work in progress for ticket 2156, slice 2 (saved at a lead handoff, 2026-11-29)

Delete this folder in the slice 2 build commit.

- `plants.txt`: the tests commit's body. It holds one `Plant:` line per slice 2 law and the reach table for (j) to (x). 44 of 45 plants went red on the first run; the forty-fifth went red after C10 got a failing round.
- `BuildHost.ts.txt`, `MemoryBuildHost.ts.txt`, `CI.ts.txt`: the throwaway reference product the plants ran against. The build copies them to `kalfa/ci/src/*.ts` and runs `pnpm format`. They are `.txt` so that no tool reads them as code.
