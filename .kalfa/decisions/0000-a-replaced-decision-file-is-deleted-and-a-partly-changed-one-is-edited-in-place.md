# A replaced decision file is deleted, and a partly changed one is edited in place

Three places gave three rules for a decision file that goes out of date. The records settings said to write a new
decision first, reword the old lines with a pointer, and keep a replaced file with a `superseded` mark. The rules page
said to keep a reversed record with that mark. The ADR format said to delete the old file. We decided on one rule: a
decision file is kept true in the pull request that changes what it explains. A file replaced whole is deleted in the
pull request that adds its replacement, and a file partly out of date is edited in place. We chose this because one
rule is easier to hold than three, because a ticket's answer is already kept true by editing it
([3731](3731-while-work-is-planned-a-decision-lives-on-its-ticket.md)), and because Git keeps every earlier text, so a
kept file or a pointer adds upkeep and no history.

## Considered Options

- **Write a new decision first, reword the old lines with a pointer, and keep a replaced file marked `superseded`:**
  we did this, and dropped it. It was the answer on
  [Which of decisions 0009, 0049 and 0061 get a new decision now that later rulings changed them?](https://github.com/kamp-us/tea-fabrika/issues/1887),
  and the records settings held it. Each kept file and each pointer is one more text to keep true.
- **Cut a line or fix a name, and never reword:** dropped. A replay of the edits made to existing decision files on
  2026-12-17 found that about 9 of the 38 edits that were not mechanical would have left a file wrong or broken.

## Consequences

- The two files that carried a `superseded` mark are deleted in this pull request. The decisions that replaced them
  name the old approach. The three `amended by` marks are removed.
- A decision that was deleted is still found: `pnpm kalfa records search` lists each deleted record with the
  `git show` command that prints it.
- A link to a deleted file fails the link check, so the pull request that deletes a decision re-points each link to
  it.
- A file says only what holds now. What it said before is read with `git log`.
