// Throwaway. N9: the source that was checked and the code that is loaded differ. Real `build-mini.ts` and the real pack loader (patched).
// `node n9.ts <patched checkout>`
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { head, make, shared } from "./cases.ts";

const root = resolve(process.argv[2]!);
const here = join(root, "kalfa/program/prototype/setup-probe-b");
const folder = join(here, "out9");
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "shared.ts"), shared);
writeFileSync(join(folder, "tsconfig.json"), JSON.stringify({ extends: "@kalfa/quality/tsconfig", compilerOptions: { erasableSyntaxOnly: true }, include: ["**/*.ts"] }));

const first = `first: ({ text }) => Program.gen(function* () { note("handler first " + text); }),`;
const second = `second: ({ text }) => Program.gen(function* () { note("handler second " + text); }),`;
const declared = head + `export const declaration = ${make("demo")};\n`;
const forms = {
  /** Today's shape: a plain object. */
  today: `export const implementation = Program.implement(declaration, { inputs: {\n${first}\n${second}\n} });\n`,
  /** Probe B: the original `.of`, in a setup. */
  setup: `export const implementation = Program.implement(declaration, Program.gen(function* () { note("setup"); return declaration.of({\n${first}\n${second}\n}); }));\n`,
};
type Form = keyof typeof forms;
const entry = join(folder, "entry.ts");
writeFileSync(
  entry,
  `import { Journal, Program } from "@kalfa/program";
import { Cause, Effect, Exit, Redacted, Stream } from "effect";
import { packs } from ${JSON.stringify(join(root, "kalfa/os/src/InstalledPacks.ts"))};
import { assemble } from ${JSON.stringify(join(root, "kalfa/os/src/build-pack.ts"))};
import { installed } from ${JSON.stringify(join(root, "kalfa/os/src/Pack.ts"))};
import { services } from ${JSON.stringify(join(root, "kalfa/os/src/build-proof.ts"))};
import { Ask, ask } from "./shared.ts";
${tell()}
const [{ name, files }] = packs as any;
await tell(assemble(name, files).pipe(Effect.provide(services)));
`,
);
/** Opens an assembled pack, starts its one program with one message for each input, and says what ran. */
function tell() {
  return `const calls: Array<string> = [];
Object.assign(globalThis, { calls });
async function tell(assembled: any) {
  const opened: any = await Effect.runPromiseExit(assembled);
  const before = calls.length;
  if (Exit.isFailure(opened)) {
    const error: any = Cause.squash(opened.cause);
    const inner: any = Redacted.isRedacted(error.cause) ? Redacted.value(error.cause) : error.cause;
    console.log("refused at opening (" + (inner?.path ? inner.reason + " " + inner.path.join(".") : inner?.message ?? error.message) + "), author's code run: " + before);
    return;
  }
  const room: any = [...installed(opened.value)!.values()].find((one) => one.size > 0);
  const { program }: any = await Effect.runPromise(room.get("demo").load);
  const end: any = await Effect.runPromiseExit(Stream.make({ _tag: "first", data: { text: "t" } }, { _tag: "second", data: { text: "t" } }).pipe(
    program(), Stream.runDrain, Effect.provide(Journal.layerMemory),
    Effect.provideService(Ask, { contract: ask, call: (text: string) => Effect.succeed(text) } as any)) as any);
  const died: any = Exit.isFailure(end) ? Cause.squash(end.cause) : undefined;
  console.log("ACCEPTED, author's code run before the start: " + before + ", then: " + calls.join(", ") + (died ? " | ended: " + (died.path ? died.reason + " " + died.path.join(".") : died.message) : ""));
}`;
}
const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  new Promise<string>((done) => {
    const child = spawn(process.execPath, args, { cwd: join(root, "kalfa/os"), env: { ...process.env, ...env } });
    let said = "";
    child.stdout.on("data", (text) => (said += text));
    child.stderr.on("data", (text) => (said += text));
    child.on("close", (code) => done(said.trim() || "exit " + code));
  });
const write = (pack: string, form: Form) => {
  mkdirSync(join(folder, pack), { recursive: true });
  writeFileSync(join(folder, pack, "demo.fab.ts"), declared + forms[form]);
};

/** The built `kalfa`: one file with the pack in it. Then somebody edits that file. */
const built = async (form: Form, pin = false) => {
  const pack = "built" + form + (pin ? "pin" : "");
  write(pack, form);
  const out = join(folder, "dist" + pack);
  const said = await run(["src/build-mini.ts", out, "--entry", entry, "--pack", join(folder, pack)], pin ? { PROBE_PIN: "1" } : {});
  if (said !== "exit 0") return [[form, "build", said]];
  const kalfa = join(out, "kalfa");
  const file = pin ? kalfa + ".js" : kalfa;
  const text = readFileSync(file, "utf8");
  const edits: Record<string, (text: string) => string> = {
    "no edit": (text) => text,
    "handler `second` taken out": (text) => text.replace(/,\s*second: \(\{ text[^\n]*\n(?:[^\n]*\n)*?\s*\}\)(?=\s*\})/u, ""),
    "handler `second` is 5": (text) => text.replace(/second: \(\{ text[^\n]*\n(?:[^\n]*\n)*?\s*\}\)(?=\s*\})/u, "second: 5"),
    "the body of `first` changed": (text) => text.replaceAll("handler first ", "another body "),
    "handler `third` put in": (text) => text.replace(/(\s)second: \(\{ text/u, "$1third: () => {}, second: ({ text"),
  };
  const rows: Array<ReadonlyArray<string>> = [];
  for (const [what, edit] of Object.entries(edits)) {
    const next = edit(text);
    if (what !== "no edit" && next === text) throw new Error("no such text: " + what);
    writeFileSync(file, next);
    rows.push([form, "built file" + (pin ? ", its bytes pinned" : "") + ": " + what, await run([kalfa])]);
    if (pin && what !== "no edit") {
      // Somebody who edits the bundle can edit the small file that holds its hash too.
      const launcher = readFileSync(kalfa, "utf8");
      writeFileSync(kalfa, launcher.replace(/"[0-9a-f]{64}"/u, JSON.stringify(createHash("sha256").update(next).digest("hex"))));
      rows.push([form, "built file, and the pinned hash with it: " + what, await run([kalfa])]);
      writeFileSync(kalfa, launcher);
    }
  }
  return rows;
};

/** A pack loaded from its source: compiled (and checked), then edited, then loaded. */
const sourced = async (form: Form, what: string, env: Record<string, string>) => {
  const pack = "src" + form + what.replaceAll(/\W/gu, "");
  write(pack, form);
  const script = join(folder, pack + ".ts");
  writeFileSync(
    script,
    `import { readFileSync, writeFileSync } from "node:fs";
import { Journal, Program } from "@kalfa/program";
import { Cause, Effect, Exit, Redacted, Stream } from "effect";
import { compilePack, loadPack } from ${JSON.stringify(join(root, "kalfa/os/src/build-api.ts"))};
import { closeCheckers, prove } from ${JSON.stringify(join(root, "kalfa/os/src/build-check.ts"))};
import { installed } from ${JSON.stringify(join(root, "kalfa/os/src/Pack.ts"))};
import { services } from ${JSON.stringify(join(root, "kalfa/os/src/build-proof.ts"))};
import { Ask, ask } from "./shared.ts";
void Program;
${tell()}
const file = ${JSON.stringify(join(folder, pack, "demo.fab.ts"))};
const edit = () => writeFileSync(file, readFileSync(file, "utf8")${what === "body" ? `.replace("handler first ", "another body ")` : `.replace(/^second: .*$/mu, "")`});
${what === "stale" ? "// The check ran on the old text, and its answer was kept.\nawait Effect.runPromiseExit(prove(file, new Map()));\nedit();" : ""}
const compiled: any = await Effect.runPromiseExit(compilePack(new URL("./${pack}/", import.meta.url), "node26").pipe(Effect.provide(services)));
${what === "edited" || what === "body" ? "edit();" : ""}
if (Exit.isFailure(compiled)) console.log("refused at the build: " + (Redacted.value((Cause.squash(compiled.cause) as any).cause) as any)?.message);
else await tell(loadPack(compiled.value).pipe(Effect.provide(services)));
closeCheckers();
`,
  );
  return [[form, "source: " + { edited: "edited between the check and the load", body: "the body of `first` changed between the check and the load", stale: "edited after the check, before the build", whole: "no edit", unchecked: "never checked" }[what] + ("PROBE_NO_HOOK" in env ? ", no look at the loaded bytes" : ""), await run([script], env)]];
};
const rows = (
  await Promise.all([
    built("today"),
    built("setup"),
    built("setup", true),
    (async () => [
      ...(await sourced("setup", "whole", {})),
      ...(await sourced("today", "edited", { PROBE_NO_HOOK: "1" })),
      ...(await sourced("setup", "edited", { PROBE_NO_HOOK: "1" })),
      ...(await sourced("setup", "edited", {})),
      ...(await sourced("today", "body", {})),
      ...(await sourced("setup", "body", {})),
      ...(await sourced("setup", "stale", {})),
      ...(await sourced("setup", "unchecked", { PROBE_NO_CHECK: "1" })),
    ])(),
  ])
).flat();
for (const [form, what, said] of rows) console.log(`${form} | ${what}\n    ${said}`);
