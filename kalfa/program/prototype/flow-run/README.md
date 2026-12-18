# Landing flow compiler experiment

The [current language guide](../../../../.kalfa/guidelines/programs/fabsh.md) already gives `land` a public `fix` input. A checker can follow that input to the exact step that needs a reply, even through nested scripts. To ask for human notes on the first review instead of after two automatic fixes, the experiment changes a single line.

```diff
-@reviewer: changes  -> @builder.fix max 2 then -> ?
+@reviewer: changes  -> ? @builder.fix
```

Read the full [guide script](landing/land.fab) and the [ask-first variant](landing/ask_first.fab). Both pass the checker. The explicit question destination in the second script is a prototype spelling. For the guide's `then -> ?`, the prototype takes the destination from the capped send. The guide does not yet specify how to write the destination of a standalone question.

## What we learned

The [earlier compiler](https://github.com/kamp-us/tea-fabrika/blob/98246d3b8514708eb412be952ab074a20447e310/kalfa/program/prototype/flow-run/parse.ts) rejected the exact `-> ? @builder.fix` arrow and the guide's unquoted import path. It silently dropped a second `then` on an edge. The parser here accepts the first two and refuses a second `then`.

The checker needs to know where a reply goes. Two inputs can accept the same `notes` field and still call different processes. In [wrong_route.fab](landing/wrong_route.fab), `fix` goes to `journal.write`. It has the right fields but cannot answer the builder's question. [missing_input.fab](landing/missing_input.fab) is also refused before any work starts. [repair.fab](landing/repair.fab) changes the public name to `repair` and still reaches `builder.fix`.

The [guide's caller](landing/check_after_land.fab) forwards `fix` to `t7.fix`, which reaches `builder.fix` inside `land`. The checker also follows renamed fields and public names through 12 layers of callers. It refuses a missing or wrong route at any layer. In a separate check with two landing instances, five public input slots each had five possible destinations (including no input). Of the 3,125 combinations, 1,320 passed and 1,805 were refused, exactly as expected. Each question needed a route to its own instance, even when other inputs had the same field types.

The memory run opens the same flow on its journal. The guide's version sends two automatic fixes before asking, while the new version asks on the first request for changes. An answer with the wrong action or field type leaves the question open. A good answer closes it and is sent once. A repeat is refused. The next review opens a new question, which stays open across reopening the flow. A late answer to the first question is refused, and the new answer reaches the builder. The run checks the actual notes received by a local builder, including the renamed and nested routes.

## Try it

Open the standalone [demo](demo/index.html) locally. It bundles the actual compiler. Edit the script and press **Compile** to run the checker again. The simulated answers are driven by the public routes returned by that checker.

From this directory, with the workspace dependencies installed and Node 26, run these commands.

```sh
node landing/stress.ts
node landing/instances.mjs
node run/cap.ts
node demo/build.mjs
```

- [Preflight cases](landing/stress.ts) and [trace](landing/stress-trace.txt) check valid and invalid scripts before starting.
- [Instance combinations](landing/instances.mjs) and [trace](landing/instances-trace.txt) check that callers keep two landing questions distinct.
- [Memory journal run](run/cap.ts) and [trace](run/cap-trace.txt) exercise two rounds of questions and replies.
- [Demo source](demo/demo.tsx) and [build script](demo/build.mjs) regenerate the standalone page.

The throwaway compiler is in [compile.ts](compile.ts), using [parse.ts](parse.ts), [data.ts](data.ts) and [declare.ts](declare.ts). Its [program declarations](landing/programs.ts) are test fixtures.

## Limits

The question spelling, inferred destination after a cap and field renaming are assumptions in this prototype. It also requires each step to have a name, although the guide allows unnamed steps. The test doubles describe land's typed inputs and events. They do not establish the truth of a commit or its connection to a ticket. The runner exercises one review edge on a memory journal. A whole flow and a real crash between recording a reply and sending it remain untested. It assumes checked senders and uses simulated review events. Real permission checks, concurrent answer delivery, all loop bounds and the path from a ticket to a merged pull request remain untested. No live provider is used and no real work is started.
