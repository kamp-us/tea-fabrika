/** Prints the compile error of each likely mistake, as `tsc` gives it. Run from `lab/`: node contenders/today/errors/make.mjs */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const head = `import { Process, Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";
void Process;
const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
const contract = { role: "x", operation: "ask", path: [], version: "1", input: Schema.Struct({}), answer: Schema.Int, events: {} } as const;
export class Ask extends Program.Service<Ask, Program.Provider<typeof contract>>()("lab/Ask") {}
export const declaration = Program.make("counter", {
  args: {}, events: { did: Schema.Struct({ n: Schema.Int }) }, outputs: { total: Schema.Int }, startup: { actions: [] },
  inputs: { add: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) }, needs: [],
});
const outputs = () => Effect.map(total, (total) => ({ total }));
`;
const cases = [
  ["An output writes a state", `Program.implement(declaration, { inputs: { add: () => Effect.void }, outputs: () => Effect.as(total.set(1), { total: 1 }) });`],
  ["A handler uses a service that `needs` does not list", `Program.implement(declaration, { outputs, inputs: { add: () => Program.gen(function* () { yield* (yield* Ask).call({}); }) } });`],
  ["An input has no handler", `Program.implement(declaration, { outputs, inputs: {} });`],
  ["An event is said with the wrong data", `export const said = Program.emit(declaration, "did", { n: "one" });`],
  ["A timer in a program with no \`timeout\` handler", `Program.implement(declaration, { outputs, inputs: { add: () => Effect.asVoid(Process.startTimer("1 second")) } });`],
  ["A state for each key", `export const told = (path: string) => State.make(\`told/\${path}\`, { schema: Schema.String, defaultValue: () => "" });`],
  ["Two states of one name and two types", `const other = State.make("total", { schema: Schema.String, defaultValue: () => "" });
const bound = Program.bind({ declaration, implementation: Program.implement(declaration, { outputs, inputs: { add: () => other.set("x") } }) });
if (bound._tag === "Success") bound.success();`],
];
const dir = join(here, "tmp");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir);
cases.forEach(([, code], i) => writeFileSync(join(dir, `case${i}.ts`), head + code + "\n"));
writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ extends: "../../tsconfig.json", include: ["*.ts"], exclude: [] }));
let out = "";
try {
  out = execFileSync("npx", ["tsc", "--noEmit", "--pretty", "false", "-p", dir], { cwd: join(here, "../../.."), encoding: "utf8" });
} catch (error) {
  out = error.stdout;
}
const blocks = out.split(/\n(?=\S*case\d)/);
const text = cases
  .map(([title, code], i) => {
    const found = blocks.filter((block) => block.includes(`case${i}.ts(`)).map((block) => block.replace(/^\S*(case\d\.ts)/, "$1").trimEnd());
    return `## ${title}\n\n\`\`\`ts\n${code}\n\`\`\`\n\n\`\`\`text\n${found.join("\n") || "it compiles"}\n\`\`\`\n`;
  })
  .join("\n");
writeFileSync(join(here, "OUTPUT.md"), `# What a newcomer sees\n\nMade by \`make.mjs\`, unedited.\n\n${text}`);
rmSync(dir, { recursive: true, force: true });
