# Chief 2's tools, saved at the wind down of 24 December

Not to be merged. The handoff that says how to go on is on https://github.com/kamp-us/tea-fabrika/issues/4078.

- `count.py`, `ghc.py`, `splits.json`: the hourly count for 4208 and 3859. Make a folder `cache` beside them, then
  `python3 count.py <new snapshot> <now> <an hour ago> <6 hours ago> <24 hours ago>`, times like `2026-12-24T20:23:39Z`.
  `t45.json` is the last snapshot, of 20:23:39Z. The rules are on https://github.com/kamp-us/tea-fabrika/issues/4397.
- `ask.sh <issue> <body file>`: posts only when no chief wrote since the time in `ask.seen`.
- `chiefs.sh`: looks for notes of the other chiefs every 10 minutes and ends when there is one.
- `watch.sh`: ends when main moves or a queue entry is dropped.
- `replay/`: three unpushed scripts beside the offline CI replay of `claude/t4738-ci-replay`.

The three shell scripts name folders of the old machine at their top. Change those first.
