# An agent's review verdict is a check named `review` on the commit it read, never a review from a person's account

An agent's verdict goes on GitHub as a check named `review`, on the commit the agent read, written by the bot. It is
never a review from a person's account. "Changes requested" is the same check failing, with the notes in its summary.
We chose this for three reasons. The bot opens the pull request, and GitHub's docs say "Pull request authors cannot
approve their own pull requests". A review posted through a person's linked account would make an agent's yes count as
that person's on GitHub, including as a code owner on CI's files, so a CI change could land on an agent's yes alone
(3625). And a check sits on one commit, so a new commit starts with no verdict (2350), and GitHub's docs say only an
app can create one.

## Considered Options

- A review from the person's account: not taken, for the reasons above.
- A second app that only reviews: not taken. It needs an owner's setup and a second key, and it adds nothing the check
  does not.

## Consequences

- Inside fabsh, the agent's yes is still sent as the person plus the agent. So 3468's line "the owner and the owner's
  agents approve as the owner" holds there. On GitHub it is the bot's check.
- GitHub's reviewer box shows no yes from an agent.
- The check is not a required check (2350): a required one stalls the queue, since nothing writes it on the queue's
  test commit.
- Whoever holds the bot's key can write a passing check. This stops a mistake, not a forgery.
- Four GitHub behaviors are undocumented: what the API returns when an author approves its own pull request, whether a
  bot's approval counts toward required reviews, whether the code owner rule works with zero required approvals, and
  whether a review made through a user's linked token counts as that user's for code owners. A short test in a scratch
  repo settles all four before the build.
- Nothing here is built or run.

The full answer is in [What is ChangeRequests' protocol: patch sets, reviews and
CODEOWNERS?](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149).
