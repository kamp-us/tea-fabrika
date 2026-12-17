# Report your first diagnostic

In this tutorial we will write a tiny note checker. It finds a note with no title and reports a diagnostic about it.
We will see the diagnostic twice: first as the data an agent reads, then as the line a person reads.

You need Node 26 or later and npm.

## Set up a project

Make a folder, give it a module package and install the package with its peer, `effect`:

```sh
mkdir notes-check
cd notes-check
npm init -y
npm pkg set type=module
npm install @kalfa/diagnostics effect
```

Node 26 runs a TypeScript file as it is, so we need no build step.

## Declare a code

Every diagnostic has a code. A package declares each of its codes once, with a long text that says what the code
means.

Make a file `check.ts` and write:

```ts
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { Effect, Layer } from "effect";

const MissingTitle = Diagnostic.make("notes/missing-title", {
  explain: "A note's first line is not a `# ` heading. Every note needs a title there.",
});

console.log(MissingTitle.code);
```

Run it:

```sh
node check.ts
```

It prints the code:

```text
notes/missing-title
```

## Report a diagnostic

Now we report that the note `notes/today.md` has no title. Replace the `console.log` line with:

```ts
const checkNote = Diagnostics.report(MissingTitle, {
  severity: "warning",
  message: "The note has no title.",
  place: { _tag: "repo", path: "notes/today.md", line: 1 },
  hint: "Add a `# ` heading on the first line.",
});
```

Run `node check.ts` again. It prints nothing. `checkNote` is an Effect: a description of the report, which has not
run yet. To run, it needs a `Diagnostics` service to hand the report to.

## Read the report as data

The package comes with a test service that keeps every report in a list. Add these lines at the end of the file:

```ts
const collected = checkNote.pipe(
  Effect.andThen(TestDiagnostics.reported),
  Effect.provide(TestDiagnostics.layer),
);

console.log(Effect.runSync(collected));
```

Run `node check.ts`. You see the diagnostic as data:

```text
[
  {
    code: 'notes/missing-title',
    severity: 'warning',
    message: 'The note has no title.',
    place: { _tag: 'repo', path: 'notes/today.md', line: 1 },
    hint: 'Add a `# ` heading on the first line.'
  }
]
```

This is what an agent reads: five fields, each one plain to act on.

## Print the line a person reads

A real command provides its own `Diagnostics` service, one that prints. Let's write one. Add these lines at the end
of the file:

```ts
const printLine = Layer.succeed(Diagnostics.Diagnostics, {
  report: (diagnostic: Diagnostic.Reported) =>
    Effect.sync(() => {
      const where = Diagnostic.formatPlace(diagnostic.place);

      console.log(`${where}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`);
      console.log(`  hint: ${diagnostic.hint}`);
    }),
});

Effect.runSync(checkNote.pipe(Effect.provide(printLine)));
```

Run `node check.ts`. After the data from the last step, you see the same diagnostic as two lines:

```text
notes/today.md:1: warning notes/missing-title: The note has no title.
  hint: Add a `# ` heading on the first line.
```

`Diagnostic.formatPlace` turned the place into `notes/today.md:1`, the form an editor or terminal can jump to.

## What we did

We declared a code, reported a diagnostic through it, read the report as data with the test service, and printed it
with a service of our own. The same `checkNote` ran under both services and did not change.

Next:

- [Show a diagnostic's line](../how-to/show-a-diagnostic.md), for a printing service a command can keep.
- [Carry a diagnostic on an error](../how-to/carry-a-diagnostic.md), for when a failure should say which diagnostic it
  is.
- [About diagnostics](../explanation/about-diagnostics.md), for why the package never prints.
