// Throwaway. State is private: `read_ticket` in the `.of` form and in today's, with its state `latest` under other names. The public `answer` must
// stay the same. Checked and loaded by the real loader. `node private.ts <patched checkout>`
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(process.argv[2]!);
const here = join(root, "kalfa/program/prototype/setup-probe-b");
const folder = join(here, "outprivate");
rmSync(folder, { recursive: true, force: true });
const from = (path: string) => import(join(root, path));
const { Effect, Exit, Layer, Result, Stream } = await import("effect");
const { buildPack } = await from("kalfa/os/src/build-api.ts");
const { closeCheckers } = await from("kalfa/os/src/build-check.ts");
const { installed } = await from("kalfa/os/src/Pack.ts");
const { services } = await from("kalfa/os/src/build-proof.ts");
const { memoryText } = await from("kalfa/program/src/internal/journal.ts");
const { on, placeIn } = await from("kalfa/program/src/laws/support.test-support.ts");
const { Program } = await from("kalfa/program/src/index.ts");

const state = `State.make("latest", { schema: answer, defaultValue: () => null })`;
const names: Record<string, (text: string) => string> = {
  "`latest`, as it is": (text) => text,
  "renamed to `hidden`": (text) => text.replace(state, state.replace("latest", "hidden")),
  "renamed to `answer`, the name of the output": (text) => text.replace(state, state.replace("latest", "answer")),
  // The author still chooses what the output reads: here it reads nothing of the state that has its name and its schema.
  "named `answer`, and the output does not read it": (text) => text.replace(state, state.replace("latest", "answer")).replace("return { answer: yield* latest };", "return { answer: null };"),
};
const forms = { "`.of`": readFileSync(join(here, "author/read_ticket.probe.txt"), "utf8"), today: readFileSync(join(here, "author/read_ticket.today.txt"), "utf8") };
const loaded: Array<{ form: string; what: string; module: any }> = [];
let count = 0;
for (const [form, text] of Object.entries(forms))
  for (const [what, edit] of Object.entries(names)) {
    const next = edit(text);
    if (next === text && !what.includes("as it is")) throw new Error("no such text: " + what);
    const at = join(folder, "pack" + ++count);
    mkdirSync(join(at, "tickets"), { recursive: true });
    cpSync(join(root, ".kalfa/packs/fabrika/tsconfig.json"), join(at, "tsconfig.json"));
    cpSync(join(root, ".kalfa/packs/fabrika/package.json"), join(at, "package.json"));
    writeFileSync(join(at, "tickets/read_ticket.fab.ts"), next);
    const modules = join(folder, "node_modules/@kalfa");
    if (count === 1) { mkdirSync(modules, { recursive: true }); for (const name of ["program", "quality"]) symlinkSync(join(root, "kalfa", name), join(modules, name)); }
    const pack: any = await Effect.runPromise(buildPack(pathToFileURL(at + "/"), "node26").pipe(Effect.provide(services)) as any);
    const room: any = [...installed(pack).values()].find((one: any) => one.has("read_ticket"));
    const { program, declaration } = (await Effect.runPromise(room.get("read_ticket").load)) as any;
    const { ReadTicket, read } = await import(join(at, "tickets/read_ticket.fab.ts"));
    loaded.push({ form, what, module: { program, declaration, layer: Layer.succeed(ReadTicket, { contract: read, call: () => Effect.succeed({ _tag: "missing", why: "No local ticket" }) } as never) } });
  }
/** One life: what it shows, the events it saved, and where the state is. */
const life = (one: any, memory: any, messages: Array<unknown>) => Effect.gen(function* () {
  const opened = yield* placeIn(memory, "journal/private");
  const shown: Array<unknown> = [];
  const exit: any = yield* Stream.fromIterable(messages).pipe(one.program({ ticket: 7 }), Stream.runForEach((out: unknown) => Effect.sync(() => void shown.push(out))), Effect.provide(Layer.merge(on(opened), one.layer) as any), Effect.exit) as any;
  const rows: any = yield* Effect.promise(() => memory.read(JSON.stringify(["journal/private", "log"]), 0));
  const text = rows.entries.map((row: any) => String(row.record)).join("\n");
  return { shown: JSON.stringify(shown), end: Exit.isSuccess(exit) ? "ok" : JSON.stringify(exit.cause), text };
});
const wake = { _tag: "@wake", data: {} };
const publicOf = (module: any) => JSON.stringify((Result.getOrThrow(Program.inspect(module.declaration) as any) as any));
const base = publicOf(loaded[0]!.module);
for (const { form, what, module } of loaded) {
  const said: any = await Effect.runPromise(life(module, memoryText(), [wake]) as any);
  console.log(`${form} | ${what}: ${said.end}, shown ${said.shown}, the saved rows hold ${["latest", "hidden", "answer"].filter((name) => new RegExp(`[{,]\\\\*"${name}\\\\*":`, "u").test(said.text)).join(" ")}, public description ${publicOf(module) === base ? "the same" : "DIFFERENT"}`);
}
// A process that saved its answer under the old name, and starts again with the program that has the new one.
const { bootLife } = await from("kalfa/program/src/internal/process.ts");
const { partsOf } = await from("kalfa/program/src/internal/parts.ts");
const { Pid } = await from("kalfa/program/src/internal/schemas.ts");
for (const form of Object.keys(forms)) {
  const [old, renamed] = loaded.filter((one) => one.form === form);
  for (const [what, next] of [["the same program", old!], ["the renamed one", renamed!]] as const) {
    const memory = memoryText();
    await Effect.runPromise(life(old!.module, memory, [wake]) as any);
    const seen: any = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const opened = yield* placeIn(memory, "journal/private");
      const booted: any = yield* bootLife(partsOf(next.module.program), { args: { ticket: 7 }, hasArgs: true }, opened, { self: { name: "read_ticket", pid: Pid.make("again") }, ready: Effect.void }).pipe(Effect.provide(Layer.merge(on(opened), next.module.layer) as any)) as any;
      return yield* booted.present as any;
    })).pipe(Effect.exit) as any);
    console.log(`${form} | saved by \`latest\`, started again with ${what}: the output reads ${Exit.isSuccess(seen) ? JSON.stringify((seen as any).value) : String((seen as any).cause)}`);
  }
}
closeCheckers();
