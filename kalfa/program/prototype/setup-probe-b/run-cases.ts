// Throwaway. Runs each case through the checker, `tsc`, and the real pack loader (patched). `node run-cases.ts <checkout> [1/4]`
// On an untouched checkout it runs the same faults in today's shape, with no checker: that is the control.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { cases as probe, controls, head, make, shared } from "./cases.ts";
import type { Checker } from "./check.ts";

const root = resolve(process.argv[2]!);
const here = join(root, "kalfa/program/prototype/setup-probe-b");
const [part, parts] = (process.argv[3] ?? "1/1").split("/").map(Number) as [number, number];
const isControl = !existsSync(join(root, "kalfa/os/src/build-check.ts"));
const cases = (isControl ? controls : probe).filter((_, n) => n % parts === part - 1);
const folder = join(here, "outcases" + part);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "shared.ts"), shared);
writeFileSync(join(folder, "tsconfig.json"), JSON.stringify({ extends: "@kalfa/quality/tsconfig", compilerOptions: { erasableSyntaxOnly: true, plugins: [] }, include: ["**/*.ts"] }));
for (const one of cases) {
  const at = join(folder, one.id);
  mkdirSync(at);
  for (const [name, text] of Object.entries(one.beside ?? {})) writeFileSync(join(at, name), text);
  const declared = one.declaration === "" ? "" : `export const declaration = ${one.declaration ?? make("demo")};\n`;
  const top = one.top ?? "";
  writeFileSync(join(at, "demo.fab.ts"), (top.startsWith("//") ? top + head : head + top) + declared + one.code + "\n");
}

const calls: Array<string> = [];
Object.assign(globalThis, { calls });
const { buildPack } = await import(join(root, "kalfa/os/src/build-api.ts"));
const { installed } = await import(join(root, "kalfa/os/src/Pack.ts"));
const { closeCheckers } = isControl ? { closeCheckers() {} } : await import(join(root, "kalfa/os/src/build-check.ts"));
const { services } = await import(join(root, "kalfa/os/src/build-proof.ts"));
const { Journal, Program } = await import(join(root, "kalfa/program/src/index.ts"));
const { Cause, Effect, Exit, Stream } = await import(import.meta.resolve("effect"));

const checker: Checker | undefined = isControl
  ? undefined
  : new (await import("./check.ts")).Checker({ root, config: join(folder, "tsconfig.json"), library: join(root, "kalfa/program/src/Program.ts") });
const { Ask, ask } = await import(join(folder, "shared.ts"));

/** Loads one pack as the host does, and says how it ended and what of the author's code ran. */
const load = async (id: string) => {
  calls.length = 0;
  const exit = await Effect.runPromiseExit(
    buildPack(pathToFileURL(join(folder, id) + "/"), "node26").pipe(Effect.provide(services)),
  );
  const ran = calls.length;
  if (Exit.isSuccess(exit)) return { ran, pack: exit.value };
  const error = Cause.squash(exit.cause) as any;
  const cause = error.cause ? (error.cause as any) : undefined;
  const inner = cause && (await import(import.meta.resolve("effect"))).Redacted.isRedacted(cause) ? (await import(import.meta.resolve("effect"))).Redacted.value(cause) : cause;
  return { ran, why: `${error._tag ?? error.name}: ${inner?.path ? inner.reason + " " + inner.path.join(".") : (inner?.message ?? error.message)}` };
};
/** One message to each input, in one life. */
const run = async (id: string, pack: any) => {
  const [room] = [...installed(pack).values()].filter((entries: any) => entries.size > 0) as any;
  const { load } = room.get("demo");
  const { program, declaration } = await Effect.runPromise(load);
  calls.length = 0;
  const inputs = Object.keys(Program.inspect(declaration).success.inputs);
  const outputs: Array<unknown> = [];
  const exit = await Effect.runPromiseExit(
    Stream.fromIterable(inputs.map((name) => ({ _tag: name, data: { text: "t" } }))).pipe(
      program(),
      Stream.runForEach((shown: unknown) => Effect.sync(() => outputs.push(shown))),
      Effect.provide(Journal.layerMemory),
      Effect.provideService(Ask, { contract: ask, call: (text: string) => Effect.sync(() => (calls.push("service " + text), text + "!")) }),
    ) as any,
  );
  const end = Exit.isSuccess(exit) ? "" : " | ended: " + String((Cause.squash(exit.cause) as any)?.message || JSON.stringify(Cause.squash(exit.cause)));
  return calls.join(", ") + (outputs.length ? " | outputs " + JSON.stringify(outputs) : "") + end;
};

const rows: Array<Record<string, unknown>> = [];
for (const one of cases) {
  const file = join(folder, one.id, "demo.fab.ts");
  const answer = checker?.check(file);
  const { pack, why, ran } = await load(one.id);
  const [first] = checker?.diagnostics(file) ?? [];
  const got = pack ? "accepted" : "refused";
  rows.push({
    id: one.id, what: one.what, want: one.want, got, ok: got === one.want,
    calls: ran, check: answer?._tag === "refused" ? answer.message.replace(/^\S*?outcases\d+\//, "") : (answer?._tag ?? "none"),
    tsc: first ?? "", loader: why ?? "", ran: pack ? await run(one.id, pack) : "",
  });
}
for (const { ok, id, want, got, calls, check, tsc, loader, ran } of rows)
  console.log(`${ok ? "ok  " : "GAP "} ${id} [want ${want}, got ${got}, calls ${calls}]\n      check:  ${check}\n      tsc:    ${tsc || "says nothing"}${loader && !String(loader).includes(String(check).slice(-40)) ? "\n      loader: " + loader : ""}${ran ? "\n      run:    " + ran : ""}`);
checker?.close();
closeCheckers();
