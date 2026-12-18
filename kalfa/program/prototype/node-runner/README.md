# Can Ada safely retry?

**A throwaway simulation for [the Node.js runner discussion](https://github.com/kamp-us/tea-fabrika/issues/3683).** Ada loses contact with an agent while it fixes ticket 7. A silent turn could still be working. Starting it again can cost money twice. Even if the team ignores a late reply, two writers in one folder can still overwrite each other.

Download [try.html](./try.html), open it locally and press the green button to follow one step at a time. Start with **Sleep & wake**. The center panel shows what the agent did. The left panel shows what Ada actually knows. **Replacement** lets you vary the settings. This page illustrates possible behavior, including an experimental wait for safe reuse and a future move between computers. It uses simulated data and makes no network calls.

## Reproduce the experiments

From this folder on Linux, use Node.js 26 and Git. No install, credentials or model access required.

```sh
node sleep.mjs
node receipt.mjs
node races.mjs
node folders.mjs
node approvals.mjs
```

- [Sleep and restart](./sleep.mjs) pauses and continues its own child process. A local harness stays awake. It can keep the socket open or close it and later report running, done, interrupted or unknown. The test also kills the child after a start and after a saved result, then reopens the same SQLite file. In the deliberately unsafe control, retrying an unknown turn starts it twice.
- [Lost replies](./receipt.mjs) kills its own TCP receiver on either side of a SQLite commit. It tries the saved request twelve more times after restart. Change the name’s holder, grant access after a denial, reuse the number with different contents or issue the number from another prompt.
- [Two writers to SQLite](./races.mjs) opens separate connections in two workers. It races two starts, a finish against a move, and cancellation against dispatch. The winner counts vary. A control matching only the job accepts a stale answer after a move.
- [Two writers to a folder](./folders.mjs) creates a disposable Git repository. Both processes read the same base. The old process writes last. In one folder, its text becomes the replacement’s commit. With separate worktrees, each writer keeps its own text. Both writers follow their assigned paths.
- [Approval order](./approvals.mjs) walks all reachable states of a small model. Two steps can compete for the same allowance. The run has zero to three replacements and three possible sets of approvers. It tries duplicate approvals, stale answers, wrong senders, revocation and stop. A replacement can itself become unknown. The steps can overlap more than the current landing script permits.

[Sample output](./trace.txt) includes deliberately broken controls. The experiments use temporary files and delete only their own test directories. The two process experiments send real signals to children they create. Run those in a disposable Linux environment.

## Limits

This is a model of selected decisions. No kalfa Node.js runner exists at this revision. The harness and identities are stand-ins. The model assumes each decision is atomic on the computer that owns it. It does not make a transaction across two computers. A receipt only proves inbox placement. A provider may keep working or charging. Separate worktrees give no security boundary. These checks cannot establish how macOS sleeps, what a live harness can recover or what happens after a power failure.
