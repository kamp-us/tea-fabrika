# The director's replay of the second maintainer's first attempt on the rival

**Confirmed: 16 of 33 pass and 17 fail, each with `Missing key at ["lines"]` at open.** This is the most
consequential mismatch of the second run (candidate 2 passed its first run, 33 of 33).

How: the files of commit `f27cdd5` (`first attempt, rival`, on the branch `claude/study-res-maint2`) under
`lab/findings/v1/study/reservations/maintainer2/rival/` were copied to a folder of the same depth and run with
`npx vitest run` from `lab/`. The copy is not kept, since it is red on purpose. To run it again:

```sh
git fetch origin claude/study-res-maint2
D=lab/findings/v1/study/reservations/replay/rival-first && mkdir -p $D
for f in change.test.ts open.ts reservations.ts; do
  git show f27cdd5:lab/findings/v1/study/reservations/maintainer2/rival/$f > $D/$f
done
(cd lab && npx vitest run findings/v1/study/reservations/replay/)
```

What it cannot tell: that another maintainer would make the same first mistake. The first maintainer, who did the
rival first, used an optional key and passed in one try.
