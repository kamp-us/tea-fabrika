# Commits are not signed, and no gate reads a signature

On 2026-11-28 the owner removed commit signing from the lead tooling. No step signs its commit with a step key any more, `pnpm commits` and `allowed_signers` are gone, and the merge gate no longer asks whether each commit is signed. We chose this because signing never caught a mistake the review missed, it slowed every lane, and it tied landing to one laptop's key. The review, required CI, lint and typecheck do the checking that matters (the review record went with `land.ts`, decision 0095).

No decision in this folder governed signing. It came from the Tier 1 plan (P32), the `sign-a-step-commit` runbook and the code, so this one supersedes no other decision. Decision 0093 stood as written; decision 0095 later removed its recording half.

## What is gone

- `stepcommit.sh` no longer signs, and drops the check that existed only for signed links: no empty commit right after an empty one.
- `next/apps/fabrika/src/exam/commits.ts` (`pnpm commits check`, `chain`, `sign`, `push`), its tests, and the `allowed_signers` file with its row in `exam-paths.json`.
- The merge gate's signature check (`pr/Signatures*.ts`), `land.ts`'s `sign` step and its `--lead` flag, and `replay.ts`'s signed-commit probe.
- The commits check that `drive.ts` ran after each box step, and the one that `box.sh fetch` ran.
- The runbook `sign-a-step-commit.md` and the skill text that told agents to sign.

## What stays

- *Changed by decision 0095: these three are gone with the box tooling (`box.sh`, `drive.ts`, `chain.ts`). `stepcommit.sh` no longer checks a lead commit's ticket or writes a step note, and nothing reads `refs/notes/fabrika`.* It said: `stepcommit.sh` keeps its two lead-commit checks, worded for notes (the ticket must be a real open tracker ticket or GitHub issue, and no other branch's open pull request may hold it); a plain step note `{"step", "ticket"}` on `refs/notes/fabrika` on each commit `stepcommit.sh` makes without `--commit-only`, read by `box.sh` and `chain.ts`; and `box.sh fetch` writes that note (`--note <step>`).
- Required CI, lint and typecheck, and `stepcommit.sh`'s path, exam-path, format and lint checks. *Changed by decision 0095: the review record and the merge gate went with `land.ts`, and the owner and typecheck checks left `stepcommit.sh`.*
- *Changed by decision 0095: `drive.ts` is gone.* `stepcommit.sh` refuses a build commit that holds an exam path.

## Consequences

- (`box.sh` is gone, decision 0095.) `box.sh new` accepted a base that origin/main holds, the quest's own branch, or the head of another `fabrikalfa/` branch. It no longer asks that head to carry a signed build or lead link, so the start check `base_not_signed` is now `base_not_known`.
- Nothing proves who made a commit. A commit made by hand passes the gate like one `stepcommit.sh` made. The review, not a key, is what we trust.
- A person who wants their own commits signed can still sign them. Nothing reads it.
- `botpush.mjs` still pushes `refs/notes/fabrika` with the branch when the tree has notes. Nothing remote reads them now. Stopping that push is a follow-up.
