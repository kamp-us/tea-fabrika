# The merge queue runs only the plain tests

The integration tests start real processes, builds and servers, and take minutes where the plain tests replay from a cache. We decided that the merge queue does not run them. They run in main's full run after each merge, and a pull request that reaches `@kalfa/os` also runs that package's. A slow or crowded machine must not hold up a merge or drop a good change. The owner decided this on 23 December 2026, and only the owner changes it.

## Considered Options

- **The queue runs the integration tests a change reaches.** We did this for a little over an hour on 23 December ([4365](https://github.com/kamp-us/tea-fabrika/pull/4365)) and dropped it ([4523](https://github.com/kamp-us/tea-fabrika/pull/4523)). It was tried because the queue alone tests each change on top of the ones before it, so it sees a break that only two changes together make ([4350](https://github.com/kamp-us/tea-fabrika/issues/4350)). [The first build that ran them](https://github.com/kamp-us/tea-fabrika/actions/runs/51244046148) took 21.5 minutes. [A later one](https://github.com/kamp-us/tea-fabrika/actions/runs/51247468238) dropped a good change, 4510, on time limits alone.
- **Make them faster and keep them in the queue.** They are being made faster, since main's full run needs it too: it [failed on the same limits](https://github.com/kamp-us/tea-fabrika/actions/runs/51239579544) at 537d9e6e8. Faster tests alone do not put them back.

## Consequences

- A break that only two changes together make shows on main after the merge, and is fixed there first.
- No pull request and no queue build runs the app's integration tests, so a break in them shows only on main.
- A newer merge can replace a full run that waits, never one in progress. So a broken main can show some merges late, and the run then covers several changes at once.
