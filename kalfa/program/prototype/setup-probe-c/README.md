# Setup probe C: generate a visible table in front of the setup

Throwaway study for the design experiment of ticket 4078, at `29564882`, on top of [probe B](../setup-probe-b/README.md). Nothing here goes to main.

**The answer: no.** The generated table is only another receipt. `bind` checks it on the loaded code, but each row only says "ask setup for this
name", and `bind` cannot see what setup has. With the handler gone from setup, `bind` still says yes, the author's setup runs, and then the
process dies. This happens at both doors where probe B failed. So this generated form **fails N9**, and the study stopped there: S1 and the
pinned cases were not run.

To repeat it, from the root of a checkout of this branch (about half a minute):

```sh
bash kalfa/program/prototype/setup-probe-c/run.sh ~/probe-c-patched
```

## The generated code

The author writes:

```ts
export const implementation = Program.implement(
  declaration,
  Program.gen(function* () {
    note("setup");
    let count = 0;
    const report = (what: string) =>
      Program.gen(function* () {
        count += 1;
        note("handler " + what + " " + count);
      });
    return declaration.of({
      first: ({ text }) =>
        Program.gen(function* () {
          yield* report("first " + text);
        }),
      second: ({ text }) =>
        Program.gen(function* () {
          yield* report("second " + text);
        }),
    });
  }),
);
```

The build makes this of it. Every byte of the author's stays as it was:

```ts
export const implementation = Program.implement(declaration, {
  inputs: {
    first: (data, made) => made["first"](data),
    second: (data, made) => made["second"](data),
  },
  setup: Program.gen(function* () {
    // the author's setup, unchanged
  }),
});
```

The rows are real functions and not a list of words. So `bind` can run today's own check on them, with no change, and the receipt of probe B
is taken out of the library. This is the strongest table that leaves the handlers inside setup: a bare list of names shows `bind` less.

## N9, by a run

Setup and handler calls before the start were 0 in every row.

| Door                                             | What is wrong                                                      | Answer                                          |
| ------------------------------------------------ | ------------------------------------------------------------------ | ----------------------------------------------- |
| built `kalfa`, bundle and pinned hash edited     | `second` out, `second` is 5, `third` in: only in the visible table | refused, 0 calls                                |
| the same                                         | the same three, in the visible table and in setup                  | refused, 0 calls                                |
| the same                                         | the same three, **only in setup**                                  | **accepted**: setup runs, then the process dies |
| direct `Program.bind`, the shape written by hand | `second` not in the visible table                                  | refused, 0 calls                                |
| the same                                         | `second` in the visible table, but missing or 5 in setup           | **accepted**: setup runs, then the process dies |
| the same                                         | a `third` in setup that the table does not show                    | **accepted**: setup runs, then the process dies |
| direct `Program.bind`, no visible table          | the author's form as it is, never built                            | refused, 0 calls                                |
| direct `Program.bind`, today's form              | `second` missing                                                   | refused, 0 calls                                |

The right program is accepted at both doors, and its two handlers share one counter (1, 2). All output: [`results/n9.txt`](./results/n9.txt).

## The path through `bind`

Lines of the patched copy. The check is main's own: lines 158 to 170 of `internal/implementation.ts` at `29564882`.

1. `kalfa/program/src/Program.ts:379`: `bind` calls `partsFrom(entry)`. No receipt goes in.
2. `kalfa/program/src/internal/implementation.ts:247`: it takes the visible table.
3. Line 253: is each declared name there, and a function? The generated row is one, whatever setup does.
4. Line 258: is there a name too many in the visible table? Setup's own `third` is not looked at.
5. `bind` says yes. Setup has only been put aside, at line 232.
6. Later, in the started process, `internal/process.ts:267` runs setup. Line 237 gets the real table, and lines 241 and 242 find the fault. By then
   the author's code has run.

The run shows step 5 too. In `direct.ts` the setup and the rows are wrapped so that each look into them is counted: 0 looks during `bind`, and 4 to
6 after the start.

## Why a better list does not help

Only running setup makes the handlers. Before that, the loaded code has nothing but a promise of them, and the one who made the file made the promise.
The row for a handler that exists and the row for one that does not are the same text. Today's form has no such gap: the function in the table is
the handler.

What the table does add over probe B: no receipt to pass around, and a program that never went through the build is refused with no extra rule.

## What an author sees for a missing handler

The check, at the build, before any code of the author's runs (it is probe B's check and sentence):

```text
kalfa/program/prototype/setup-probe-c/out9/missing/demo.fab.ts:11:25 Handler "second" is missing. `declaration` declares that input, and each input needs one handler.
```

`tsc` gives `TS2741 Property 'second' is missing in type ...`, and a long type after it. But the installed build does not show the sentence today:
`build-mini.ts` stops with `BuildError ... [cause]: {}`, because it hides the cause. This holds for probe B as well.

## What this cannot tell us

- **S1, V1 to V4 and N1 to N8: not run.** Read only: the generated form runs the author's setup at the same place as probe B, before any step. So a tool
  in setup should die at every start here too.
- **A pack loaded from its source: not run.** Node runs the author's file there, so the loader would need a step that makes the generated code.
- **Handlers taken out of setup: not tried.** A bigger generator could move each handler into the visible table, and give it setup's private values as
  an argument. Then `bind` would see the real handlers. That is another form than the one asked for here. It must rewrite the author's code, not only
  wrap it, and by reading alone S1 would stay open.
- **A rename of a private state, and a private state that becomes public: not looked at.** They stay two things. Probe B ran both.
- The version of a program is the hash of the author's source. The generated code is not in it. Read, not tried.
