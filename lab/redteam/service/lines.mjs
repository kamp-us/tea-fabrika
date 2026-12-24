// `node redteam/service/lines.mjs`: the kernel's code lines by what they buy. Ranges are line numbers of the builder's files.
import { readFileSync } from "node:fs";
const groups = {
  "Process.ts": [["public types and errors", 1, 62], ["post: an input into any log", 63, 82], ["open: fold, program name, retired", 83, 126], ["one step: buffer, commit, kinds of failure, rerun of a loser", 127, 179], ["take: decode or refuse an input", 180, 193], ["loop, task queue, watch, down", 194, 216], ["call: wait for a fold, decode events", 217, 234], ["Self.run and background", 235, 248], ["the handle", 249, 400]],
  "internal/buffer.ts": [["imports, types, codec cache", 1, 26], ["one name, two shapes: the claim", 27, 40], ["reach the buffer, its fields", 41, 75], ["claim, current, read, write, put, say", 76, 137], ["changes: the write set", 138, 155], ["once", 156, 200]],
  "internal/records.ts": [["record schemas", 1, 53], ["the fold", 54, 200]],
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
