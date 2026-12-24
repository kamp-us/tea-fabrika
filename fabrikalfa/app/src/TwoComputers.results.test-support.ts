// The results of the check on two computers: what each step came to, and the text that a person may paste anywhere.
import type { Reporter, TestCase, TestModule } from "vitest/node";

/** It was looked at, and what the step expects was not there. */
export class ProductWrong extends Error {
  override readonly name = "the product is wrong";
}
/** The check could not look, so it says nothing about the product. */
export class CheckStopped extends Error {
  override readonly name = "the check stopped";
}
/** An earlier step stopped the run. */
class NotRun extends Error {
  override readonly name = "not run";
}
export type Result = "passed" | "the product is wrong" | "the check stopped" | "not run";
/** What nobody thought of is a fault of the check: only a step that looked can say that the product is wrong. */
export const resultOf = (name: string | undefined): Result =>
  name === "the product is wrong" || name === "not run" ? name : "the check stopped";

/** The steps of one run, one after another. After the first that does not pass, or that never came back, no other starts. */
export const inTurn = () => {
  let open = true;
  return async <A>(body: () => Promise<A>): Promise<A> => {
    if (!open) throw new NotRun("An earlier step stopped the run.");
    open = false;
    const answer = await body();
    open = true;
    return answer;
  };
};

/** An address of any computer, also of one that nobody named: `ssh` and a program can say one that they looked up. */
const ADDRESS =
  "\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b|(?<![\\w:])(?:[0-9a-f]{1,4}:){1,7}(?::[0-9a-f]{1,4}){1,7}(?:%\\w+)?|(?<![\\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}";
/** Takes the names of the real computers and people out of a text. Upper and lower case are one name, as in an address. */
export type Names = Readonly<Record<string, readonly string[]>>;
export const masked = (text: string, names: Names) => {
  const all = Object.entries(names)
    .flatMap(([label, values]) => values.map((value) => [value, label] as const))
    .filter(([value]) => value)
    .sort(([one], [other]) => other.length - one.length);
  // One pass, the longest first: a name inside another one, or inside a label, is not read twice.
  const known = all.map(([value]) => value.replaceAll(/[$()*+.?[\\\]^{|}]/gu, "\\$&"));
  const any = new RegExp([...known, ADDRESS.slice(0, 0) + "$^"].join("|"), "giu");
  const labelOf = (found: string) =>
    all.find(([value]) => value.toLowerCase() === found.toLowerCase())?.[1] ?? "address";
  return text.replace(any, (found) => `<${labelOf(found)}>`);
};

/** Two lists of names as one. */
export const joined = (one: Names, other: Names): Names =>
  Object.fromEntries(
    [...new Set([...Object.keys(one), ...Object.keys(other)])].map((label) => [
      label,
      [...(one[label] ?? []), ...(other[label] ?? [])],
    ]),
  );

/** The same error, masked. Any other error is one of the check. */
export const tellable = (error: unknown, names: Names) => {
  const text = masked(error instanceof Error ? error.message : String(error), names);
  if (error instanceof NotRun) return new NotRun(text);
  return error instanceof ProductWrong ? new ProductWrong(text) : new CheckStopped(text);
};

/** The last line of a run, made to be pasted. */
export const lastLine = (commit: string, results: readonly Result[]) => {
  const count = (one: Result) => results.filter((result) => result === one).length;
  const stopped = count("the check stopped");
  return [
    "installed check",
    commit,
    `${count("passed")} passed`,
    `${count("the product is wrong")} wrong`,
    `${count("not run")} not run`,
    stopped ? `the check stopped in ${stopped}` : "the check did not stop",
  ].join(" · ");
};

declare module "vitest" {
  interface TaskMeta {
    /** The commit a run is about, known once its first step has looked. */
    commit?: string;
  }
}
/** Shows a run step by step. Vitest's own reporters print stacks, which hold the paths of this computer. */
export class Steps implements Reporter {
  onTestCaseResult(step: TestCase) {
    const { result, why } = said(step);
    console.log(`${result} · ${step.name}${why && result !== "not run" ? "\n" + why : ""}`);
  }
  onTestRunEnd(files: readonly TestModule[]) {
    const steps = files.flatMap((file) => [...file.children.allTests()]);
    const commit = steps.find((step) => step.meta().commit)?.meta().commit ?? "no commit";
    // A file that does not load has no steps, and its error can hold a path.
    if (files.some((file) => file.state() === "failed" && !file.children.size))
      console.log("the check stopped · its own file does not load. Run pnpm typecheck.");
    console.log(
      lastLine(
        commit,
        steps.map((step) => said(step).result),
      ),
    );
  }
}
const said = (step: TestCase): { readonly result: Result; readonly why?: string } => {
  const { state, errors } = step.result();
  if (state === "passed") return { result: "passed" };
  if (state !== "failed") return { result: "not run" };
  const [error] = errors;
  const result = resultOf(error?.name);
  // Only the check's own errors are masked already.
  const own = error?.name === result;
  return {
    result,
    why: own ? error.message : "An error of Vitest itself, or a step that took too long.",
  };
};
