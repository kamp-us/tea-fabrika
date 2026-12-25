/**
 * The deletion control, on the engineering chief's two callers as they are at commit d666e82e.
 *
 * It holds the handler bodies fixed, puts an uncaught failure between saving and clearing, and runs each caller with its
 * `record` wrapper and with the wrapper taken away. It asks the compiler first, and then runs it anyway.
 *
 * The callers are not copied into this folder. They are read from Git, changed in a temporary folder by the four text
 * replacements below, and thrown away. Run from `lab/`, with that commit fetched:
 *
 *   node findings/edits/controls/wrapper.mjs
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const commit = "d666e82e0656c83b0bdc39f9246c8027ee2e514e";
const lab = fileURLToPath(new URL("../../..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "wrapper-"));
execFileSync("sh", [
  "-c",
  `git -C "${join(lab, "..")}" archive ${commit} lab/findings/notes-undo | tar -x -C "${temp}"`,
]);
const root = join(temp, "lab/findings/notes-undo");
symlinkSync(join(lab, "node_modules"), join(root, "node_modules"));

/** The failure, put between the save and the clear of `saveFromScratchpad`. Nothing else of a handler changes. */
const failing = (source) => {
  const at = source.indexOf("const saveFromScratchpad");
  const clear = source.indexOf("yield* clear();", at);
  if (at < 0 || clear < 0) throw new Error("the caller has changed");
  return `${source.slice(0, clear)}yield* Effect.die(new Error("injected"));\n    ${source.slice(clear)}`;
};
/** Undo taken away: each exported operation is the bare handler. */
const bare = (source) =>
  source.replace(/\b(?:edits\.with\(draft\)|edits|draft)\.record\((\w+)\)/g, "$1");

const probe = (file) => `
import { Effect } from "effect";
import { open } from "./${file}";
const out = await Effect.runPromise(Effect.gen(function* () {
  const notebook = yield* open();
  yield* notebook.type({ text: "milk" });
  const exit = yield* Effect.exit(notebook.saveFromScratchpad());
  const { book, scratchpad } = JSON.parse(yield* notebook.snapshot);
  return { ended: exit._tag, draft: scratchpad, notes: book.notes.length, pins: book.pins.length, nextId: book.nextId };
}));
console.log(JSON.stringify(out));
`;

const results = {};
for (const caller of ["observed", "writers"]) {
  const source = readFileSync(join(root, caller, "Notes.mts"), "utf8");
  for (const [name, text] of [
    ["with the wrapper", failing(source)],
    ["without the wrapper", bare(failing(source))],
  ]) {
    const file = `Control${name === "with the wrapper" ? "With" : "Without"}.mts`;
    writeFileSync(join(root, caller, file), text);
    writeFileSync(join(root, caller, "probe.mts"), probe(file));
    const tsc = spawnSync(
      join(lab, "node_modules/.bin/tsc"),
      [
        "--strict",
        "--noEmit",
        "--skipLibCheck",
        "--target",
        "es2023",
        "--module",
        "nodenext",
        "--allowImportingTsExtensions",
        join(caller, file),
      ],
      { cwd: root, encoding: "utf8" },
    );
    const errors = tsc.stdout.split("\n").filter((line) => line.includes("error TS"));
    const run = spawnSync("node", [join(caller, "probe.mts")], { cwd: root, encoding: "utf8" });
    const line = run.stdout.trim().split("\n").at(-1) ?? "";
    results[`${caller}, ${name}`] = {
      compiles: errors.length === 0,
      ...(errors.length === 0
        ? {}
        : { firstError: errors[0].replace(/^.*error /, "").slice(0, 200), errors: errors.length }),
      run: line.startsWith("{")
        ? JSON.parse(line)
        : (run.stderr.split("\n").find((l) => /Error/.test(l)) ?? "did not run").slice(0, 200),
    };
  }
}
rmSync(temp, { recursive: true, force: true });
writeFileSync(
  new URL("../results/wrapper.json", import.meta.url),
  `${JSON.stringify({ commit, results }, null, 2)}\n`,
);
console.log(JSON.stringify(results, null, 2));
