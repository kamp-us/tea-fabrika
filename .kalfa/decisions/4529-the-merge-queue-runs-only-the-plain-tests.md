# The merge queue runs only the plain tests

The integration tests start real processes, builds and servers, and run fresh each time, where a plain test can replay a saved result. We decided that the merge queue does not run them. They run in main's full run, and a pull request that reaches `@kalfa/os` also runs that package's. A slow or crowded machine must not hold up a merge or drop a good change. The owner decided this on 23 December 2026, and only the owner changes it.

## Considered Options

- **The queue runs the integration tests a change reaches.** We did this for 50 minutes on 23 December ([4365](https://github.com/kamp-us/tea-fabrika/pull/4365)) and dropped it ([4523](https://github.com/kamp-us/tea-fabrika/pull/4523)). It was tried because the queue tests each change on top of the ones before it, so it sees a break that only two changes together make ([4350](https://github.com/kamp-us/tea-fabrika/issues/4350)). In [the first build that ran them](https://github.com/kamp-us/tea-fabrika/actions/runs/51244046148), 21.5 minutes in all, the app's took 12 minutes on one machine and those of `@kalfa/os` 6 on another. [A later build](https://github.com/kamp-us/tea-fabrika/actions/runs/51247468238) dropped a good change, 4510, on time limits alone.
- **Make them faster and keep them in the queue.** They are being made faster, since main's full run needs it too: at 537d9e6e8 [its integration tests](https://github.com/kamp-us/tea-fabrika/actions/runs/51239579544) also ran out of time. Faster tests alone do not put them back.

## Consequences

- A break that only two changes together make shows on main after the merge, and is fixed there first.
- No pull request and no queue build runs the integration tests of any package but `@kalfa/os`. A break in them shows in main's full run, or in a full run that someone starts by hand on a branch.
- Not every merge gets a full run of its own. A newer merge replaces a run that still waits, and the next run covers both. So a break can show late, among several changes.
