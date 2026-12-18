# A replaced decision file is deleted, and a partly changed one is edited in place

Three places gave three rules for a decision file that goes out of date: reword it with a pointer and keep a replaced
file marked `superseded` (the records settings), keep a reversed record with that mark (the rules page), or delete the
old file (the ADR format). We decided on one rule: a decision file is kept true in the pull request that changes what
it explains, so a file replaced whole is deleted in the pull request that adds its replacement, and a file partly out
of date is edited in place. We chose this because one rule is easier to hold than three, because a ticket's answer is
already kept true by editing it ([3731](3731-while-work-is-planned-a-decision-lives-on-its-ticket.md)), and because
Git keeps every earlier text, so a kept file or a pointer adds upkeep and no history.

## Considered Options

- **Write a new decision first, reword the old lines with a pointer, and keep a replaced file marked `superseded`:**
  we did this, and dropped it. It was the answer on
  [Which of decisions 0009, 0049 and 0061 get a new decision now that later rulings changed them?](https://github.com/kamp-us/tea-fabrika/issues/1887),
  and the records settings held it. Each kept file and each pointer is one more text to keep true.
- **Cut a line or fix a name, and never reword:** dropped. A replay of the edits made to existing decision files on
  2026-12-17 found that about 9 of the 38 edits that were not mechanical would have left a file wrong or broken.

## Consequences

- The two files that carried a `superseded` mark are deleted in this pull request. The decisions that replaced them
  say what they replace.
- Four files still carry a status line, and others hold a pointer from the earlier rule. They are not swept here.
- A deleted decision is found by the words in its file name: `pnpm kalfa records search` lists it with the `git show`
  command that prints it. Its text is not searched.
- A relative link to a deleted file fails the link check, so the pull request that deletes a decision re-points each
  link in the repo. A link from a ticket comment is not checked.
- A file carries no note of what it said before. That is read with `git log --follow`.
- A choice replaced by one that fails the tests for a decision gets no new file, and its old file is still deleted.
- A ruling made while work is planned changes no decision file for something built or in force. The file stands as
  written until the pull request that changes what it explains, which edits or deletes it. For a ruling that changes
  only a rule, that is the pull request that changes the rule's home
  ([3731](3731-while-work-is-planned-a-decision-lives-on-its-ticket.md)). Until then the ticket names the file and the
  line the ruling ends. A file that holds only a plan is not covered: it belongs on its ticket.
