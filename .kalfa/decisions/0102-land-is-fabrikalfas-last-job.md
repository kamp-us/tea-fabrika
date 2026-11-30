# Land is fabrikalfa's last job

Decision 0101 put land second, because Delivery is the hub that watch main and freeze read. We moved land last:
watch main and freeze need only Delivery's interface (read landings, take a hold), not its landing, so that interface
ships with watch main with a small GitHub stand-in behind it, and land's pull request replaces the stand-in. We chose
this because GitHub's merge queue already lands well, and land, the one job that writes to main, should come after
the jobs that catch a bad landing.

## Considered Options

- Land second (decision 0101's order): rejected. It cuts the deepest tie to GitHub first, but builds the riskiest job
  before anything watches main.
- Land right after freeze: kept as the fallback if the stand-in turns out not to be small.

## Consequences

- The jobs go in this order: act as the bot, watch main, freeze, carry messages, keep settings, take chat asks, land.
- The stand-in reads landings from GitHub's merge-queue and push-to-main events, and takes the `FREEZE` variable as
  the hold. Land's pull request deletes it and takes landing off the merge queue.
- Watch main's plan first checks how a split batch shows in merge-queue events. If one batch does not map cleanly to
  landings, land moves to right after freeze.
- The merge queue stays our tie to GitHub the longest.
