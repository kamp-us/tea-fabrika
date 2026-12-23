# CI timeline, 22 December 21:00 to 23 December 22:20 UTC

Raw times for [4738](https://github.com/kamp-us/tea-fabrika/issues/4738). Not for main: this branch only holds the files.

- `runs-day.csv`: 1,658 runs. `jobs-locked.csv`: 1,450 jobs of runs that touch 17:00 to 22:00 on 23 December. `jobs-known.csv`: 1,093 jobs of runs that touch the three known windows.
- `windows` names each window that a run or job was alive in. One can count in two.

| Window | Name | runs | skipped | jobs |
| --- | --- | ---: | ---: | ---: |
| 20:30 to 22:00 | `locked-burst` | 102 | 28 | 449 |
| 18:30 to 20:30 | `locked-burst-before` | 118 | 36 | 563 |
| 19:00 to 20:00 | `locked-quiet` | 65 | 24 | 273 |
| 17:00 to 19:00 | `locked-quiet-before` | 127 | 33 | 582 |
| 00:00 to 01:00 | `known-quiet` | 17 | 0 | 63 |
| 02:30 to 03:30 | `known-busy-1` | 103 | 1 | 420 |
| 08:00 to 09:00 | `known-busy-2` | 98 | 22 | 393 |

## Columns that are not GitHub's own words

- `replaced_by`: worked out. For a cancelled run, the newer run of the same concurrency group.
- `needs`: read from the workflow files.
- `ready_estimate`: worked out. The end of the last needed job, or the later of the run's creation and the end of the run before it in its group. In the known windows it is within 2 seconds of the real time for 98.6% of 1,084 jobs. It does not know the mutation slots.
- `took_slot`: 1 had a machine, 0 had none, empty unknown.

## What is missing

- `created` for nearly all jobs in `jobs-locked.csv`.
- `took_slot` for the 105 cancelled jobs there. Where `started` is within a second of `ready_estimate`, most likely there was no machine. Eight of these jobs show an end before their start.
- `attempt` for 58 jobs of 3 runs that were run again.
- Whether tests ran or came from the cache.
- Repositories that the login used cannot see. Of the 28 others it can see, one had 7 short runs, left out here.

## Rules that changed on 23 December

- 04:07, `c811caae1`: at most 5 mutation runs at once, drafts skipped. Integration tests entered the merge queue, and `0850a5d66` took them out at 05:14.
- 06:08, `4a7dc2c7b`: a pull request's integration tests got their own job.
- 18:57, `351e89be2`: the plain tests of `kalfa/os` run on two machines.
