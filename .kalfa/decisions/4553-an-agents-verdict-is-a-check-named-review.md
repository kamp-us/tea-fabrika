# An agent's verdict is a check named `review`, never a review from a person's account

An agent that reads a commit has to leave its answer where people look, on the code host. We decided that the answer is a check named `review` on the commit the agent read, written by the bot. "Changes requested" is the same check, failed, with the notes in its summary. It is never a review sent from a person's account: on GitHub that would count as the person's own yes, also as a code owner, so a change to CI's files could land on an agent's word alone. A check sits on one commit, so a new commit starts with no verdict. The ruling is [ruling 1 of the answer on change requests](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149).

A check needs one owner for its name. The merge queue copies each CI job's result into the check of the job's name, and one name has one check on a commit. So the project's file may not name a CI job `review`, in any letter case. This was built with [the first pull request of the review ticket](https://github.com/kamp-us/tea-fabrika/issues/3842).

## Considered Options

- A review through the account of the person the agent works for: rejected, for the reason above.
- A review by the bot: not possible. The bot opens the pull request, and GitHub lets nobody approve their own.
- A second app that only reviews: rejected. It costs an owner's setup and a second key, and adds nothing the check does not.

## Consequences

- GitHub's reviewer box shows no yes from an agent.
- The check is not a required one. Nothing writes it on the merge queue's test commit, so [a required one would stall the queue](./2350-a-review-verdict-is-a-record-on-the-reviewed-head-and-ci-required-reads-it-on-the-queue.md).
- Whoever holds the bot's key can write a passing check, so this stops a mistake, not a forgery.
- Anybody who may read the repository can read the notes. The package writes them so that no name in them notifies a person.
