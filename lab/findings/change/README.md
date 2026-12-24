# Can an agent change a program in a model it has never seen?

- [`REPORT.md`](./REPORT.md): the results and what they say. Start here.
- [`DESIGN.md`](./DESIGN.md): the design, written before any trial, and every change made to it since.
- `tasks/`: the words the subjects got. A subject's `TASK.md` is `head.md`, one task, and `tail.md` (or
  `tail-closed.md`).
- `kit/`: the files added to each model's folder. `kit/common/` is the same for all.
- `hidden/`: `seed.ts` writes the old data, `accept.ts` holds the hidden tests, `grade.ts` runs them.
- `reference/`: my own solutions to the task that failed most.
- `results/`: `plan.json` (every trial, in order), `raw/` (what each subject did and answered), `graded/` (each hidden
  test, for the first attempt and the end state), `outcomes.json` (one line for each trial).

## The prompt

Each subject was a fresh general agent on the smallest current model. All of what it was told, besides `TASK.md`:

> Your task is written in WS/TASK.md. Read that file and do what it says. Work only inside WS. Do not start other
> agents, do not send messages to any session, and do not commit anything. When you are done, write the short answer that
> the task asks for to WS/ANSWER.md, and make your final report the single word: done

Round 1 did not have the parts about messages and `ANSWER.md`.

## Run it again

```sh
(cd lab && npm install)                       # Effect, TypeScript and Node types for the prototypes
export BENCH=/tmp/changelab                   # a working area outside the repository
mkdir -p $BENCH && cp -r lab/node_modules $BENCH/node_modules
cd lab/findings/change
for m in tx cluster workflow eventlog sql service atom ideal; do
  ./make.sh $m base $BENCH/base/$m            # the unchanged program
  mkdir -p $BENCH/seed/$m && node --no-warnings hidden/seed.ts $BENCH/base/$m $BENCH/seed/$m
done
node --no-warnings hidden/grade.ts tx states $BENCH/base/tx   # control: only the task's own checks may fail
node plan.mjs && ./prepare.sh                 # one folder for each trial in $BENCH/ws
# run one agent for each trial, with the prompt above
./round.sh <folder with the agents' .jsonl transcripts>       # collect, grade, count. Ends in $BENCH/table.txt
```

The four models of round 4 are not in this branch. For each, put the folder from its branch in `$BENCH/src-<model>`:
`reading` (`lab/findings/reading/`, `claude/lab-x-reading` at 759e4c8), `atlas` (`lab/findings/atlas/synthesis/`,
`claude/lab-x-atlas` at 3c15d9e), `record` (`lab/candidates/record/`, `claude/lab-k-record` at 07537a0) and `component`
(`lab/candidates/component/`, `claude/lab-k-component` at 55a6060). Then add them to the loop above.

The task `slip` starts from another Notes, one that shows no count. For each model that has undo, also run
`./make.sh <model> slip-base $BENCH/base/<model>-slip`. `grade.ts` makes its old data by itself.

`today` also needs `$BENCH/src-today`: the sources from branch `claude/lab-x-today`, with a `node_modules` that links
to a `pnpm install` of this repository. `collect.mjs` finds a trial by the path `changelab/ws/sNNN` in its prompt, so
keep the folder name `changelab` or change that line.

## Add a model

1. Put it in `lab/contenders/<name>/`, with a README, a kernel, and Notes and Brief in `programs/`.
2. Write `kit/<name>/world.ts` (start both programs over real files, see `kit/common/world-api.ts`) and
   `kit/<name>/wiring.ts` (the connection from Notes to Brief, in the model's own idiom).
3. Add the name to `plan.mjs`, and to the name check in `hidden/accept.ts` if it stores names in a new way.
4. Run the control above. The unchanged program must pass every "today" check.
