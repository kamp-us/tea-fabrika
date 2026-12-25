# The director's replay of a maintainer's first attempt on candidate 2

**Confirmed: 85 of 162 fail and 77 pass, as the maintainer wrote.** This is the most consequential mismatch of the
four maintainer runs on the two new applications: the rival passed its first run and candidate 2 did not. The one
cause, by the maintainer's notes: a read's answer is not cut down to its `success` schema, so a new stored field
came out of an old question.

How: the files of commit `8e4c5d2` (`first attempt, c2`, on the branch `claude/study-inbox-maint-rival-first`)
under `lab/findings/v1/study/inbox/maintainer-rival-first/c2/` were copied to a folder of the same depth and run.
The copy is not kept, since it is red on purpose. To run it again:

```sh
git fetch origin claude/study-inbox-maint-rival-first
D=lab/findings/v1/study/inbox/replay/c2-first && mkdir -p $D
for f in change.test.ts contract.ts open.ts program.ts; do
  git show 8e4c5d2:lab/findings/v1/study/inbox/maintainer-rival-first/c2/$f > $D/$f
done
(cd lab && npx vitest run findings/v1/study/inbox/replay/)
```

What it cannot tell: whether another maintainer would make the same slip. The other inbox maintainer, who did
candidate 2 first, passed in one try. [`../../reads/`](../../reads/REPORT.md) tests the cause by itself.
