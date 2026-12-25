# Do agents write and change programs well in the construction form?

[`REPORT.md`](./REPORT.md) has the answer. [`DESIGN.md`](./DESIGN.md) has the arms, the tasks and what I expected, written before
the trials, and every change since. This is the second part of [`../change/`](../change/).

## What is here

| Path                                           | What it is                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `tasks/`                                       | what the subjects were told                                                                          |
| `readme/README.md`, `readme.py`                | the one README text of `construct`, `beside` and `owner`, with the parts where the form differs      |
| `v2.py`                                        | the second refusal text and README, for the arm `construct-v2`                                       |
| `owner/`                                       | the small prototype of a state through its owner, `State.make(Notes, "notes", ...)`                  |
| `kit/`                                         | the files around the programs: the world, the store, the wiring                                      |
| `hidden/`                                      | the tests that decide. No subject saw them                                                           |
| `reference/`                                   | my own right answers, which the hidden tests pass                                                    |
| `extras.py`, `slip.py`                         | build the starting programs that a task needs, the colleague's faults among them                     |
| `results/plan.json`                            | every trial: id, round, arm, task                                                                    |
| `results/raw/<id>.json`                        | the transcript, the subject's answer, its tokens and its cost                                        |
| `results/graded/<id>.first.json`, `.last.json` | the grade of the first attempt and of the end. `.asis.json`: over the kernel with its defect left in |
| `results/outcomes.json`, `refusals.json`       | one line for each trial, and what each subject did with a refused start                              |

## Run it again

```sh
pnpm install && (cd lab && npm install) && node lab/findings/construction/setup.mjs
cd lab/findings/change2
export BENCH=<an empty folder outside the repo>
./setup.sh                        # the arms' sources, the unchanged programs, the data people "already have"
node plan.mjs 7 construct:tagx2   # adds a round to results/plan.json
./prepare.sh                      # one folder for each trial, in $BENCH/ws
# then one fresh agent for each folder: "Your task is written in <folder>/TASK.md. Read that file and do what it says."
./round.sh <folder with the agents' transcripts>    # collects, grades, counts
node refusals.mjs                 # what was done with a refused start
node effort.mjs construct beside  # tokens and dollars on the tasks that both arms have
node stray.mjs <transcripts>      # calls that subjects made to tools outside their task
```

`setup.sh` deletes and builds the bases again, so do not run it while trials are graded. Give each subject its own folder for
temporary files: some put backups next to their folder, at paths that others used too.
