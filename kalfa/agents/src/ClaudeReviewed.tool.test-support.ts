#!/usr/bin/env node
/**
 * Test code only: an inert stand-in for the container tool (`ClaudeReviewed.integration.test.ts`). A law copies it into a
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
}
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
  }: Script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8"));
  if (args[0] === "image") {
    note({ args });
    process.stdout.write(JSON.stringify([{ configuration: { descriptor: { digest } } }]));
  } else if (args[0] === "run") {
    const cases: ReadonlyArray<string> = JSON.parse(await text(process.stdin)).cases.map(
      ({ name }: { name: string }) => name,
    );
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
      answers: [{ result: { stopReason: "end_turn" } }],
      watched: 2,
      ended: [],
      permissions: 0,
      said: "the model has read it (0)",
      errors: "",
      renewed: [],
      paid: [],
      login: "same",
      paths: {},
      loose: [],
    };
    const all = Object.fromEntries(cases.map((name) => [name, { ...passes, ...acts[name]?.seen }]));
    process.stdout.write(acts[cases[0]!]?.output ?? JSON.stringify(all));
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
