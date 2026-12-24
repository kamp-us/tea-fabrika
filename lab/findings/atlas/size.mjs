// Counts every prototype the same way. Run from lab/: node findings/atlas/size.mjs [--json]
//   written: lines left after comments and blank lines are taken out, as the builder laid them out
//   same:    the same, after one formatter (prettier, 120 columns) laid them all out alike
//   runs:    the same again, after Node took the types out: what is left at run time
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import * as prettier from "prettier";

process.removeAllListeners("warning");
const lab = join(import.meta.dirname, "../..");
const names = ["tx", "cluster", "workflow", "eventlog", "sql", "service", "atom", "ideal", "candidate"];

/** Takes comments out and keeps strings, templates and regular expressions as they are. */
export const strip = (text) => {
  let out = "";
  let i = 0;
  const templates = []; // brace depth at which each open `${` closes
  let depth = 0;
  let last = "";
  const template = () => {
    while (i < text.length) {
      if (text[i] === "\\") (out += text.slice(i, i + 2)), (i += 2);
      else if (text[i] === "`") return void ((out += "`"), i++);
      else if (text[i] === "$" && text[i + 1] === "{") return void ((out += "${"), (i += 2), templates.push(depth++));
      else out += text[i++];
    }
  };
  while (i < text.length) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === "//") while (i < text.length && text[i] !== "\n") i++;
    else if (two === "/*") {
      const end = text.indexOf("*/", i + 2) + 2;
      out += text.slice(i, end).replace(/[^\n]/g, "");
      i = end;
    } else if (c === '"' || c === "'") {
      const from = i++;
      while (text[i] !== c) i += text[i] === "\\" ? 2 : 1;
      out += text.slice(from, ++i);
      last = c;
    } else if (c === "`") (out += c), i++, template(), (last = "`");
    else if (c === "/" && /[(,=:[!&|?{};\n]/.test(last || "(")) {
      const from = i++;
      let set = false;
      while (text[i] !== "/" || set) {
        if (text[i] === "[") set = true;
        if (text[i] === "]") set = false;
        i += text[i] === "\\" ? 2 : 1;
      }
      out += text.slice(from, ++i);
      last = "/";
    } else {
      if (c === "{") depth++;
      if (c === "}") {
        depth--;
        if (templates.at(-1) === depth) {
          templates.pop();
          out += c;
          i++;
          template();
          continue;
        }
      }
      out += c;
      if (!/\s/.test(c)) last = c;
      i++;
    }
  }
  return out;
};
const lines = (text) => strip(text).split("\n").filter((line) => line.trim() !== "").length;

const folderOf = (name) => (name === "candidate" ? "findings/atlas/synthesis" : `contenders/${name}`);
const kindOf = (name, path) => {
  const rest = path.slice(`${folderOf(name)}/`.length);
  if (/^(test|probe|probes)\//.test(rest)) return undefined;
  if (rest === "journals.ts" || rest === "kernel/Store.ts" || rest === "kalfa/JournalSql.ts" || rest === "kalfa/Journal.ts") return "store";
  if (/^(kernel|kalfa)/.test(rest)) return "kernel";
  if (/^libs?\//.test(rest)) return "library";
  if (/^programs\//.test(rest)) return "program";
};
const result = {};
for (const name of names) {
  const files = execFileSync("git", ["ls-files", folderOf(name)], { cwd: lab, encoding: "utf8" }).split("\n").filter((f) => f.endsWith(".ts"));
  const rows = [];
  for (const file of files) {
    const kind = kindOf(name, file);
    if (kind === undefined) continue;
    let text = readFileSync(join(lab, file), "utf8");
    // eventlog's store file also holds the test disk: only the SQLite half is counted
    if (file.endsWith("eventlog/journals.ts")) text = text.slice(text.indexOf("/** The durable one"));
    const same = await prettier.format(text, { parser: "typescript", printWidth: 120 });
    rows.push({ file: file.slice(folderOf(name).length + 1), kind, written: lines(text), same: lines(same), runs: lines(stripTypeScriptTypes(same)) });
  }
  result[name] = rows;
}
if (process.argv.includes("--json")) console.log(JSON.stringify(result, null, 1));
else {
  const sum = (rows, key) => rows.reduce((all, row) => all + row[key], 0);
  const cell = (rows) => (rows.length === 0 ? "none" : `${sum(rows, "written")} / ${sum(rows, "same")} / ${sum(rows, "runs")}`);
  const find = (rows, re) => rows.filter((row) => re.test(row.file));
  const table = (title, columns) => {
    console.log(`\n### ${title}: written / same formatter / without types\n`);
    console.log(`| | ${columns.map(([head]) => head).join(" | ")} |\n| --- |${columns.map(() => " ---: |").join("")}`);
    for (const name of names) console.log(`| ${name} | ${columns.map(([, pick]) => cell(pick(result[name]))).join(" | ")} |`);
  };
  table("Kernel", [
    ["kernel", (r) => r.filter((x) => x.kind === "kernel")],
    ["its own store", (r) => r.filter((x) => x.kind === "store")],
    ["both", (r) => r.filter((x) => x.kind === "kernel" || x.kind === "store")],
  ]);
  table("Libraries", [["Sequence", (r) => find(r, /sequence\.ts$/i)], ["Undo", (r) => find(r, /undo\.ts$/i).filter((x) => x.kind === "library")], ["Every", (r) => find(r, /every\.ts$/i)]]);
  table("Programs", [["Notes", (r) => find(r, /notes\.ts$/i)], ["Notes with undo, extra", (r) => find(r, /notes-undo\.ts$/i)], ["Watch", (r) => find(r, /watch\.ts$/i)], ["Brief", (r) => find(r, /brief\.ts$/i)]]);
}
