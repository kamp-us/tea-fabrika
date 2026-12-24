// Throwaway. N9 on the generated form, at the two doors where probe B failed. `node n9.ts <patched checkout>`
// Door 1: the real `build-mini.ts` makes a `kalfa` with its bytes pinned. Then somebody edits the bundle and the pinned hash.
// Door 2: a caller of `Program.bind` who writes the generated shape by hand.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { head, make, shared } from "../setup-probe-b/cases.ts";
import { Checker } from "../setup-probe-b/check.ts";
import { generated } from "./generate.ts";

const root = resolve(process.argv[2]!);
const here = join(root, "kalfa/program/prototype/setup-probe-c");
const folder = join(here, "out9");
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "shared.ts"), shared);
writeFileSync(
  join(folder, "tsconfig.json"),
  JSON.stringify({
    extends: "@kalfa/quality/tsconfig",
    compilerOptions: { erasableSyntaxOnly: true },
    include: ["**/*.ts"],
  }),
);

// ---- the author's program
const second = `    second: ({ text }) => Program.gen(function* () { yield* report("second " + text); }),\n`;
const author = `${head}
export const declaration = ${make("demo")};

export const implementation = Program.implement(declaration, Program.gen(function* () {
  note("setup");
  let count = 0;
  const report = (what: string) => Program.gen(function* () { count += 1; note("handler " + what + " " + count); });
  return declaration.of({
    first: ({ text }) => Program.gen(function* () { yield* report("first " + text); }),
${second}  });
}));
`;
const write = (pack: string, text: string) => {
  mkdirSync(join(folder, pack), { recursive: true });
  const file = join(folder, pack, "demo.fab.ts");
  writeFileSync(file, text);
  return file;
};
const good = write("good", author);
const bad = write("missing", author.replace(second, ""));
const checker = new Checker({
  root,
  config: join(folder, "tsconfig.json"),
  library: join(root, "kalfa/program/src/Program.ts"),
});
const answer = checker.check(good);
if (answer._tag !== "checked") throw new Error("the good program: " + answer._tag);
const from = author.indexOf("export const implementation");
console.log("THE AUTHOR WRITES\n" + author.slice(from));
const made = generated(answer);
console.log("THE BUILD MAKES\n" + made.slice(made.indexOf("export const implementation")));
const missing = checker.check(bad);
if (missing._tag !== "refused") throw new Error("the bad program: " + missing._tag);
console.log("THE CHECK ON THE FILE WITH NO `second`\n  " + missing.message);
console.log("TSC ON THE SAME FILE\n  " + checker.diagnostics(bad).join("\n  ") + "\n");
checker.close();

const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  new Promise<string>((done) => {
    const child = spawn(process.execPath, args, {
      cwd: join(root, "kalfa/os"),
      env: { ...process.env, ...env },
    });
    let said = "";
    child.stdout.on("data", (text) => (said += text));
    child.stderr.on("data", (text) => (said += text));
    child.on("close", (code) => done(said.trim() || "exit " + code));
  });

// ---- door 1
const entry = join(folder, "entry.ts");
const os = (file: string) => JSON.stringify(join(root, "kalfa/os/src", file));
writeFileSync(
  entry,
  `import { Journal } from "@kalfa/program";
import { Cause, Effect, Exit, Redacted, Stream } from "effect";
import { packs } from ${os("InstalledPacks.ts")};
import { assemble } from ${os("build-pack.ts")};
import { installed } from ${os("Pack.ts")};
import { services } from ${os("build-proof.ts")};
import { Ask, ask } from "./shared.ts";
const calls: Array<string> = [];
Object.assign(globalThis, { calls });
const [{ name, files }] = packs as any;
if (files.some((file: any) => "proof" in file)) throw new Error("a receipt is in the bundle");
const opened: any = await Effect.runPromiseExit(assemble(name, files).pipe(Effect.provide(services)) as any);
if (Exit.isFailure(opened)) {
  const error: any = Cause.squash(opened.cause);
  const inner: any = Redacted.isRedacted(error.cause) ? Redacted.value(error.cause) : error.cause;
  console.log("refused at opening (" + (inner?.path ? inner.reason + " " + inner.path.join(".") : inner?.message ?? error.message) + "), author's code run: " + calls.length);
} else {
  const before = calls.length;
  const room: any = [...installed(opened.value)!.values()].find((one) => one.size > 0);
  const { program }: any = await Effect.runPromise(room.get("demo").load);
  const end: any = await Effect.runPromiseExit(Stream.make({ _tag: "first", data: { text: "t" } }, { _tag: "second", data: { text: "t" } }).pipe(
    program(), Stream.runDrain, Effect.provide(Journal.layerMemory),
    Effect.provideService(Ask, { contract: ask, call: (text: string) => Effect.succeed(text) } as any)) as any);
  const died: any = Exit.isFailure(end) ? Cause.squash(end.cause) : undefined;
  console.log("ACCEPTED, author's code run before the start: " + before + ", then: " + calls.join(", ") + (died ? " | ended: " + (died.path ? died.reason + " " + died.path.join(".") : died.message) : ""));
}
`,
);
const build = (pack: string) =>
  run(
    [
      "src/build-mini.ts",
      join(folder, "dist" + pack),
      "--entry",
      entry,
      "--pack",
      join(folder, pack),
    ],
    { PROBE_PIN: "1" },
  );

const [refused, said, direct] = await Promise.all([
  build("missing"),
  build("good"),
  run([join(here, "direct.ts")]),
]);
console.log(
  "THE BUILD ON THE SAME FILE SAYS, IN ITS LAST LINES\n" +
    refused
      .split("\n")
      .filter((line) => !/^ +at /u.test(line))
      .join("\n") +
    "\n",
);
if (said !== "exit 0") throw new Error("the good program did not build: " + said);
const kalfa = join(folder, "distgood/kalfa");
const bundle = kalfa + ".js";
const text = readFileSync(bundle, "utf8");
const launcher = readFileSync(kalfa, "utf8");
/** The two places of a handler in the built file: its row in the visible table, and the author's own in setup. */
const row = /( +)"?second"?: \(data, made\) => made(?:\["second"\]|\.second)\(data\),?\n/u;
const inner = /( +)second: \(\{ text[^\n]*\n(?:\1 [^\n]*\n)*\1\}\),?\n/u;
for (const [name, at] of [
  ["the visible row", row],
  ["the handler in setup", inner],
] as const)
  if (text.match(new RegExp(at.source, "gu"))?.length !== 1)
    throw new Error("not found once: " + name);
const faults = {
  "`second` taken out": "",
  "`second` is 5": "$1second: 5,\n",
  "`third` put in": "$1third: () => {},\n$&",
};
const places: Record<string, ReadonlyArray<RegExp>> = {
  "only in the visible table": [row],
  "only in setup": [inner],
  "in both": [row, inner],
};
const show = (what: string, line: string) => console.log(`${what}\n    ${line}`);
console.log("DOOR 1. THE BUILT `kalfa`, BUNDLE AND PINNED HASH EDITED TOGETHER");
show("no edit", await run([kalfa]));
for (const [place, spots] of Object.entries(places))
  for (const [fault, next] of Object.entries(faults)) {
    const edited = spots.reduce((now, at) => now.replace(at, next), text);
    writeFileSync(bundle, edited);
    const hash = createHash("sha256").update(edited).digest("hex");
    writeFileSync(kalfa, launcher.replace(/"[0-9a-f]{64}"/u, JSON.stringify(hash)));
    show(`${fault}, ${place}`, await run([kalfa]));
  }

console.log("\nDOOR 2. A DIRECT `Program.bind`");
console.log(direct);
