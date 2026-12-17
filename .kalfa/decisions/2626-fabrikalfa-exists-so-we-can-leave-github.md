# fabrikalfa exists so we can leave GitHub

fabrikalfa reaches GitHub only through kalfa's interfaces (Code hosting, CI, Conversation and the rest), so that
GitHub can be swapped out and, in the end, left. Until a fabrikalfa job ships, GitHub's own features do that job
(decisions 0095 and 2602), and the job's pull request takes the work off them. We chose this because this repo's
work state is our data and GitHub only shows a view of it: the aim is for GitHub to hold only code, and then nothing
we cannot move.

## Considered Options

- Stay on GitHub for good and use its features as the final tools (the merge queue for landing, the `FREEZE`
  variable for freeze): rejected. It is cheaper today, but every job would then lean on GitHub's own words and
  limits, and leaving later would mean rebuilding each one.

## Consequences

- The jobs go in this order: act as the bot, watch main, freeze, carry messages, keep settings, take chat asks,
  land (decision 2638 moved land last). Before the first, the app must be deployable from a cloud session.
- Land is built, not left to the merge queue: Delivery lands with git (decision 1799), so the merge queue and
  auto-merge of decision 0095 are what covers landing until then.
- Show state is no job of its own: each job's pull request adds that job's view to the board.
- Guarding what goes public stays with secret scanning and two lint rules (decision 2486), with no job.
- "GitHub holds all state" holds for now only. Each job moves its part behind a kalfa interface.
