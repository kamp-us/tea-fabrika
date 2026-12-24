# The atlas

Eight prototypes side by side, measured one way on one machine. Start with [`REPORT.md`](./REPORT.md).

Run everything from `lab/`, after `npm install` there and in this folder (this folder adds one formatter):

```sh
findings/atlas/reproduce.sh tx cluster workflow eventlog sql service atom ideal  # every README's own commands, 145 s in a row
npx vitest run findings/atlas/probes                    # the same seven small programs in all eight and the candidate, 45 s
node findings/atlas/probes/show.mjs                     # what those programs did, as tables
npx vitest run findings/atlas/synthesis                 # the candidate: its own tests, and the shared suite with kills, 25 s
npx tsc --noEmit -p findings/atlas
node findings/atlas/size.mjs                            # sizes, one way
mkdir -p /tmp/seeds/ideal
node findings/atlas/speed-child.ts ideal seed /tmp/seeds/ideal/p.sqlite 10000   # make one history, then time it
node findings/atlas/speed.mjs /tmp/seeds ideal          # no name at the end means all eight, each needs its history
node findings/atlas/notes-child.ts ideal                # the prototype's own Notes with a growing list
```

| Folder | What it holds |
| --- | --- |
| [`uniform/`](./uniform/) | One small interface, and an adapter for each prototype |
| [`probes/`](./probes/) | The seven programs. What each did is pinned as a snapshot |
| [`results/`](./results/) | Raw output of the reproduction, sizes and timings |
| [`synthesis/`](./synthesis/) | My proposal: a changed copy of the kernel of "ideal", with its programs and tests |

After running "ideal"'s tests, restore the file they rewrite: `git checkout contenders/ideal/test/FACTS.txt`.
