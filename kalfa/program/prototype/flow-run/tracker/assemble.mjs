import { readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { declarations, scripts, starts } from "./demo.mjs";
const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const sources = ["../parse.ts", "../data.ts", "model.mjs", "play.mjs"]
  .map((file) => {
    const code = read(file);
    return (file.endsWith(".ts") ? stripTypeScriptTypes(code) : code).replace(/^export /gm, "");
  })
  .join("\n");
const args = JSON.stringify({ declarations, scripts, starts }, (k, v) => (k === "schema" ? undefined : v));
const script =
  "const demo=(()=>{const {declarations,scripts,starts}=" +
  args +
  ";\n" +
  sources +
  "\nreturn {setup,advance,labels,scenarios,actions,scripts,spentOf}})()";
new Function(script);
writeFileSync(
  new URL("try.html", import.meta.url),
  read("page.html")
    .replace("/*MODULE*/", () => script)
    .replace(/[ \t]+$/gm, ""),
);
