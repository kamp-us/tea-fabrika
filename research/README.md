# Replay of the CI schedule

An offline replay of GitHub Actions for this repository, made for [4738](https://github.com/kamp-us/tea-fabrika/issues/4738). The answer it gave, with its limits, is [this comment](https://github.com/kamp-us/tea-fabrika/issues/4738#issuecomment-8012302655). It starts no job and changes no workflow. It is kept on a branch and does not go to main.

It needs Python 3.13 and nothing else. Fetching a new day also needs `gh`, `jq` and a full `git fetch origin main`.

## Run it

```sh
python3 test_sim.py                # 11 small cases with known answers
python3 test_adapt.py              # a made-up day, written out, read back and replayed: each pair must agree
python3 test_window.py             # the evening replay, and the order inside one machine
python3 policies.py burst pol 12   # one window, every option, the mean of 12 random draws
python3 policies.py burst pol 12 now noready              # only these options
python3 policies.py burst sens 6 now noready mut3         # slower jobs, fewer machines, random order
```

The windows are `burst` (05:00 to 06:30 UTC), `night` (02:30 to 04:30), `busy` (07:00 to 09:30) and `day` (05:00 to 13:50). They are written in `WIN` in `policies.py`. `night` replays that night with today's rule of 5 mutation places, so compare its options with `now`, not with `REAL`. The posted numbers use 12 draws, 3 for `day` and 6 for `sens`.

## The second round: hours the model had not seen

The rule and the windows were [locked first](https://github.com/kamp-us/tea-fabrika/issues/4738#issuecomment-8012419019). Both windows are on 23 December, after the plain tests of `kalfa/os` were split.

```sh
export DATA=2026-12-23-evening
python3 score.py 20:30 22:00 40          # the burst: real, replay, error, then each option against today's rules
python3 score.py 19:00 20:00 40          # the quiet window
python3 inner.py                         # main's full run from the inside: two tasks at once on one machine
```

`score.py` gives the mean of 40 paired draws and the middle 95% of them. `*` marks a mean that is better by more than the replay's own error, `!` one that is worse by more than chance. A `*` beside a range that holds zero is not a saving. The waits of a free machine stay those of the morning file.

`inner` needs `data/2026-12-23-evening-tasks.json`: package, task, start and length in seconds of each test task in four of main's full runs, read from their logs with [this reader](https://github.com/kamp-us/tea-fabrika/issues/4738#issuecomment-8011422526). An empty start means a replayed task. It gives the longest task the first place, by the times of the full run before it.

## The options

| Name                 | Meaning                                                    |
| -------------------- | ---------------------------------------------------------- |
| `REAL`               | what happened, measured the same way                       |
| `now`                | the replay with today's rules                              |
| `obsolete`           | a pull request's check stops when it closes                |
| `noready`            | marking a draft ready does not check the same commit again |
| `mut3`, `mut2`       | mutation jobs share 3 or 2 places                          |
| `bg8`                | at most 8 pull request test jobs at once                   |
| `par2`               | at most 2 test jobs at once in one pull request run        |
| `longrun`, `longall` | longest job first, inside a run or everywhere              |
| `queuefirst`         | the merge queue always goes first. GitHub cannot do this   |
| `inner`              | main's full run: longest task first inside each machine    |
| `now nolimit`        | today's rules with 1000 machines                           |

## The columns

Minutes, as p50/p95 where there are two. `pr` is pull request checks, `q` the queue's builds, `main` the check after a push to main, `full` main's full run (`scheduled.yaml`), `mut` mutation.

| Column              | Meaning                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `wait`              | from a job being ready to its start. For `mut` it includes the wait for a place                    |
| `verd`              | from a run's start to its required result (`ci-required` and `gitleaks`), or to its end for `full` |
| `red`               | from a run's start to its first red job, stopped runs left out                                     |
| `mean`              | the mean of `verd`                                                                                 |
| `commit`            | from the first check of a commit to its first finished result, p50 and p95                         |
| `m/h`               | commits an hour that the queue finished and that are on main                                       |
| `pk`, `busy`, `19+` | most machines at once, the mean, and the share of time (%) with 19 or more busy                    |
| `min`, `waste`      | machine minutes in all, and in runs that were stopped                                              |
| `mutdone`           | mutation runs that finished                                                                        |
| `age`               | age of the newest commit on main with a finished full run                                          |
| `green`             | the same for a green full run. A dash means none in reach                                          |
| `unc`               | age of the oldest merge that no finished full run covers                                           |

## The data

`data/2026-12-23-evening.json` holds 517 runs and 1635 jobs, with jobs from 17:00 to 23:08. A job still running then ends at that time, with the result `open`.

`data/2026-12-23.json` holds 1523 runs and 4536 jobs from Actions history. Run ids, commits, branch names and pull request numbers are replaced. A pull request's new number equals the old one modulo 30, since the mutation places go by it. Times are UTC seconds. It names no person.

- **runs:** `id`, `wf` (workflow), `event`, `sha` (a stand-in), `on_main`, `branch` (`main`, `queue` or `branch`), `pr` (a stand-in), `att` (try), `created`, `ended`, `result`.
- **jobs:** `run`, `name`, `created` (ready), `started` (empty when it never got a machine), `ended`, `result`.
- **closed:** when each pull request closed.

Whole hours are 02:00 to 14:00. Before 02:00 only the runs that ended after 01:30 have their jobs. After 14:00 there are runs without jobs, so do not replay those hours.

## Another day

```sh
./fetch.sh 2026-12-28T04 2026-12-28T14     # about one request for each run: look at your limit first
python3 clean.py raw data/2026-12-28.json raw/main.txt
DAY=2026-12-28 python3 policies.py burst pol 12
```

Start two hours or more before the first window, and end an hour and a half after the last. The settings of the model are frozen: first come, first served with 15 seconds of noise (`order` in `window.py`) and 17 seconds to stop a job (`grace`). Compare `REAL` with `now` before you trust an option.

- **The rules are written by hand** in `adapt.py`: which job waits for which, the groups and the mutation places. Change them when the workflows change.
- The random draws follow the order of the file, so a file made again can give slightly different numbers.
- Never commit `raw/`: it holds branch names.

## The files

| File                   | What it does                                    |
| ---------------------- | ----------------------------------------------- |
| `sim.py`               | the simulator: machines, waiting, groups, stops |
| `adapt.py`             | real runs and jobs to the simulator's input     |
| `window.py`            | one window, real and replayed                   |
| `compare.py`           | the options, and which run follows from which   |
| `measure.py`           | the numbers, the same way for both              |
| `policies.py`          | the table                                       |
| `score.py`             | the options by the locked rule                  |
| `inner.py`             | the order of tasks inside one machine           |
| `clean.py`, `fetch.sh` | a new day                                       |
