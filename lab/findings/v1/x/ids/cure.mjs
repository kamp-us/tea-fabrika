/**
 * Makes a copy of the lab kernel's `Process.ts` in `.cure/` (not committed, not type checked) in which a step can
 * ask for `CurrentMessage`: the id of the message it handles and the step's number. The way is `w-time/cure.mjs`'s.
 * Run from `lab/`: `node findings/v1/x/ids/cure.mjs`, then
 * `IDS_CURE=1 npx vitest run --config findings/v1/x/ids/cure.vitest.config.ts`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const kernel = join(here, "../../../../candidates/joined/kalfa");
let source = readFileSync(join(kernel, "Process.ts"), "utf8");
const edits = [
  [
    "const spread = <A extends object>",
    `import { CurrentMessage } from "${join(here, "Message.ts")}"\nlet message: { readonly id: string; readonly at: number } | undefined\nconst spread = <A extends object>`,
  ],
  [
    "const context = Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader)",
    "const held = Context.add(Context.add(inside, Step.CurrentStep, step), CurrentProcess, reader)\n      const context = message === undefined ? held : Context.add(held, CurrentMessage, message)",
  ],
  [
    "const at = entry.revision as number\n      switch",
    "const at = entry.revision as number\n      message = { id: entry.id, at }\n      switch",
  ],
];
let lines = 0;
for (const [from, to] of edits) {
  if (source.split(from).length !== 2) throw new Error(`not found once: ${from}`);
  source = source.replace(from, () => to);
  lines += to.split("\n").length - from.split("\n").length;
}
source = source.replace(/from "\.\/(\w+)\.ts"/g, (_, name) => `from "${join(kernel, name)}.ts"`);
mkdirSync(join(here, ".cure"), { recursive: true });
writeFileSync(join(here, ".cure/Process.ts"), source);
console.log(`the cure: ${edits.length} places, ${lines} lines added`);
