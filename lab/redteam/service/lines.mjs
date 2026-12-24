// `node redteam/service/lines.mjs`: the kernel's code lines by what they buy. Ranges are line numbers of the builder's files.
import { readFileSync } from "node:fs";
const groups = {
  "Process.ts": [["public types and errors", 1, 78], ["post: an input into any log", 79, 99], ["open: fold, program name, retired", 100, 146], ["buffer, step, commit, failure kinds, rerun of a loser", 147, 206], ["take: decode or refuse an input", 207, 221], ["loop, task queue, watch, down", 222, 246], ["call: wait for a fold, decode events", 247, 268], ["Self.run and background", 269, 286], ["the handle", 287, 320]],
};
const code = (text) => text.split("\n").filter((line) => line.trim() !== "" && !/^\s*(\/\/|\/\*|\*)/.test(line)).length;
const dir = "contenders/service/kernel/";
let total = 0;
for (const file of ["Process.ts", "internal/buffer.ts", "internal/records.ts", "State.ts", "Program.ts", "Store.ts", "Connection.ts", "internal/errors.ts", "Step.ts", "index.ts"]) {
  const text = readFileSync(dir + file, "utf8");
  total += code(text);
  console.log(String(code(text)).padStart(4), file);
  for (const [name, from, to] of groups[file] ?? []) console.log("     ", String(code(text.split("\n").slice(from - 1, to).join("\n"))).padStart(4), name);
}
console.log(String(total).padStart(4), "all");
