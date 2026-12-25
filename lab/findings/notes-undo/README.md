# Notes, one Save and two Undo buttons

**Start with [the Notes author API](./NOTES.md)** · [Protocol checks](./PROGRAM.md) · [Two shell files and checks](./CHECKS.md) · [Installed evidence](./INSTALLED.md)

[Findings and counterexample](./REPORT.md) · [Program caller](./CALLER.md) · [Open the offline demo](./notebooks.html) · [Question for the independent check](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8052305199)

Download `notebooks.html` and open it locally. Try Undo in Notes in both columns. The two screens look the same.
Only one can safely restore the draft. The page plays the [measured transitions](./evidence/states.json).
The TypeScript below computes them.

The [counter and persistence sketch](./PERSISTENCE.md) asks how two notebooks can share a counter after reopen.
It includes a way a private action can escape its step. The sketch is separate from the measured transitions.

## Replay

This standalone study extends the [Program benchmark](../../SPEC.md) with a pinned note and a scratchpad.
The original benchmark commit is [a054dd2](https://github.com/kamp-us/tea-fabrika/commit/a054dd2c235f1fb07a025bd2ee6844dba0814771).
Only this folder is needed to run the examples. Use a POSIX shell and Node 24 or newer. The recorded replay used
Node 24.22.3, npm 11.19.1, Effect 4.2.2 and TypeScript 6.0.3, with [exact dependency versions](./package-lock.json).

```sh
cd lab/findings/notes-undo
npm ci --ignore-scripts
npm run typecheck
npm test
npm run probes
npm run moves --silent | cmp - evidence/states.json
```

After installation, no network, credentials, external database or model is needed. The two programs are
[observe every registered target](./observed/Notes.mts) and [supply selected writers](./writers/Notes.mts).
The [report](./REPORT.md) explains why one intentionally bad example prints `ok` yet loses the text.
A zero exit code alone misses that failure. Compare the recorded output in [tests](./evidence/tests.txt) and
[probes](./evidence/probes.txt).

### Verify the same stored data in both versions

```sh
set -eu
node observed/check.mts make | node writers/check.mts check
node writers/check.mts make | node observed/check.mts check
for version in observed writers; do
  node "$version/check.mts" make | node "$version/transitions.mts" | cmp - evidence/states.json
done
npm test --silent | cmp - evidence/tests.txt
npm run probes --silent | cmp - evidence/probes.txt
```

Each row of the transition file gives the last note's text, next ID, draft, applied and undone edit counts.
Commands are Notes Undo, scratchpad Undo, Notes Redo and scratchpad Redo, in order. Each pair gives the next
zero-based row and the result. `use` in these cases points to Notes. The file is a display projection.
[The traversal](./writers/transitions.mts) compares the full saved JSON when checking refusals and inverses.

### Break two copies of the caller

Run this from a clean copy of the folder. The patch command writes new files beside the original.
Both files should fail to typecheck. No application code is changed.

```sh
set -eu
for edit in Omitted Surprise; do
  patch -s -o "writers/$edit.mts" writers/Notes.mts "probes/$edit.patch"
done
if npm run typecheck --silent -- writers/Omitted.mts writers/Surprise.mts > errors.txt; then
  echo "Expected the missing scratchpad writer to fail"
  exit 1
fi
sed 's#^writers/##' errors.txt | cmp - evidence/types.txt
```

[Omitted](./probes/Omitted.patch) forgets the draft writer on Save. [Surprise](./probes/Surprise.patch) adds a clear
inside Copy. The [recorded diagnostics](./evidence/types.txt) come from the same compiler as the passing run.
For another compiler compare error location and missing requirement, since diagnostic text can differ.

## Scope

This is a disposable research branch. No change to the program declaration, the product, installation or main.
Only the local comparisons are recorded here. The [separate lab candidate](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/candidates/joined/REPORT.md)
uses the actual Ledger. It needs its own independent checks. No private sessions or transcripts are part of this archive.
