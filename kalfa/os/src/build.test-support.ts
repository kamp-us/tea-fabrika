import { NodeServices } from "@effect/platform-node";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { Digest } from "effect/crypto";

export const services = Layer.merge(NodeServices.layer, Digest.layerWebCrypto);
export const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } };
export const number = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 })),
);
export const word = number.pipe(Arbitrary.map((value) => `word${value}`));
export const packageJson = (name: string, version: string, extra = {}) =>
  JSON.stringify({ name, version, type: "module", ...extra });

export const checkout = Effect.fnUntraced(function* (label: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: `t3806-${label}-` });
  const file = (...parts: ReadonlyArray<string>) => path.join(root, ...parts);
  const write = Effect.fnUntraced(function* (name: string, source: string) {
    yield* fs.makeDirectory(path.dirname(file(name)), { recursive: true });
    yield* fs.writeFileString(file(name), source);
  });
  yield* write("package.json", packageJson("programs", "1.0.0"));
  return { file, fs, write, path };
});

export const entry = (declaration: string, implementation: string) =>
  `export const declaration = ${declaration};\nexport const implementation = ${implementation};\n`;

export const fixture = {
  "ci.ts": `import { direct } from "./direct.ts";${entry('"ci"', "() => [direct(), 0]")}`,
  "review.ts": `import { shared } from "./shared.ts";${entry('"review"', "() => shared()")}`,
  "decide.ts": entry('"decide"', '() => "decide"'),
  "direct.ts": [
    'import { left } from "./left.ts";',
    'import { right } from "./right.ts";',
    "export const direct = () => [left(), right(), 0];",
  ].join("\n"),
  "left.ts": 'export { shared as left } from "./shared.ts";\nexport { unused } from "./unused.ts";',
  "right.ts": 'export { shared as right } from "./shared.ts";',
  "shared.ts": 'import { cycle } from "./cycle.ts";\nexport const shared = () => ["a", cycle()];',
  "cycle.ts": 'import { shared } from "./shared.ts";\nexport const cycle = () => shared;',
  "unused.ts": 'export const unused = "outside";',
};

export const bindingSource = `
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

export { Program };
export let calls = 0;
const spec = {
  args: {},
  inputs: { check: Schema.Int.annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
const record = () => { calls++; return Effect.void; };
const handlers = { init: record, inputs: { check: record } };
export const declaration = Program.make("ci", spec);
export const implementation = Program.implement(declaration, handlers);
export const other = Program.implement(Program.make("review", spec), handlers);
`;
