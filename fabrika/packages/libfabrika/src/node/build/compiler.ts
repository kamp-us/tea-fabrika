/**
 * The React Compiler's one compile step, and what it reported.
 *
 * `compile` is what the build calls on every `.tsx` file (`build.ts`). It answers the compiled code and each
 * diagnostic the Compiler reported while compiling, and the build fails on any (ticket 3455): the Compiler's own
 * `reportDiagnostics` output and nothing on top. A function the Compiler skipped, a purity finding such as a clock read
 * in render, and a finding inside a function with `"use no memo"` all fail alike. There is no way out and no setting to
 * loosen it. oxlint's `react` rules report the same findings while a file is written (`@kalfa/quality/oxlint/react`).
 */
import * as Function from "effect/Function";
import * as Str from "effect/String";
import { type OxcError, transformSync } from "oxc-transform-react";

/**
 * One diagnostic the Compiler reported in a file: its line, counted from 1, and its reason in the Compiler's words.
 *
 * @category models
 */
export interface Finding {
  readonly line: number;
  readonly reason: string;
}

/**
 * The compiled code of one file, and every diagnostic the Compiler reported while compiling it.
 *
 * @category models
 */
export interface Compiled {
  readonly code: string;
  readonly findings: ReadonlyArray<Finding>;
}

const lineAt = (text: string, at: number) =>
  Function.pipe(text, Str.slice(0, at), Str.split("\n")).length;

/** oxc-transform-react reports UTF-8 byte offsets; JavaScript strings count UTF-16 units. */
const utf16 = (text: string, byte: number) =>
  Buffer.from(text).subarray(0, byte).toString("utf8").length;

const lineOf = (text: string, e: OxcError) => {
  const label = e.labels[0];

  return lineAt(text, label === undefined ? 0 : utf16(text, label.start));
};

/**
 * Compiles one `.tsx` file with oxc's Rust port of the React Compiler, and answers the code with what the Compiler
 * reported.
 *
 * **Details**
 *
 * It does not throw on a function it cannot compile: it leaves that function as it was and reports why. It reports
 * impure calls in render too.
 *
 * @category constructors
 */
export const compile = (file: string, text: string): Compiled => {
  const out = transformSync(file, text, {
    jsx: { runtime: "automatic" },
    reactCompiler: {
      panicThreshold: "none",
      reportDiagnostics: true,
      environment: { validateNoImpureFunctionsInRender: true },
    },
  });

  return {
    code: out.code,
    findings: out.errors.map((e) => ({ line: lineOf(text, e), reason: e.message })),
  };
};
