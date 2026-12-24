// Throwaway. The pinned cases of ticket 4078 (V2 to V4, N1 to N8), each as one small program. V1 is the three real programs: see trace.ts.
// `want` is what the pinned case asks. `extra` marks a case that is ours, beyond the pinned ones.
export interface Case {
  readonly id: string;
  readonly what: string;
  readonly want: "accepted" | "refused";
  /** What stands in the file after the declaration. */
  readonly code: string;
  /** The declaration, when it is not the usual one. */
  readonly declaration?: string;
  /** Other files of the pack. */
  readonly beside?: Readonly<Record<string, string>>;
  readonly top?: string;
}

export const make = (name: string, inputs = "first: Text, second: Text", outputs = "") =>
  `Program.make("${name}", { args: {}, inputs: { ${inputs} }, events: {}, outputs: { ${outputs} }, startup: { actions: [] }, needs: [{ service: Ask, contract: ask }] })`;

export const head = `import { Program, State } from "@kalfa/program";
import { Ask, ask, note, Text } from "../shared.ts";
void State;
`;
export const shared = `import { Program } from "@kalfa/program";
const { Schema } = Program;
/** Counts every call of the author's code. */
export const note = (what: string) => {
  (globalThis as unknown as { calls: Array<string> }).calls.push(what);
};
export const Text = Schema.Struct({ text: Schema.String }).annotate({ actions: [] });
export const ask = { role: "host", path: [], operation: "ask", version: "1", input: Schema.String, answer: Schema.String, events: {} } as const;
export class Ask extends Program.Service<Ask, Program.Provider<typeof ask>>()("probe/Ask") {}
export class Secret extends Program.Service<Secret, { readonly read: Program.Effect<string> }>()("probe/Secret") {}
export const imported = ({ text }: { readonly text: string }) => Program.gen(function* () { note("handler imported " + text); });
`;
/** One handler that notes its call. */
const h = (name: string) =>
  `({ text }) => Program.gen(function* () { note("handler ${name} " + text); })`;
const setup = (body: string) => `Program.gen(function* () {
    note("setup");
    ${body}
  })`;
const implement = (body: string, target = "declaration") =>
  `export const implementation = Program.implement(${target}, ${setup(body)});`;
const both = `first: ${h("first")}, second: ${h("second")}`;
const good = `return declaration.of({ ${both} });`;
const other = `const other = ${make("other")};\n`;

export const cases: ReadonlyArray<Case> = [
  { id: "v2_apart", what: "setup written apart", want: "accepted", code: `const setup = ${setup(good)};\nexport const implementation = Program.implement(declaration, setup);` },
  { id: "v2_named", what: "handlers written apart, as consts and a function", want: "accepted", code: implement(`const first = ${h("first").replace("({ text })", "({ text }: { readonly text: string })")};\n    return declaration.of({ first, second });`) + `\nfunction second({ text }: { readonly text: string }) { return Program.gen(function* () { note("handler second " + text); }); }` },
  { id: "v3_shared", what: "two handlers, one private closure with its own state", want: "accepted", code: implement(`let count = 0;\n    const shared = ({ text }: { readonly text: string }) => Program.gen(function* () { count += 1; note("handler shared " + text + " " + count); });\n    return declaration.of({ first: shared, second: shared });`) },
  { id: "v4_outputs", what: "an input named `outputs`, and real outputs", want: "accepted", declaration: make("demo", "outputs: Text, second: Text", "seen: Program.Schema.String"), code: `const seen = State.make("seen", { schema: Program.Schema.String, defaultValue: () => "" });
export const implementation = Program.implement(declaration, ${setup(`return declaration.of({ outputs: ({ text }) => Program.gen(function* () { note("handler outputs " + text); yield* seen.set(text); }), second: ${h("second")} });`)}, { outputs: () => Program.gen(function* () { return { seen: yield* seen }; }) });` },
  { id: "v4_words", what: "inputs named `init`, `inputs` and `of`", want: "accepted", declaration: make("demo", "init: Text, inputs: Text, of: Text"), code: implement(`return declaration.of({ init: ${h("init")}, inputs: ${h("inputs")}, of: ${h("of")} });`) },

  { id: "n1_missing", what: "a handler is missing", want: "refused", code: implement(`return declaration.of({ first: ${h("first")} });`) },
  { id: "n2_extra", what: "one handler too many", want: "refused", code: implement(`return declaration.of({ ${both}, third: ${h("third")} });`) },
  { id: "n3_number", what: "a handler is a number", want: "refused", code: implement(`return declaration.of({ first: ${h("first")}, second: 5 });`) },
  { id: "n3_cast", what: "a number, called a function by a cast", want: "refused", code: implement(`return declaration.of({ first: ${h("first")}, second: 5 as never });`) },
  { id: "n3_let", what: "a `let` that is set to nothing later", want: "refused", code: implement(`let second = ${h("second").replace("({ text })", "({ text }: { readonly text: string })")};\n    second = undefined as never;\n    return declaration.of({ first: ${h("first")}, second });`) },
  { id: "n3_call", what: "a handler that a call gives back", want: "refused", code: implement(`const find = () => undefined as unknown as ({ text }: { readonly text: string }) => Program.Effect<void>;\n    return declaration.of({ first: ${h("first")}, second: find() });`) },
  { id: "n3_generator", what: "a bare generator function", want: "refused", code: implement(`return declaration.of({ first: ${h("first")}, second: function* () { note("handler second"); } as never });`) },
  { id: "n3_written", what: "a `function` whose name is given 5", want: "refused", code: implement(`return declaration.of({ first: ${h("first")}, second });`) + `\nfunction second({ text }: { readonly text: string }) { return Program.gen(function* () { note("handler second " + text); }); }\n// @ts-expect-error a function name is no variable\nsecond = 5;` },
  { id: "n3_case", what: "a const in a `case` that never ran", want: "refused", code: implement(`switch (String(declaration.name)) {\n      case "x":\n        const later = ${h("second").replace("({ text })", "({ text }: { readonly text: string })")};\n        void later;\n    }\n    const first = ${h("first").replace("({ text })", "({ text }: { readonly text: string })")};\n    switch (String(declaration.name)) {\n      case "x":\n        const second = first;\n        void second;\n      default:\n        // @ts-ignore\n        if (first) return declaration.of({ first, second });\n    }\n    return declaration.of({ first, second: first });`) },
  { id: "n3_before", what: "a const read above its line", want: "refused", code: implement(`if (String(declaration.name) !== "") {\n      // @ts-ignore\n      return declaration.of({ first: ${h("first")}, second });\n    }\n    const second = ${h("second").replace("({ text })", "({ text }: { readonly text: string })")};\n    return declaration.of({ first: second, second });`) },
  { id: "n3_early", what: "code after the last `return`", want: "refused", code: implement(`return declaration.of({ first: ${h("first")}, second: () => later({ text: "" }), });\n    const later = ${h("second").replace("({ text })", "({ text }: { readonly text: string })")};`).replace("second: () => later({ text: \"\" }),", "// @ts-ignore\n      second: later") },
  { id: "n3_getter", what: "a getter", want: "refused", code: implement(`return declaration.of({ first: ${h("first")}, get second() { note("getter"); return ${h("second").replace("({ text })", "({ text }: { readonly text: string })")}; } });`) },

  { id: "n4_ok", what: "two paths, both with a whole table", want: "accepted", code: implement(`const odd = String(declaration.name).length % 2 === 1;\n    if (odd) return declaration.of({ ${both} });\n    ${good}`) },
  { id: "n4_second", what: "the second path has a handler less", want: "refused", code: implement(`const odd = String(declaration.name).length % 2 === 1;\n    if (odd) return declaration.of({ ${both} });\n    return declaration.of({ first: ${h("first")} } as never);`) },
  { id: "n4_ternary", what: "one `return` that picks a table", want: "refused", code: implement(`const odd = String(declaration.name).length % 2 === 1;\n    return odd ? declaration.of({ ${both} }) : declaration.of({ ${both} });`) },
  { id: "n4_falls", what: "a path that ends with no table", want: "refused", code: implement(`const odd = String(declaration.name).length % 2 === 1;\n    if (odd) return declaration.of({ ${both} });\n    return undefined as never;`) },
  { id: "n4_const", what: "the table kept in a const first", want: "refused", code: implement(`const table = declaration.of({ ${both} });\n    return table;`) },
  { id: "n4_pipe", what: "another table put in after the setup", want: "refused", top: `import { Effect } from "effect";\n`, code: `const good = ${setup(good)};\nexport const implementation = Program.implement(declaration, good.pipe(Effect.map(() => ({}) as never)));` },

  { id: "n5_spread", what: "a spread of handlers", want: "refused", code: implement(`const all = { ${both.replaceAll("({ text })", "({ text }: { readonly text: string })")} };\n    return declaration.of({ ...all });`) },
  { id: "n5_computed", what: "a computed handler name", want: "refused", code: implement(`const name = "second" as const;\n    return declaration.of({ first: ${h("first")}, [name]: ${h("second").replace("({ text })", "({ text }: { readonly text: string })")} });`) },
  { id: "n5_lying", what: "a computed name whose type is not its value", want: "refused", code: implement(`const name = "wrong" as string as "second";\n    return declaration.of({ first: ${h("first")}, [name]: ${h("second").replace("({ text })", "({ text }: { readonly text: string })")} });`) },
  { id: "n5_literal", what: "a name in brackets, written in place", want: "accepted", code: implement(`return declaration.of({ first: ${h("first")}, ["second"]: ${h("second")} });`) },
  { id: "n5_proto", what: "`__proto__` as a handler name", want: "refused", code: implement(`return declaration.of({ ${both}, __proto__: { second: 5 } } as never);`) },
  { id: "n5_twice", what: "the same name twice, the second one a number", want: "refused", code: implement(`return declaration.of({ ${both},\n      // @ts-ignore\n      second: 5 });`) },

  { id: "n6_other", what: "the table of another declaration, same names", want: "refused", code: other + implement(`return other.of({ ${both} }) as never;`) },
  { id: "n6_same", what: "another declaration with the same name too", want: "refused", code: other.replace('"other"', '"demo"') + implement(`return other.of({ ${both} });`) },
  { id: "n6_target", what: "`implement` for another declaration than the one exported", want: "refused", code: other + `export const implementation = Program.implement(other, ${setup(`return other.of({ ${both} });`)});` },
  { id: "n6_hidden", what: "a private `declaration` that hides the exported one", want: "refused", code: other + implement(`const declaration = other;\n    return declaration.of({ ${both} }) as never;`) },
  { id: "n6_alias", what: "an alias of the declaration", want: "accepted", code: `const alias = declaration;\n` + implement(`const mine = alias;\n    return mine.of({ ${both} });`, "alias") },
  { id: "n6_reexport", what: "a declaration that another file of the pack exports", want: "accepted", declaration: "", beside: { "decl.ts": `import { Program } from "@kalfa/program";\nimport { Ask, ask, Text } from "../shared.ts";\nconst made = ${make("demo")};\nexport { made as demo };\n` }, code: `import { demo } from "./decl.ts";\nexport { demo as declaration } from "./decl.ts";\n` + implement(`return demo.of({ ${both} });`, "demo") },

  { id: "n7_handler", what: "a handler uses a service that `needs` does not list", want: "refused", top: `import { Secret } from "../shared.ts";\n`, code: implement(`return declaration.of({ first: ${h("first")},\n      // @ts-ignore\n      second: () => Program.gen(function* () { note("handler second"); note(yield* (yield* Secret).read); }) });`) },
  { id: "n7_setup", what: "setup itself uses such a service", want: "refused", top: `import { Secret } from "../shared.ts";\n`, code: `// @ts-ignore\n` + implement(`const secret = yield* Secret;\n    void secret;\n    ${good}`) },
  { id: "n7_any", what: "the same, hidden behind `any`", want: "refused", top: `import { Secret } from "../shared.ts";\n`, code: implement(`return declaration.of({ first: ${h("first")}, second: () => Program.gen(function* () { note("handler second"); note(yield* (yield* (Secret as any)).read); }) });`) },
  { id: "n7_lie", what: "the same, hidden by a cast to a type that is not true", want: "refused", top: `import { Secret } from "../shared.ts";\n`, code: implement(`const secret = Secret as unknown as Program.Effect<{ readonly read: Program.Effect<string> }>;\n    return declaration.of({ first: ${h("first")}, second: () => Program.gen(function* () { note("handler second"); note(yield* (yield* secret).read); }) });`) },
  { id: "n7_ok", what: "setup and a handler use the listed service", want: "accepted", code: implement(`const host = yield* Ask;\n    return declaration.of({ first: ({ text }) => Program.gen(function* () { note("handler first " + (yield* host.call(text))); }), second: ${h("second")} });`) },

  { id: "n8_table", what: "a missing handler, the table cast to `any`", want: "refused", code: implement(`return declaration.of({ first: ${h("first").replace("({ text })", "({ text }: any)")} } as any);`) },
  { id: "n8_setup", what: "a missing handler, the setup cast to `any`", want: "refused", code: `export const implementation = Program.implement(declaration, ${setup(`return (declaration as any).of({ first: ${h("first").replace("({ text })", "({ text }: any)")} });`)} as any);` },
  { id: "n8_nocheck", what: "a missing handler, and the whole file not checked", want: "refused", top: "// @ts-nocheck\n", code: implement(`return declaration.of({ first: ${h("first")} });`) },
  { id: "n8_program", what: "`Program` itself cast to `any`", want: "refused", code: `export const implementation = (Program as any).implement(declaration, ${setup(good)});` },
  { id: "n8_lookalike", what: "an own `implement` and `of` that only look right", want: "refused", code: `const Fake = { implement: (_: unknown, setup: unknown) => Program.implement(declaration, setup as never) };\nexport const implementation = Fake.implement(declaration, ${setup(good)});` },
  { id: "n8_declared", what: "a declaration whose type names fewer inputs than it has", want: "refused", declaration: make("demo", "...({ first: Text, second: Text, third: Text } as { first: typeof Text; second: typeof Text })").replace("inputs: { ...", "inputs: { ..."), code: implement(good) },

  { id: "x_imported", what: "a handler from another file of the pack", want: "accepted", top: `import { imported } from "../shared.ts";\n`, code: implement(`return declaration.of({ first: imported, second: ${h("second")} });`) },
  { id: "x_method", what: "a handler written as a method", want: "accepted", code: implement(`return declaration.of({ first: ${h("first")}, second({ text }) { return Program.gen(function* () { note("handler second " + text); }); } });`) },
  { id: "x_curried", what: "a right handler that a call gives back", want: "accepted", code: implement(`const on = (name: string) => ({ text }: { readonly text: string }) => Program.gen(function* () { note("handler " + name + " " + text); });\n    return declaration.of({ first: on("first"), second: on("second") });`) },
];

const today = (inputs: string, target = "declaration") =>
  `export const implementation = Program.implement(${target}, { inputs: { ${inputs} } } as never);`;
/** The same faults in today's shape, for the control on the untouched checkout. */
export const controls: ReadonlyArray<Case> = [
  { id: "c_v2", what: "today's shape, all right", want: "accepted", code: `export const implementation = Program.implement(declaration, { inputs: { ${both} } });` },
  { id: "c_v4", what: "an input named `outputs`, and real outputs", want: "accepted", declaration: make("demo", "outputs: Text, second: Text", "seen: Program.Schema.String"), code: `const seen = State.make("seen", { schema: Program.Schema.String, defaultValue: () => "" });
export const implementation = Program.implement(declaration, { inputs: { outputs: ({ text }) => Program.gen(function* () { note("handler outputs " + text); yield* seen.set(text); }), second: ${h("second")} }, outputs: () => Program.gen(function* () { return { seen: yield* seen }; }) });` },
  { id: "c_n1", what: "a handler is missing", want: "refused", code: today(`first: ${h("first")}`) },
  { id: "c_n2", what: "one handler too many", want: "refused", code: today(`${both}, third: ${h("third")}`) },
  { id: "c_n3", what: "a handler is a number", want: "refused", code: today(`first: ${h("first")}, second: 5`) },
  { id: "c_n3_call", what: "a handler that a call gives back, and it is nothing", want: "refused", code: `const find = () => undefined as never;\n` + today(`first: ${h("first")}, second: find()`) },
  { id: "c_n3_generator", what: "a bare generator function", want: "refused", code: today(`first: ${h("first")}, second: function* () { note("handler second"); }`) },
  { id: "c_n5", what: "a spread that takes a handler away", want: "refused", code: `const all: Record<string, unknown> = { first: ${h("first")}, second: undefined };\n` + today("...all") },
  { id: "c_n6", what: "`implement` for another declaration", want: "refused", code: other + today(both, "other") },
  { id: "c_n7", what: "a handler uses a service that `needs` does not list", want: "refused", top: `import { Secret } from "../shared.ts";\n`, code: today(`first: ${h("first")}, second: () => Program.gen(function* () { note("handler second"); note(yield* (yield* Secret).read); })`) },
  { id: "c_n7_lie", what: "the same, hidden by a cast to a type that is not true", want: "refused", top: `import { Secret } from "../shared.ts";\n`, code: `const secret = Secret as unknown as Program.Effect<{ readonly read: Program.Effect<string> }>;\nexport const implementation = Program.implement(declaration, { inputs: { first: ${h("first")}, second: () => Program.gen(function* () { note("handler second"); note(yield* (yield* secret).read); }) } });` },
  { id: "x_curried", what: "a right handler that a call gives back", want: "accepted", code: `const on = (name: string) => ({ text }: { readonly text: string }) => Program.gen(function* () { note("handler " + name + " " + text); });\nexport const implementation = Program.implement(declaration, { inputs: { first: on("first"), second: on("second") } });` },
];
