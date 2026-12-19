# Landing flow compiler experiment

**[Replay the Tracker experiments](EXPERIMENTS.md)** or [read the decision](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813).
The notes below describe the experiment as it ran. The [later question rule](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7830992315)
requires an explicit destination even after `then`. The [later examples](calls/ordinary/README.md) use
ordinary steps in place of [named calls](calls/README.md).

## Original experiment

The [language guide](../../../../.kalfa/guidelines/programs/fabsh.md) already gives `land` a public `fix` input and requires the checker to find an answer for every question, even inside called scripts. It also says a used-up cap stays used up unless it has a `per` refill. How a direct question names its destination is still open.

This experiment uses `-> ? -> @builder.fix` to ask for notes before sending them to the builder. A bare fallback `then -> ?` inherits the preceding named input, whether the preceding target is a send or a question. Both are prototype rules. The earlier spelling `-> ? @builder.fix` is accepted for comparison only and compiles to the same data except for the written text.

## When the builder gets stuck again

The guide says a turn with no answer emits `stuck { why }`, including a turn interrupted by a restart. It lets the builder retry once automatically. This experiment changes just that line, keeping the guide's reviewer line unchanged.

| Builder stuck line                                                                  | First stuck | Second stuck | Third stuck |
| ----------------------------------------------------------------------------------- | ----------- | ------------ | ----------- |
| [`-> @builder.fix { notes: why } max 1 then -> stopped!`](landing/land.fab) (guide) | Send        | Stop         | Ended       |
| [`-> ? -> @builder.fix`](landing/ask_builder.fab)                                   | Ask         | Ask          | Ask         |
| [`-> ? -> @builder.fix max 1 then -> stopped!`](landing/ask_builder_once.fab)       | Ask         | Stop         | Ended       |
| [`-> ? -> @builder.fix max 2 then -> stopped!`](landing/ask_builder_twice.fab)      | Ask         | Ask          | Stop        |

Each answered question sends fresh notes to the builder. Suppose the first stuck turn says the old `--ticket` flag breaks with the new `--task` flag. The person answers to keep the old flag as an alias. The second stuck turn asks what should happen when both flags have different values. The uncapped variant asks again, and the person can reply to reject conflicts. A repeated delivery of the first event is ignored. A fresh event opens a new question at the same line, so its answer must name that new opening. An earlier reply cannot restart the builder.

The [stuck checker](landing/stuck-check.ts) and [trace](landing/stuck-check-trace.txt) check 18 cases (7 accepted, 11 refused). The checker rejects an uncapped automatic self-send even with the right field mapping. It accepts an uncapped question because the prototype pauses for a person. Each later turn waits for a fresh answer before it starts. This is a language proposal that has yet to be added to the guide.

The [stuck run](run/stuck.ts) and [trace](run/stuck-trace.txt) check the four variants against a local test builder. In one successful simulation the builder pushes `head-alias-fix` after two replies. In a longer run the uncapped variant keeps getting stuck, accepts five separate replies and waits on a sixth with no send. The two capped variants stop after one and two replies, respectively. The run also refuses wrong actions, wrong field types and earlier replies.

The [full graph run](run/sequence.ts) and [trace](run/sequence-trace.txt) exercise stuck and reviewer questions together. Both questions can use the public `fix` input, but an answer to one cannot answer the other. Two builder questions, two automatic review fixes, a review question and one more builder question reach the simulated merge with six fixes. The review cap remains at two throughout the later builder question.

## Four requests for changes

Each row changes only the tail of the reviewer's `changes` line in the full landing script. Every question gets a valid answer before the next request. The review counter never refills.

| Line tail                                                                       | 1    | 2    | 3    | 4     |
| ------------------------------------------------------------------------------- | ---- | ---- | ---- | ----- |
| [`-> @builder.fix max 2 then -> ?`](landing/land.fab) (guide)                   | Send | Send | Ask  | Ask   |
| [`-> @builder.fix max 2 then -> ? -> @builder.fix`](landing/explicit_after.fab) | Send | Send | Ask  | Ask   |
| [`-> ? -> @builder.fix`](landing/ask_first.fab)                                 | Ask  | Ask  | Ask  | Ask   |
| [`-> ? -> @builder.fix max 2 then -> ?`](landing/ask_twice.fab)                 | Ask  | Ask  | Ask  | Ask   |
| [`-> ? -> @builder.fix max 2 then -> stopped!`](landing/ask_stop.fab)           | Ask  | Ask  | Stop | Ended |

Send passes the reviewer's notes straight to the builder after checking the fields. Ask waits for a typed reply and sends its notes instead. In the fourth row, the first two requests open the question before the cap, and later requests open the question after it. Both questions expect the same input. The builder receives the same notes as in the uncapped third row.

For example, suppose the first two reviews ask for a flag rename and support for empty lists. In the guide script the builder gets those notes automatically. With a question first, a person can instead ask that the old flag keep working. If changes are still requested on review three, the fourth row asks again while the fifth stops.

## What the compiler checks

The [stress cases](landing/stress.ts) and [trace](landing/stress-trace.txt) cover 102 cases (31 accepted, 71 refused). They check the unchanged guide scripts, both question spellings, cap order, malformed or repeated arrows, missing destinations and extra `then`. A checked automatic send needs fields from the event or an explicit mapping. A question gets fields from the later reply, so a CI failure with `why` can ask for `notes` without a mapping.

A public input needs to reach the right step and the right action. [wrong_route.fab](landing/wrong_route.fab) sends the right-shaped notes to a journal, and [missing_input.fab](landing/missing_input.fab) has no answer route. Both fail. [repair.fab](landing/repair.fab) renames the public input to `repair` and passes. The [guide's caller](landing/check_after_land.fab) forwards `fix` through `t7` to the builder inside `land`. The checks also follow renamed fields and actions through 12 layers and reject a break at any layer.

The [instance checks](landing/instances.mjs) and [trace](landing/instances-trace.txt) cover two landing instances with five possible routes for each of five public input slots. Each of four script variants checks all 3,125 combinations, accepting 1,320 and refusing 1,805. A valid reply route to one instance cannot serve the other instance's question.

The [memory journal run](run/cap.ts) and [trace](run/cap-trace.txt) exercise four requests for changes. They check the actual notes received by a local builder, including renamed and nested routes. A wrong action or wrong field type leaves the question open. The open question survives reopening on the same journal. A good reply sends once, and repeats and late replies to earlier questions are refused, including across the change of question site when the cap runs out.

The independent [full graph run](run/sequence.ts) and [trace](run/sequence-trace.txt) simulate three CI failures before each review. Each review refills the CI counter, but the review counter stays at two once spent. The first four variants reach `done` with 16 fixes and return the final head. The fifth stops with 11 fixes. Without a review refill, four consecutive CI failures stop the guide script after three fixes.

## Try it

Open the standalone [builder stuck demo](demo/index.html) locally. Choose one of the four full scripts, and expand **Full land.fab source** to read it. With the uncapped question selected, press **Builder gets stuck**, **Use sample reply**, **Send fix**, and **Builder gets stuck** again. While the new question is open, expand **Retry the same event or reply** and press **Replay first reply** to see it refused.

Select **Review changes examples** in the offline page to edit the review script and press **Compile** to run the bundled compiler again. The simulated replies use the routes returned by the checker.

From this directory, with workspace dependencies installed and Node 26, run these commands.

```sh
node landing/stuck-check.ts
node run/stuck.ts
node landing/stress.ts
node landing/instances.mjs
node run/cap.ts
node run/sequence.ts
node demo/build.mjs
```

The throwaway compiler is in [compile.ts](compile.ts), using [parse.ts](parse.ts), [data.ts](data.ts) and [declare.ts](declare.ts). Its [program declarations](landing/programs.ts) are test fixtures. The [demo source](demo/demo.tsx) and [build script](demo/build.mjs) regenerate the standalone page.

## Limits

The question spelling, inherited destination and field renaming are assumptions in this prototype. It also requires each step to have a name, although the guide allows unnamed steps. The test doubles describe typed inputs and events. They cannot establish the truth of a commit or its connection to a ticket. The memory journal runner tests one review edge. The stuck runner uses a local test builder. The full graph run simulates external events. Neither can show what happens in a real crash between recording a reply and sending it. Real permission checks, concurrent reply delivery and all loop bounds remain untested. No live provider is used and no real work is started.
