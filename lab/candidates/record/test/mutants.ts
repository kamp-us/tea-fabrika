/**
 * Takes one guard out at a time and runs the tests: each must turn some test red, by name. This is how we know that a
 * green test is green because of the guard. Run it from `lab/`: `node candidates/record/test/mutants.ts [name part]`.
 */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const lab = join(root, "../..");
type Change = readonly [file: string, from: string, to: string];
const mutants: ReadonlyArray<readonly [hole: string, ...changes: ReadonlyArray<Change>]> = [
  ["1. two states may share a name", ["state/Journal.ts", "if (other !== undefined && other !== state)\n", "if (other === null)\n"]],
  ["2. old code may drop what it does not know", ["state/Journal.ts", 'onExcessProperty: "error"', 'onExcessProperty: "ignore"']],
  ["2. old code may open a newer version", ["state/Journal.ts", "if (kept.version > state.version)", "if (kept.version > 1e9)"]],
  ["3. undo takes back what only moves forward", ["lib/Undo.ts", "!Context.get(write.annotations, State.ForwardOnly) && ", ""]],
  [
    "4. a step may wait for outside work",
    ["state/Journal.ts", "const exit = Effect.runSyncExitWith(context)(Effect.provideService(effect, Current, step) as Effect.Effect<A, E>);\n      close();", "return Effect.flatMap(Effect.exit(Effect.provideService(effect, Current, step) as Effect.Effect<A, E>), (exit) => {\n      close();"],
    ["state/Journal.ts", "answer as a step of its own.` }));\n    });", "answer as a step of its own.` }));\n    });});"],
  ],
  ["5. a saved name that nobody lists is passed over", ["state/Journal.ts", "if (state?.name !== name)\n", "if (state?.name !== name) return;\n    if (state?.name !== name)\n"]],
  ["5. a rename is not kept as a fact", ["state/Journal.ts", "...(unsaid.size === 0 ? {} : { renamed: [...unsaid] }),", ""]],
  ["undo puts a patch on a value it was not made from", ["state/Journal.ts", 'if ((now?.place ?? 0) !== from) return "overtaken";', ""]],
  ["undo may stop half way and keep the half", ["lib/Undo.ts", "Step.attempt(way ===", "(way ==="]],
  ["an answer's step does not know its input", ["program/Process.ts", "      { name: command.name, root: asked.root },\n    );\n    // The world", "      { name: command.name },\n    );\n    // The world"]],
  ["memory trusts an append that failed", ["state/Journal.ts", "        stale = true;\n        const text", "        const text"]],
  ["the store overwrites a place", ["state/Store.ts", "held.texts.length !== seq - 1 || ", ""]],
  ["a value read is the value kept", ["state/Journal.ts", "json = freeze(codec(state.schema).encode(value));", "json = codec(state.schema).encode(value);"], ["state/Journal.ts", "freeze((JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(json)) as { readonly v?: Schema.Json }).v)", "(JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(json)) as { readonly v?: Schema.Json }).v"]],
  ["a fiber left over may use a step that is over", ["state/Journal.ts", "if (!open) throw new StateMistake({ state: state.name,", "if (serial < 0) throw new StateMistake({ state: state.name,"]],
  ["a step that changed nothing leaves a record", ["state/Journal.ts", "if (input === undefined && writes.length === 0 && (note === undefined || quiet === true)) return", "if (input === null) return"]],
  ["an answer whose step dies is lost", ["program/Process.ts", "(cause.reasons.some(Cause.isDieReason) ? keep : Effect.void)", "Effect.void"]],
  ["a request has another id each time", ["program/Process.ts", "/${request}` }", "/${request}/${Math.random()}` }"]],
  ["requests of one command run side by side", ["program/Command.ts", 'mode: "queue",\n  onFailure', 'mode: "concurrent",\n  onFailure']],
  ["the later answer of two copies is taken too", ["program/Process.ts", "if ((yield* State.get(cell)) === undefined) return { value: undefined };", ""]],
  ["outside work that dies is not tried again", ["program/Process.ts", "Effect.retry({ schedule: retry, while: (cause) => !(Cause.squash(cause) instanceof Journal.Refused) }),", ""]],
  ["a request this code does not know is passed over", ["program/Process.ts", "else if (commandOf(asked.command) === undefined)\n", "else if (commandOf(asked.command) === undefined) continue;\n    else if (commandOf(asked.command) === undefined)\n"]],
  ["all wires between two processes share a place", ["program/Process.ts", "heard([from.process, from.born, from.wire])", 'heard([from.process, from.born, ""])']],
  ["a wiped sender is taken for the old one", ["program/Process.ts", "heard([from.process, from.born, from.wire])", 'heard([from.process, "", from.wire])']],
  ["the receiver does not look at its place", ["program/Process.ts", 'if (last !== undefined && (last.seq > from.seq || (last.seq === from.seq && last.index >= from.index))) return { value: "old" as const };', ""]],
  ["an id may name two messages", ["program/Process.ts", "if (record.name !== input || JsonPatch.get(first, encoded).length > 0) return", "if (record.seq < 0) return"]],
  ["a clock that was replaced still ticks", ["lib/Every.ts", "if ((yield* State.get(due)) !== at) return [] as const;", ""]],
  ["a snapshot is believed whatever the records say", ["state/Journal.ts", "if (last !== saved.last || first === undefined || readRecord(first).born !== saved.born) return;", ""]],
  ["a snapshot stands above the records after it", ["state/Journal.ts", "readTo = Math.max(0, seq - settings.remember);", "readTo = seq;"]],
];

const run = (hole: string, changes: ReadonlyArray<Change>, at: number) =>
  new Promise<readonly [string, ReadonlyArray<string>, string]>((resolve) => {
    const dir = join(root, `mutant-${at}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    for (const folder of ["state", "program", "lib", "programs", "readings", "store-sql", "test"]) cpSync(join(root, folder), join(dir, folder), { recursive: true });
    rmSync(join(dir, "test/real"), { recursive: true });
    for (const [file, from, to] of changes) {
      const text = readFileSync(join(dir, file), "utf8");
      writeFileSync(join(dir, file), text.replace(from, () => to));
    }
    const child = spawn("npx", ["vitest", "run", relative(lab, dir), "--reporter=json", `--outputFile=${join(dir, "report.json")}`, "--testTimeout=4000"], { cwd: lab, stdio: "ignore" });
    child.once("close", () => {
      try {
        const report = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
        const red = report.testResults.flatMap((file: any) => (file.assertionResults.length === 0 && file.status === "failed" ? [`${file.name.split("/").at(-1)} does not load`] : file.assertionResults.filter((each: any) => each.status === "failed").map((each: any) => each.title)));
        resolve([hole, red, ""]);
      } catch (error) {
        resolve([hole, [], ` (no report: ${error})`]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

// A change whose text is gone is a mistake of this script. Find it before any copy is made.
for (const [hole, ...changes] of mutants)
  for (const [file, from] of changes) {
    const found = readFileSync(join(root, file), "utf8").split(from).length - 1;
    if (found !== 1) throw new Error(`"${hole}": the text to change is in ${file} ${found} times`);
  }
// The control: a copy with nothing changed must be green, or red would mean nothing.
const [, control, trouble] = await run("nothing", [], 999);
if (control.length > 0 || trouble !== "") throw new Error(`the copy is red with nothing changed: ${control.join(", ")}${trouble}`);
console.log("green  a copy with nothing changed\n");
const wanted = mutants.map((each, at) => [each, at] as const).filter(([[hole]]) => hole.includes(process.argv[2] ?? ""));
const queue = [...wanted];
let green = 0;
const worker = async () => {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [[hole, ...changes], at] = next;
    const [, red, problem] = await run(hole, changes, at);
    if (red.length === 0) green++;
    console.log(`${red.length === 0 ? "SURVIVES" : "red"}  ${hole}${problem}\n${red.slice(0, 4).map((each) => `       - ${each}\n`).join("")}${red.length > 4 ? `       and ${red.length - 4} more\n` : ""}`);
  }
};
await Promise.all([worker(), worker(), worker()]);
console.log(`${wanted.length} mutants, ${wanted.length - green} turn a test red, ${green} survive`);
process.exitCode = green === 0 ? 0 : 1;
