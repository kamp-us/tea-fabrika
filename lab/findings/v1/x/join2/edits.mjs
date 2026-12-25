/**
 * Puts the message id into this folder's copy of the joined kernel, in place. Run by `build.sh`, from `lab/`.
 * It is `ids/cure.mjs` with one difference: the message a step handles, and its time, are a value of one process and
 * not of the module. `race.test.ts` shows why.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const kernel = join(dirname(fileURLToPath(import.meta.url)), "kernel");
const edits = {
  "Step.ts": [
    [
      "export type Watcher =",
      `/** The message that the step handles: its id, the same each time the message is handled, and the step's place, which is new in a replay. */
export class CurrentMessage extends Context.Service<CurrentMessage, { readonly id: string; readonly at: number }>()("@kalfa/lab/x-ids/CurrentMessage") {}

export type Watcher =`,
    ],
    [
      "=> Effect.Effect<void, StepRefused, CurrentStep | State.CurrentProcess>",
      "=> Effect.Effect<void, StepRefused, CurrentStep | CurrentMessage | State.CurrentProcess>",
    ],
    [
      "Exclude<R, CurrentStep | State.CurrentProcess>",
      "Exclude<R, CurrentStep | CurrentMessage | State.CurrentProcess>",
    ],
  ],
  // The types: a handler of an input and of an answer may ask for it. A view may not.
  "Program.ts": [
    [
      'import { CurrentStep } from "./Step.ts"',
      'import type { CurrentMessage } from "./Step.ts"\nimport { CurrentStep } from "./Step.ts"',
    ],
    [
      "= CurrentStep | CurrentProcess | Running<Name>",
      "= CurrentStep | CurrentMessage | CurrentProcess | Running<Name>",
    ],
  ],
  "Command.ts": [
    [
      'import { CurrentStep } from "./Step.ts"',
      'import type { CurrentMessage } from "./Step.ts"\nimport { CurrentStep } from "./Step.ts"',
    ],
    [
      "Exclude<R, CurrentStep | CurrentProcess>",
      "Exclude<R, CurrentStep | CurrentMessage | CurrentProcess>",
    ],
  ],
  "Process.ts": [
    ["let stepTime: number | undefined\n", ""],
    [
      "    // ---- reading ----\n",
      `    /** The message that this process handles now. Of the process, since one host may run many. */
    let message: { readonly id: string; readonly at: number; readonly time: number | undefined } | undefined

    // ---- reading ----\n`,
    ],
    [
      "const held = Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader)",
      "const { time, ...current_ } = message!\n      const held = Context.add(Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader), Step.CurrentMessage, current_)",
    ],
    [
      "stepTime === undefined ? held : Context.add(held, Clock.Clock, fixed(stepTime))",
      "time === undefined ? held : Context.add(held, Clock.Clock, fixed(time))",
    ],
    [
      "stepTime = (entry.body as { readonly time?: number }).time",
      "message = { id: entry.id, at, time: (entry.body as { readonly time?: number }).time }",
    ],
  ],
};
for (const [name, list] of Object.entries(edits)) {
  const file = join(kernel, name);
  let source = readFileSync(file, "utf8");
  for (const [from, to] of list) {
    if (source.split(from).length !== 2) throw new Error(`not found once: ${from}`);
    source = source.replace(from, () => to);
  }
  writeFileSync(file, source.replaceAll("current_", "handled"));
}
