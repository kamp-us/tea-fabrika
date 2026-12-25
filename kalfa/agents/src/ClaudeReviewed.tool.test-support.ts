#!/usr/bin/env node
/**
 * Test code only: an inert stand-in for the container tool (`ClaudeReviewed.laws.test-support.ts`). A law copies it into a
 * folder of its own. It writes each call down there and gives the answer that `script.json` has. It starts nothing.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";

/** What a `run` does for a case. Without one it answers as a case that passes does. */
export interface Act {
  /** Over what a case that passes says. */
  readonly seen?: object;
  /** This in place of the whole answer. */
  readonly output?: string;
  readonly exit?: number;
  /** It says nothing until its container is deleted. */
  readonly hangs?: boolean;
}
export interface Script {
  /** The digest of the image that is there. */
  readonly digest: string;
  readonly acts: Readonly<Record<string, Act>>;
  /** So many times `delete` finds no container, as while one is still being made. */
  readonly deaf?: number;
  /** The look at the image says nothing, for ten seconds or until a law is done. */
  readonly blind?: boolean;
}
/** What the stand-in reads of a case: its steps, as the guest program takes them. */
interface Case {
  readonly name: string;
  readonly sessions?: number;
  readonly steps: ReadonlyArray<Step>;
}
type Step = Readonly<Record<string, unknown>>;
/** What a case gets where all is well: each message has one answer and the model's words, and each adapter has a line. */
const well = ({ steps, sessions = 1 }: Case) => {
  const answers: Array<object> = [];
  const lines: Array<string> = [];
  const talk = (all: ReadonlyArray<Step>) => {
    let at = lines.push("") - 1;
    for (const step of all) {
      if (Array.isArray(step["beside"])) talk(step["beside"]);
      else if (typeof step["shell"] === "string")
        answers.push({ result: step["shell"].startsWith("grep -c") ? "0\n" : "" });
      else if ("again" in step) {
        answers.push({ result: {} });
        at = lines.push("") - 1;
      } else if ("prompt" in step) {
        answers.push({ result: { stopReason: "end_turn" } });
        lines[at] += "the model has read it (0)";
      }
    }
  };
  for (let left = sessions; left > 0; left--) talk(steps);
  return { answers, said: lines.join("\n") };
};
/** One line for each call, and one more when a `run` is done. */
export interface Call {
  readonly args: ReadonlyArray<string>;
  readonly cases?: ReadonlyArray<string>;
  readonly done?: true;
}

const main = async () => {
  const folder = dirname(process.argv[1]!);
  const args = process.argv.slice(2);
  const note = (call: Call) => appendFileSync(join(folder, "calls"), JSON.stringify(call) + "\n");
  const {
    digest,
    acts,
    deaf = 0,
    blind,
  }: Script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8"));
  if (args[0] === "image") {
    note({ args });
    for (let left = 500; left > 0 && blind && existsSync(folder); left--)
      await new Promise((resolve) => setTimeout(resolve, 20));
    process.stdout.write(JSON.stringify([{ configuration: { descriptor: { digest } } }]));
  } else if (args[0] === "run") {
    const all: ReadonlyArray<Case> = JSON.parse(await text(process.stdin)).cases;
    const cases = all.map(({ name }) => name);
    note({ args, cases });
    const gone = join(folder, args[args.indexOf("--name") + 1]!);
    // It ends by itself too, so a law that is red leaves nothing running.
    for (let left = 500; left > 0 && acts[cases[0]!]?.hangs && !existsSync(gone); left--)
      await new Promise((resolve) => setTimeout(resolve, 20));
    const passes = {
      marks: [],
      ran: [],
      wrote: [],
      tools: [],
      offered: [0],
      asked: ["x"],
      calls: [],
      strangers: [],
      watched: 2,
      ended: [],
      permissions: 0,
      errors: "",
      renewed: [],
      paid: [],
      login: "same",
      paths: {},
      loose: [],
    };
    const seen = Object.fromEntries(
      all.map((one) => [one.name, { ...passes, ...well(one), ...acts[one.name]?.seen }]),
    );
    process.stdout.write(acts[cases[0]!]?.output ?? JSON.stringify(seen));
    process.exitCode = acts[cases[0]!]?.exit ?? 0;
    note({ args, cases, done: true });
  } else {
    note({ args });
    if (args[0] !== "delete") return;
    const times = readFileSync(join(folder, "calls"), "utf8").split('"delete"').length - 1;
    if (times > deaf) writeFileSync(join(folder, args.at(-1)!), "");
    else process.exitCode = 1;
  }
};
// The laws import the types above, and only a copy has a script beside it.
if (existsSync(join(dirname(process.argv[1] ?? ""), "script.json"))) void main();
