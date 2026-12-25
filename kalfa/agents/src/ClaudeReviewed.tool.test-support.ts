#!/usr/bin/env node
/**
 * Test code only: an inert stand-in for the container tool (`ClaudeReviewed.laws.test-support.ts`). A law copies it into a
 * folder of its own. It writes each call down there and gives the answer that `script.json` has. It starts nothing.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";

/** What a `run` does for a case, in place of an answer that passes. */
export interface Act {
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
  /** What the person reads in each case that passes. */
  readonly said: Readonly<Record<string, string>>;
  /** So many times `delete` finds no container, as while one is still being made. */
  readonly deaf?: number;
  /** The look at the image says nothing, for ten seconds or until a law is done. */
  readonly blind?: boolean;
}
const DONE = { result: { stopReason: "end_turn" } };
/** The parts of the guest program's answer that the checks read, for a case with two messages that passes. */
export const passing = (said?: string) => ({
  marks: [],
  ran: [],
  wrote: [],
  strangers: [],
  ended: [],
  asked: ["x"],
  offered: [0],
  tools: [],
  permissions: 0,
  watched: 2,
  answers: [DONE, DONE],
  said,
});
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
  const script: Script = JSON.parse(readFileSync(join(folder, "script.json"), "utf8"));
  const { digest, acts, said, deaf = 0, blind } = script;
  if (args[0] === "image") {
    note({ args });
    for (let left = 500; left > 0 && blind && existsSync(folder); left--)
      await new Promise((resolve) => setTimeout(resolve, 20));
    process.stdout.write(JSON.stringify([{ configuration: { descriptor: { digest } } }]));
  } else if (args[0] === "run") {
    const all: ReadonlyArray<{ name: string }> = JSON.parse(await text(process.stdin)).cases;
    const cases = all.map(({ name }) => name);
    const act = acts[cases[0]!];
    note({ args, cases });
    const gone = join(folder, args[args.indexOf("--name") + 1]!);
    // It ends by itself too, so a law that is red leaves nothing running.
    for (let left = 500; left > 0 && act?.hangs && !existsSync(gone); left--)
      await new Promise((resolve) => setTimeout(resolve, 20));
    const seen = Object.fromEntries(
      cases.map((name) => [name, { ...passing(said[name]), ...acts[name]?.seen }]),
    );
    process.stdout.write(act?.output ?? JSON.stringify(seen));
    process.exitCode = act?.exit ?? 0;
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
