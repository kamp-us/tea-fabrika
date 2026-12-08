// PROTOTYPE, throwaway, never merged. A program's published declaration: the one thing a friend needs to route to it,
// whatever language it is written in. Plain JSON: its name, who publishes it, its version, and JSON Schema for its
// args, each input and each answer. No code to import. An Effect program makes one with `publish`; a Python program
// writes the same JSON by hand or from pydantic.
//
// Outputs are listed case by case, never as one union, so no language has to agree on how a union is tagged.
// `answers` lists which cases are answers; the other cases are progress, which no route takes.
import { Schema } from "effect";
import type * as Program from "../variant-a-program.ts";
import { type Document, type Field, type JsonSchema, payload, read, type Ty, unreadable } from "./ty.ts";

export interface Published {
  readonly program: string;
  readonly by: string;
  readonly version: string;
  readonly host: string;
  readonly args: Document;
  readonly inputs: Readonly<Record<string, Document>>;
  readonly outputs: Readonly<
    Record<
      string,
      {
        readonly cases: Readonly<Record<string, Document>>;
        /** Which cases are answers. Left out, a reader may fall back to `start` (rule a) or call every case one. */
        readonly answers?: ReadonlyArray<string>;
        /** The case the output starts in: progress, by rule a. JSON Schema's `default` says the same. */
        readonly start?: string;
      }
    >
  >;
}

/** Every step answers these too, whatever its program: the runtime sends them. */
export const RESERVED: Readonly<Record<string, Ty>> = {
  error: { k: "object", closed: false, fields: { message: { ty: { k: "string" }, optional: false } } },
  timeout: { k: "object", closed: false, fields: { after: { ty: { k: "string", meaning: "duration" }, optional: false } } },
  limit: {
    k: "object",
    closed: false,
    fields: { route: { ty: { k: "string" }, optional: false }, count: { ty: { k: "number", integer: true }, optional: false } },
  },
};

/** How a reader decides which cases are answers. */
export type AnswerRule = "listed" | "start" | "every";

export interface Loaded {
  readonly pub: Published;
  readonly args: Readonly<Record<string, Field>>;
  readonly inputs: Readonly<Record<string, Ty>>;
  /** Each answer by case name: its output field and its payload. Reserved answers are in here too. */
  readonly answers: Readonly<Record<string, { readonly field: string; readonly ty: Ty }>>;
  readonly progress: ReadonlyArray<string>;
  /** What is wrong with the declaration itself. */
  readonly problems: ReadonlyArray<{ readonly code: string; readonly message: string }>;
  /** For a TypeScript program: its real input schemas, so a test can decode with Effect's own decoder. */
  readonly effectInputs?: Readonly<Record<string, Schema.Top>>;
}

export const load = (pub: Published, rule: AnswerRule = "listed", effectInputs?: Loaded["effectInputs"]): Loaded => {
  const problems: Array<{ code: string; message: string }> = [];
  const args = read(pub.args);
  const inputs: Record<string, Ty> = {};
  for (const [name, doc] of Object.entries(pub.inputs)) {
    inputs[name] = payload(read(doc));
    for (const u of unreadable(inputs[name]!)) {
      problems.push({ code: "program/unreadable", message: `${pub.program}'s input ${name}: ${u.path || "the whole"} is ${u.why}` });
    }
  }
  const answers: Record<string, { field: string; ty: Ty }> = {};
  const progress: Array<string> = [];
  for (const [field, out] of Object.entries(pub.outputs)) {
    const listed =
      rule === "listed" && out.answers
        ? new Set(out.answers)
        : rule !== "every" && out.start !== undefined
          ? new Set(Object.keys(out.cases).filter((c) => c !== out.start))
          : new Set(Object.keys(out.cases));
    for (const [kase, doc] of Object.entries(out.cases)) {
      if (kase in RESERVED) {
        problems.push({
          code: "program/reserved-answer",
          message: `${pub.program} names an answer \`${kase}\`, which every step already answers; pick another name`,
        });
        continue;
      }
      if (kase in answers) {
        problems.push({ code: "program/answer-twice", message: `${pub.program} has two answers named \`${kase}\`` });
        continue;
      }
      if (!listed.has(kase)) {
        progress.push(kase);
        continue;
      }
      answers[kase] = { field, ty: payload(read(doc)) };
    }
  }
  for (const [kase, ty] of Object.entries(RESERVED)) answers[kase] = { field: "run", ty };
  return {
    pub,
    args: args.k === "object" ? args.fields : {},
    inputs,
    answers,
    progress,
    problems,
    ...(effectInputs ? { effectInputs } : {}),
  };
};

// ── from an Effect program ─────────────────────────────────────────────────

const doc = (schema: Schema.Top): Document => {
  const d = Schema.toJsonSchemaDocument(schema as any);
  return { schema: d.schema as JsonSchema, defs: (d.definitions ?? {}) as Record<string, JsonSchema> };
};

/** An Effect program's declaration as JSON: each input, each case of each union output, and the start case. */
export const publish = (
  decl: Program.Any,
  meta: { readonly by: string; readonly version: string; readonly answers?: Readonly<Record<string, ReadonlyArray<string>>> },
): { readonly pub: Published; readonly effectInputs: Readonly<Record<string, Schema.Top>> } => {
  const outputs: Record<string, Published["outputs"][string]> = {};
  for (const [field, schema] of Object.entries(decl.schemas.outputs)) {
    const cases = (schema as any).cases as Record<string, Schema.Top> | undefined;
    if (cases === undefined) continue; // a plain State (a count, a list): not an answer
    const start = (decl.outputs as Record<string, any>)[field]?.defaultValue?.()?._tag as string | undefined;
    const answers = meta.answers?.[field];
    outputs[field] = {
      cases: Object.fromEntries(Object.entries(cases).map(([k, s]) => [k, doc(s)])),
      ...(answers ? { answers } : start !== undefined ? { answers: Object.keys(cases).filter((c) => c !== start) } : {}),
      ...(start !== undefined ? { start } : {}),
    };
  }
  return {
    pub: {
      program: decl.name,
      by: meta.by,
      version: meta.version,
      host: "typescript",
      args: doc(decl.schemas.args),
      inputs: Object.fromEntries(Object.entries(decl.schemas.inputs).map(([k, s]) => [k, doc(s)])),
      outputs,
    },
    effectInputs: decl.schemas.inputs,
  };
};
