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
  ["2. old code may drop what it does not know", ["state/Journal.ts", "      strict(now);", ""]],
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
  ["an answer's step does not know its input", ["program/Process.ts", "          return { value: undefined, note: { answer: got, events: kept } };\n        }),\n        { name: command.name, root: asked.root },", "          return { value: undefined, note: { answer: got, events: kept } };\n        }),\n        { name: command.name },"]],
  ["memory trusts an append that failed", ["state/Journal.ts", "        stale = true;\n        const text", "        const text"]],
  ["the store overwrites a place", ["state/Store.ts", "held.texts.length !== seq - 1 || ", ""]],
  ["a value read is the value kept", ["state/Journal.ts", "json = freeze(codec(state.schema).encode(value));", "json = codec(state.schema).encode(value);"], ["state/Journal.ts", "freeze((JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(json)) as { readonly v?: Schema.Json }).v)", "(JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(json)) as { readonly v?: Schema.Json }).v"]],
  ["a fiber left over may use a step that is over", ["state/Journal.ts", "if (!open) throw new StateMistake({ state: state.name,", "if (serial < 0) throw new StateMistake({ state: state.name,"]],
  ["a step that changed nothing leaves a record", ["state/Journal.ts", "if (input === undefined && writes.length === 0 && (note === undefined || quiet === true)) return", "if (input === null) return"]],
  ["an answer whose step dies is lost", ["program/Process.ts", "(cause.reasons.some(Cause.isDieReason) ? keep(got) : Effect.void)", "Effect.void"]],
  ["a request has another id each time", ["program/Process.ts", "/${request}` }", "/${request}/${Math.random()}` }"]],
  ["requests of one command run side by side", ["program/Command.ts", 'mode: "queue",\n  onFailure', 'mode: "concurrent",\n  onFailure']],
  ["the later answer of two copies is taken too", ["program/Process.ts", "if ((yield* State.get(cell)) === undefined) return { value: undefined };", ""]],
  ["outside work that dies is not tried again", ["program/Process.ts", "Effect.retry({ schedule: retry, while: (cause) => !(Cause.squash(cause) instanceof Journal.Refused) }),", ""]],
  ["a request this code does not know is passed over", ["program/Process.ts", "if (command === undefined)\n      return yield* refuse", "if (command === undefined) continue;\n    if (command === undefined)\n      return yield* refuse"]],
  ["all wires between two processes share a place", ["program/Process.ts", "heard([from.process, from.born, ...from.wires[0]!]);", 'heard([from.process, from.born, "", ""]);'], ["program/Process.ts", "heard([from.process, from.born, ...wire])", 'heard([from.process, from.born, "", ""])']],
  ["a wiped sender is taken for the old one", ["program/Process.ts", "heard([from.process, from.born, ...from.wires[0]!]);", 'heard([from.process, "", ...from.wires[0]!]);'], ["program/Process.ts", "heard([from.process, from.born, ...wire])", 'heard([from.process, "", ...wire])']],
  ["a wire with a new name starts over", ["program/Process.ts", "Effect.forEach(from.wires, (wire)", "Effect.forEach(from.wires.slice(0, 1), (wire)"]],
  ["an older copy may write under a name that a rename wants", ["state/Journal.ts", "if (record.writes.some((write) => write.state === name))", 'if (name === "")']],
  ["a key that reads as another key is let through", ["state/Journal.ts", "if (Cells.member(today) !== Cells.member(kept.key))", "if (today === undefined)"]],
  ["the order of a key's properties matters", ["state/Journal.ts", "JSON.stringify(key, sorted)", "JSON.stringify(key)"]],
  ["a family may become a single state", ["state/Journal.ts", 'if ("keySchema" in state !== (kept.key !== undefined))', 'if (state.name === "")']],
  ["a union takes the first member that fits loosely", ["state/Journal.ts", "try {\n        return strict(value);\n      } catch {\n        return loose(value);\n      }", "return loose(value);"]],
  ["undo puts back what the next start refuses", ["state/Journal.ts", "check(state.name, { key: write.key, json, version });", ""]],
  ["undo puts a value back in today's version", ["state/Journal.ts", "json, place: to, version });", "json, place: to, version: state.version });"]],
  ["undo takes back the half of an input that it still remembers", ["lib/Undo.ts", "step.root < since || ", ""]],
  ["undo passes over a state that is gone", ["state/Journal.ts", "write.forward === true ? goneForward : gone", "goneForward"]],
  ["a new command takes the requests of an old name", ["program/Program.ts", "if (Object.hasOwn(renamed, name) || options.retired?.includes(name))", 'if (name === "")']],
  ["an old event name may be used again", ["program/Program.ts", "if (has(old)) throw", 'if (old === "") throw']],
  ["two events may share a tag", ["program/Program.ts", "if (tags.has(tag) && tags.get(tag) !== event)", 'if (tag === "")']],
  ["nobody hears that a copy was refused", ["state/Journal.ts", "cannot be read: ${error}` });\n      ring();", "cannot be read: ${error}` });"], ["state/Journal.ts", "|| refused !== undefined ? Effect.void", "? Effect.void"]],
  ["`ask` outlives its process", ["program/Process.ts", "Effect.raceFirst(answered, Effect.andThen(Deferred.await(stopped), Effect.interrupt))", "answered"]],
  ["work of another version waits in silence", ["program/Process.ts", "return Effect.logError(`process \"${id}\": step ${request}", "return Effect.logDebug(`process \"${id}\": step ${request}"]],
  ["a clock that was set back stops the timer", ["lib/Every.ts", "now >= at || at - now > every", "now >= at"]],
  ["a clock that was set back holds the limit", ["lib/RateLimit.ts", "Math.abs(at - last.since)", "(at - last.since)"]],
  ["memory shares a value with whoever made the step", ["state/Journal.ts", "take(readRecord(text));", "take(record);"]],
  ["memory keeps its own copy of a step's values", ["state/Journal.ts", "take(readRecord(text));\n        stale", "take(readRecord(text));\n        for (const [name, all] of drafted.byName) for (const { json, key } of all.values()) { const now = cells.get(name, key); if (now !== undefined) cells.set(name, { ...now, json }); }\n        stale"]],
  ["the receiver does not look at its place", ["program/Process.ts", 'if (last !== undefined && (last.seq > from.seq || (last.seq === from.seq && last.index >= from.index))) return { value: "old" as const };', ""]],
  ["an id may name two messages", ["program/Process.ts", "if (name !== input || JsonPatch.get(first, encoded).length > 0) return", "if (record.seq < 0) return"]],
  ["a clock that was replaced still ticks", ["lib/Every.ts", "if ((yield* State.get(due)) !== at) return [] as const;", ""]],
  ["a snapshot is believed whatever the records say", ["state/Journal.ts", "if (last !== saved.last || first === undefined || readRecord(first).born !== saved.born) return;", ""]],
  ["a snapshot forgets the history", ["state/Journal.ts", "forgotten, cells: all, past: past.map(", "forgotten, cells: all, past: past.slice(0, 0).map("]],
  ["a repeat runs the handler again", ["state/Journal.ts", "if (input !== undefined) {\n          const repeated", "if (input !== undefined && taken) {\n          const repeated"]],
  ["a copy that is behind refuses on old news", ["state/Journal.ts", "          yield* catchUp;\n          taken = false;", "          taken = false;"]],
  ["the host is not asked about a start step", ["program/Process.ts", "Effect.tap(say(start), ({ kept }) => Effect.orDie(allowed(kept)))", "say(start)"]],
  ["work that dies keeps its queue", ["program/Process.ts", 'yield* insist(`the command "${command.name}" died (step ${request})`, command.mode === "queue" ? queue.withPermit(once) : once);', 'const all = insist(`the command "${command.name}" died (step ${request})`, once);\n    yield* command.mode === "queue" ? queue.withPermit(all) : all;']],
  ["a kept answer is not looked at before the start", ["program/Process.ts", "if (answer !== undefined)\n", "if (answer === null)\n"]],
  ["a forgotten input name hears all again", ["program/Process.ts", "if (!Object.hasOwn(program.inputs, input) && ", "if (input === null && "]],
  ["a forgotten event name leaves events behind", ["program/Connection.ts", "if (!known.has(event) && ", "if (event === null && "]],
  ["a wire keeps no place of its own on the way", ["program/Connection.ts", "if (passed - kept >= 1000)", "if (passed < 0)"]],
  ["an old meaning is read as the new one", ["state/Journal.ts", "state.migrate.slice(kept.version)", "state.migrate.slice(0, 0)"]],
  ["the same number in another version is no change", ["state/Journal.ts", " && (before?.version ?? version) === version) continue;", ") continue;"]],
  ["a union writes through the first member that fits", ["state/Journal.ts", "try {\n        return exact(value);\n      } catch {\n        return some(value);\n      }", "return some(value);"]],
  ["a record of a later kernel is read without its new part", ["state/Journal.ts", 'Schema.decodeUnknownSync(RecordText, { onExcessProperty: "error" })', "Schema.decodeUnknownSync(RecordText)"]],
  ["steps that only move forward take room in the history", ["state/Journal.ts", "if (step.writes.some((write) => !Context.get(write.annotations, State.ForwardOnly))) past.push(step);", "past.push(step);"]],
  ["removed members stay for ever", ["state/Journal.ts", "    tidy();", ""]],
  ["tidying forgets a place that undo needs", ["state/Journal.ts", "kept.place < oldest && !needed.has(JSON.stringify([name, member, kept.place]))", "true"]],
  ["a late answer blocks what it landed on", ["lib/Undo.ts", " && !units.slice(units.indexOf(unit) + 1).some((later) => cells.some((cell) => later.cells.has(cell)))", ""]],
  ["an answer that lands after an undo cannot be reached", ["lib/Undo.ts", " && unit.moves === moves", ""]],
  ["a library cannot rename for itself", ["program/Program.ts", '...uses.map((use) => ("states" in use ? use.renamed : undefined)), ', ""]],
  ["a retry goes on after a refusal", ["program/Process.ts", "while: (cause) => !(Cause.squash(cause) instanceof Journal.Refused)", "while: () => true"]],
  ["work that another copy has answered goes on here", ["program/Process.ts", "if (!waiting.has(request)) yield* Effect.forkIn(Fiber.interrupt(fiber), scope);", "void fiber;"]],
];

const run = (hole: string, changes: ReadonlyArray<Change>, at: number) =>
  new Promise<readonly [string, ReadonlyArray<string>, string]>((resolve) => {
    const dir = join(root, `mutant-${at}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
    for (const folder of ["state", "program", "lib", "programs", "readings", "store-sql", "test", "attack"]) cpSync(join(root, folder), join(dir, folder), { recursive: true });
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
const stale: Array<string> = [];
for (const [hole, ...changes] of mutants)
  for (const [file, from] of changes) {
    const found = readFileSync(join(root, file), "utf8").split(from).length - 1;
    if (found !== 1) stale.push(`"${hole}": the text to change is in ${file} ${found} times`);
  }
if (stale.length > 0) throw new Error(stale.join("\n"));
// The control: a copy with nothing changed must be green, or red would mean nothing.
const [, control, trouble] = await run("nothing", [], 999);
if (control.length > 0 || trouble !== "") throw new Error(`the copy is red with nothing changed: ${control.join(", ")}${trouble}`);
console.log("green  a copy with nothing changed\n");
// A test that is slow by nature would time out under load and be red for nothing, so `stranger/` and `real/` stay out.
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
