# Commits are not signed, and no gate reads a signature

On 2026-11-28 the owner removed commit signing from the lead tooling. No step signs its commit with a step key any more, `pnpm commits` and `allowed_signers` are gone, and the merge gate no longer asks whether each commit is signed. We chose this because signing never caught a mistake the review missed, it slowed every lane, and it tied landing to one laptop's key. The review record (decision 0093), required CI, lint and typecheck do the checking that matters.

No decision in this folder governed signing. It came from the Tier 1 plan (P32), the `sign-a-step-commit` runbook and the code, so this one supersedes no other decision. Decision 0093 stands as written.

## What is gone

- `stepcommit.sh` no longer signs, and drops the check that existed only for signed links: no empty commit right after an empty one.
- `next/apps/fabrika/src/exam/commits.ts` (`pnpm commits check`, `chain`, `sign`, `push`), its tests, and the `allowed_signers` file with its row in `exam-paths.json`.
- The merge gate's signature check (`pr/Signatures*.ts`), `land.ts`'s `sign` step and its `--lead` flag, and `replay.ts`'s signed-commit probe.
- The commits check that `drive.ts` ran after each box step, and the one that `box.sh fetch` ran.
- The runbook `sign-a-step-commit.md` and the skill text that told agents to sign.

## What stays

- `stepcommit.sh` keeps its two lead-commit checks, worded for notes: the ticket must be a real open tracker ticket or GitHub issue, and no other branch's open pull request may hold it. `box.sh new`'s shared-ticket rule reads the notes, so without them a lead commit could get the wrong quest stuck.
- A plain step note on each commit `stepcommit.sh` makes without `--commit-only` (a `fix` round makes none): `{"step", "ticket"}` on `refs/notes/fabrika`. `box.sh` reads it for step order (a build needs a tests commit since the base) and for the shared-ticket check, and `chain.ts` reads it to list a quest's commits by step. Nothing signs it, and no gate checks it against a key.
- `box.sh fetch` still checks each run commit's owner and exam paths, and now writes that plain note (`--note <step>`, formerly `--sign`).
- The review record, the other merge gate checks, required CI, lint and typecheck, and `stepcommit.sh`'s path, owner, exam-path, format, lint and typecheck checks.
- `drive.ts` still sends a build that touched an exam path back to the tests step, from its own exam-path read.

## Consequences

- `box.sh new` accepts a base that origin/main holds, the quest's own branch, or the head of another `fabrikalfa/` branch. It no longer asks that head to carry a signed build or lead link, so the start check `base_not_signed` is now `base_not_known`.
- Nothing proves who made a commit. A commit made by hand passes the gate like one `stepcommit.sh` made. The review, not a key, is what we trust.
- A person who wants their own commits signed can still sign them. Nothing reads it.
- `botpush.mjs` still pushes `refs/notes/fabrika` with the branch when the tree has notes. Nothing remote reads them now. Stopping that push is a follow-up.
