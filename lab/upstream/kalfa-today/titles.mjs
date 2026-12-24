// Lists every test title ("law") in a package's test files, one per line, with its file.
// Usage: node titles.mjs <dir> [<dir> ...] > laws.tsv
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = "/home/user/tea-fabrika";
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

// it("...", it.effect("...", it.effect.prop(\n "...", test("...", law("...": the first string literal after the call opens.
const call = /\b(?:it|test)(?:\.[A-Za-z]+)*\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/gs;

let total = 0;
for (const dir of process.argv.slice(2)) {
  for (const file of walk(join(root, dir))) {
    if (!/\.(test|test-support|test-d)\.tsx?$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(call)) {
      total += 1;
      console.log(`${relative(root, file)}\t${match[2].replace(/\s+/g, " ")}`);
    }
  }
}
console.error(`${total} titles`);
