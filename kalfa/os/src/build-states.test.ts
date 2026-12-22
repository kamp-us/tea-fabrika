import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema } from "effect";

import { native } from "./build-pack.ts";
import { scan } from "./build-states.ts";
import { depth, word } from "./build.test-support.ts";
import { lookup, remember } from "./BuiltProof.ts";
import { source, version } from "./Pack.test-support.ts";

it.prop(
  "U2b only distinct direct declarations from the same entry can cover saved keys",
  { key: word },
  ({ key }) => {
    const file = "counter.fab.ts";
    const make = 'State.make("' + key + '", {schema: Reading, defaultValue: start})';
    const good = `import { Program, State } from "@kalfa/program";
      const { DateTime, Duration, Schema } = Program;
      type Elapsed = Program.Duration.Duration;
      export const Reading = Program.Schema.Int;
      const a = ${make};
      const b = State.make("hidden", {defaultValue:start, schema:Reading});
      export const declaration = Program.make("counter", spec);
      export const implementation = Program.implement(declaration, {inputs:{add:()=>a}, outputs:()=>a});`;
    expect(scan(file, good)).toEqual(
      new Map([
        [key, "Reading"],
        ["hidden", "Reading"],
      ]),
    );
    for (const bad of [
      good.replace("State }", "State as Other }"),
      good.replaceAll("State.make", "State?.make"),
      good.replace(make, make.replace(".make", '["make"]')),
      good.replace(make, "()=>" + make),
      good.replace(make, make.replace("schema:", "...fields, schema:")),
      good.replace(make, make.replace("schema:", '["schema"]:')),
      good.replace(make, make.replace("schema: Reading", "get schema(){return Reading}")),
      good.replace(make, make.replace('"' + key + '"', "key")),
      good.replace("export const Reading", "const Reading"),
      good.replace("implement(declaration", "implement(other"),
      good.replace("add:()=>a", "add:()=>" + make),
      ...[
        "const alias = State;",
        'export const other = Program.make("other", spec);',
        "const second = () => Program.implement(declaration, {});",
        'const indirect = Program["make"];',
        'const P=Program; const copy=P.make("copy", spec);',
        'const { make }=Program; const copy=make("copy", spec);',
        'const { make:create }=Program; const copy=create("copy", spec);',
        'const { ["make"]:create }=Program; const copy=create("copy", spec);',
        'const { ...P }=Program; const copy=P.make("copy", spec);',
        'const copy=(({make})=>make("copy",spec))(Program);',
        'const copy=({...Program}).make("copy",spec);',
        'const copy=Program!.make("copy",spec);',
        'const copy=(Program as typeof Program).make("copy",spec);',
        'const copy=(0,Program).make("copy",spec);',
        "const { implement }=Program; const copy=implement(declaration, {});",
        "const alias=Program; const copy=alias.implement(declaration, {});",
        "function shadow(State){return State;}",
        "export * from './other.ts';",
        "export { State } from '@kalfa/program';",
        "import * as other from '@kalfa/program';",
        "import { Extra } from './other.ts';",
        "const later=()=>import('./other.ts');",
        "const load=()=>require('other');",
      ].map((text) => good + text),
    ])
      expect(scan(file, bad), bad).toBeUndefined();
    for (const both of [true, false]) {
      const decoy =
        good +
        "export const Negative = Program.Schema.Int.check(Program.Schema.isLessThan(0));const second=" +
        make.replace("Reading", "Negative") +
        ";";
      const input = decoy.replace("add:()=>a", "add:()=>second");
      expect(
        scan(file, both ? input.replace("outputs:()=>a", "outputs:()=>second") : input),
      ).toBeUndefined();
    }
  },
  depth,
);

it.effect.prop(
  "U2b proof stays with the exact load, pair, registration and supervised program",
  { key: word },
  ({ key }) =>
    Effect.gen(function* () {
      const pair = { ...source("counter", key, []), version: version(1) };
      const path = "/etc/counter";
      const load = Effect.succeed(pair);
      const read = new Map([[key, Schema.Int]]);
      remember(load, pair, read);
      const supervise = Effect.fnUntraced(function* (input: Effect.Effect<typeof pair>) {
        const file = yield* native(path, "counter", { path, version: pair.version, load: input });
        return (yield* file.load!).supervise({ restart: ProcessLedger.restartAfter([]) });
      });
      const program = yield* supervise(load);
      expect(lookup(program, path, pair.version)?.(key) === Schema.Int).toBe(true);
      expect(lookup({ ...program }, path, pair.version)).toBeUndefined();
      expect(lookup(program, path, version(2))).toBeUndefined();
      expect(lookup(program, "/bin/counter", pair.version)).toBeUndefined();
      const copy = Effect.succeed({ ...pair, read });
      expect(lookup(yield* supervise(copy), path, pair.version)).toBeUndefined();
      const other = { ...source("counter", key, []), version: pair.version };
      for (const different of [
        { ...other, declaration: pair.declaration },
        { ...other, implementation: pair.implementation },
        { ...pair, version: version(2) },
      ]) {
        const changed = Effect.succeed(pair);
        remember(changed, different, read);
        expect(lookup(yield* supervise(changed), path, pair.version)).toBeUndefined();
      }
      let attempts = 0;
      const replaced = Effect.sync(() => (++attempts === 1 ? pair : other));
      remember(replaced, pair, read);
      expect((yield* Effect.flip(supervise(replaced))).reason).toBe("mismatch");
    }),
  depth,
);
