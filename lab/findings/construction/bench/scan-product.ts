/** What the product's own build proof finds. From the root: node lab/findings/construction/bench/scan-product.ts $(grep -rl "State.make" .kalfa/packs/fabrika --include=*.fab.ts) */
import { readFileSync } from "node:fs"
// @ts-ignore: product code, outside this lab's compiler settings
import { scan } from "../../../../kalfa/os/src/build-states.ts"
for (const f of process.argv.slice(2)) console.log(f, JSON.stringify([...(scan(f, readFileSync(f, "utf8")) ?? ([["no proof", ""]] as const))]))
const head = `import { Program, State } from "@kalfa/program";\nconst { Schema } = Program;\nexport const N = Schema.Int;\n`
const tail = `export const declaration = Program.make("p", {});\nexport const implementation = Program.implement(declaration, {});\n`
const say = (what: string, text: string) => console.log(what, JSON.stringify([...(scan("x.ts", text) ?? ([["no proof", ""]] as const))]))
say("beside", head + `const n = State.make("n", { schema: N, defaultValue: () => 0 });\n` + tail)
say("in construction", head + `const made = () => State.make("n", { schema: N, defaultValue: () => 0 });\n` + tail)
say("with a library", `import * as Undo from "./undo.ts";\n` + head + `const n = State.make("n", { schema: N, defaultValue: () => 0 });\n` + tail)
