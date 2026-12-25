/**
 * Makes a copy of the lab kernel's `Process.ts` with the cure in it, in `.cure/` (not committed, not type checked):
 * a message gets the time of its arrival saved with it, and its step is given that time as upstream's `Clock`.
 * Run from `lab/`: `node findings/v1/w-time/cure.mjs`, then
 * `W_TIME_CURE=1 npx vitest run --config findings/v1/w-time/cure.vitest.config.ts findings/v1/w-time/`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const kernel = join(here, "../../../candidates/joined/kalfa");
let source = readFileSync(join(kernel, "Process.ts"), "utf8");
const edits = [
  ["import { Cause, Context,", "import { Cause, Clock, Context,"],
  [
    "const spread = <A extends object>",
    `/** The time of the message that a step handles, as the only clock the step can read. */
const fixed = (time: number): Clock.Clock => {
  const nanos = BigInt(time) * 1000000n
  return {
    currentTimeMillisUnsafe: () => time, currentTimeMillis: Effect.succeed(time),
    currentTimeNanosUnsafe: () => nanos, currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos, monotonicTimeNanos: Effect.succeed(nanos),
    sleep: () => Effect.never
  }
}
let stepTime: number | undefined
const spread = <A extends object>`,
  ],
  [
    "const context = Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader)",
    "const held = Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader)\n      const context = stepTime === undefined ? held : Context.add(held, Clock.Clock, fixed(stepTime))",
  ],
  [
    "const at = entry.revision as number\n      switch",
    "const at = entry.revision as number\n      stepTime = (entry.body as { readonly time?: number }).time\n      switch",
  ],
  [
    "{ input: tag, payload: json }, same)",
    "{ input: tag, payload: json, time: yield* Clock.currentTimeMillis }, same)",
  ],
  [
    'store.accept("died" in answer',
    'Effect.flatMap(Clock.currentTimeMillis, (time) => store.accept("died" in answer',
  ],
  [
    "answer: answer as Json }, () => true).pipe(",
    "answer: answer as Json, time }, () => true)).pipe(",
  ],
];
let lines = 0;
for (const [from, to] of edits) {
  if (source.split(from).length !== 2) throw new Error(`not found once: ${from}`);
  source = source.replace(from, () => to);
  lines += to.split("\n").length;
}
source = source.replace(/from "\.\/(\w+)\.ts"/g, (_, name) => `from "${join(kernel, name)}.ts"`);
mkdirSync(join(here, ".cure"), { recursive: true });
writeFileSync(join(here, ".cure/Process.ts"), source);
console.log(`the cure: ${edits.length} places, ${lines} lines written over ${edits.length} lines`);
