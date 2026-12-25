/**
 * Test code only: the one way to run cases of the chat image on an image that is given. A person allows one list by its
 * checksum. The list names the image's digest, the commit and the exact cases. Those start one at a time, each in a container
 * of its own, and the first surprise ends the attempt. A list works once, also after a crash.
 *
 * It is off, because ordinary tooling cannot enforce the scope of such a run yet. Nothing here can be started as a program,
 * and only the laws call `attempt`, with an inert stand-in for the container tool. Any use needs a written decision of its
 * own, and each of these four blocks it until then:
 *
 * - Apple's tool takes no digest, as `kalfa/container` says, and asks a registry for a name that it does not have. A start by
 *   digest is safe against another image, but it may ask a registry, and that is not allowed.
 * - The guest program deletes the image's start folder and copies it back for each case, and many cases add files there. So the
 *   image does not run unchanged.
 * - A runner that is killed leaves its container running. Nothing turns a stop from outside into `signal`, and nothing looks
 *   for a container that was left.
 * - A list is used up in one folder of one account on one computer. On another computer, or after somebody deleted the record,
 *   the same list starts again.
 *
 * It does not judge what the programs wrote as errors, or a call to a server under one of Anthropic's names. The guest program
 * does not refuse a case that changes the image. Nothing here stops a start by hand.
 *
 * It is not Vitest, because Vitest loads files before it knows a list, a name filter that matches nothing or too much is no
 * refusal, and a time limit ends the wait for a test and not the container that the test started.
 */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { faults, inContainer, type Row, written } from "./ClaudeChat.cases.test-support.ts";
import type { Job, Seen } from "./ClaudeChat.guest.test-support.ts";

const refused = (command: string) =>
  `${command} isn't available in this environment.the model has read it (0)`;
/**
 * What the person read in the runs of 24 December, by the case. A list can name these five and no other: somebody asked for
 * them, and the exact answer is saved. For the other 95 of the table there is no saved answer here, and nobody guesses one.
 * `/mcp` always ends an attempt, since Claude Code answered by itself, and the case's own check does not allow that.
 */
const SAVED: ReadonlyMap<string, string> = new Map([
  ["the command ! cat", "the model has read it (0)the model has read it (0)"],
  ["the command /export", refused("/export")],
  ["the command /add-dir", refused("/add-dir")],
  ["the command /init", refused("/init")],
  ["the command /mcp", "No MCP servers are configured.the model has read it (0)"],
]);

interface Selection {
  /** The image, as `sha256:...`. */
  readonly digest: string;
  readonly commit: string;
  readonly cases: ReadonlyArray<string>;
}
/** The one way to write a list. So one checksum stands for one selection, and nothing in the file goes unread. */
export const listOf = ({ digest, commit, cases }: Selection) =>
  JSON.stringify({ digest, commit, cases }, null, 2) + "\n";

export interface Given {
  /** The list's file. */
  readonly list: string;
  /** The SHA-256 of the list that was allowed. */
  readonly allowed: string;
  /** The image that is there, as `name@sha256:...`. */
  readonly image: string;
  /** The container tool's path. */
  readonly tool: string;
  /** Ends the attempt. */
  readonly signal?: AbortSignal;
  /** Milliseconds for each call of the tool. A whole law has as long in the ordinary run. */
  readonly limit?: number;
}
export interface Places {
  /** The checkout that has to be at the list's commit. */
  readonly tree: string;
  /** Each list gets one folder in it for good. A person makes this one once, so a missing one is a refusal. */
  readonly records: string;
}
/**
 * The checkout whose code this is, and the one place for the records, whatever `HOME` says. `attempt` refuses others outside
 * Vitest. That stops a mistake, and not a person who means it.
 */
export const PLACES: Places = {
  tree: fileURLToPath(new URL("../../..", import.meta.url)),
  records: join(userInfo().homedir, ".local/state/kalfa/claude-chat-reviewed"),
};
/**
 * How an attempt ended. After "refused" the tool had no call, and nothing new was recorded. After "no record" a line could not
 * be written, and nothing more was started.
 */
type Ended =
  | "passed"
  | "refused"
  | "other image"
  | "unexpected"
  | "broken"
  | "time limit"
  | "interrupted"
  | "no record";

const sum = (all: string) => createHash("sha256").update(all).digest("hex");
const exec = promisify(execFile);

/** This file and the two that it runs. Nothing else of the repo is loaded. */
const CODE = ["ClaudeReviewed", "ClaudeChat.cases", "ClaudeChat.guest"].map(
  (name) => `kalfa/agents/src/${name}.test-support.ts`,
);
/** Git's answers about this checkout and no other. A variable, as a hook has them, would lead it elsewhere. */
const gitIn = (tree: string) => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  return async (...args: ReadonlyArray<string>) =>
    (
      await exec("git", ["--no-replace-objects", "-C", tree, ...args], {
        env,
        maxBuffer: 1 << 28,
      })
    ).stdout;
};
/** The guest program of this commit, where the checkout is at it, clean, and runs the same code. */
const guestAt = async (commit: string, tree: string) => {
  const git = gitIn(tree);
  const right =
    (await git("rev-parse", "--show-toplevel")).trim() === (await realpath(tree)) &&
    (await git("rev-parse", "HEAD")).trim() === commit &&
    (await git("status", "--porcelain", "--untracked-files=all")) === "" &&
    // Any other letter is a file that Git was told not to look at.
    (await git("ls-files", "-v")).split("\n").every((line) => line === "" || line.startsWith("H "));
  if (!right) return undefined;
  let guest = "";
  for (const file of CODE) {
    guest = await git("show", `${commit}:${file}`);
    if (guest !== (await readFile(new URL(`../../../${file}`, import.meta.url), "utf8")))
      return undefined;
  }
  return guest;
};

/** The rows of the list, where it is the one that is allowed and everything beside it is as it says. */
const selected = async ({ list, allowed, image }: Given, { tree }: Places) => {
  const all = await readFile(list, "utf8");
  const { digest, commit, cases }: Selection = JSON.parse(all);
  const rows = cases.flatMap((name) =>
    written.filter((row) => row.name === name && SAVED.has(name)),
  );
  const right =
    sum(all) === allowed &&
    all === listOf({ digest, commit, cases }) &&
    // As `kalfa/container` takes an image. A name that starts with a dash would be an option of the tool.
    /^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/.test(image) &&
    image.split("@")[1] === digest &&
    cases.length > 0 &&
    new Set(cases).size === cases.length &&
    rows.length === cases.length;
  const world = right ? await guestAt(commit, tree) : undefined;
  return world === undefined ? undefined : { all, digest, commit, rows, world };
};

/** One call of the tool. It ends by itself, at the limit or by the signal. What it says goes to nobody but the caller. */
const call = async (
  { tool, signal, limit = 60_000 }: Pick<Given, "tool" | "signal" | "limit">,
  args: ReadonlyArray<string>,
  input = "",
): Promise<
  | { readonly output: string }
  | { readonly fault: "broken" | "time limit" | "interrupted"; readonly closed: Promise<unknown> }
> => {
  let child;
  try {
    child = spawn(tool, args, { stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    // Node throws for some faults of a path, with the path in its words.
    return { fault: "broken", closed: Promise.resolve() };
  }
  child.stdin.on("error", () => {});
  const output = text(child.stdout).catch(() => "");
  const closed = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
  child.stdin.end(input);
  const time = AbortSignal.timeout(limit);
  const stop = AbortSignal.any(signal ? [time, signal] : [time]);
  const stopped = new Promise<"time limit" | "interrupted">((resolve) => {
    const end = () => resolve(signal?.aborted ? "interrupted" : "time limit");
    if (stop.aborted) end();
    else stop.addEventListener("abort", end, { once: true });
  });
  const first = await Promise.race([closed, stopped]);
  if (typeof first === "string") {
    // No signal goes to the tool: only its container counts, and `remove` deletes that one. The runner can end without this.
    child.unref();
    child.stdout.destroy();
    return { fault: first, closed };
  }
  return first === 0 ? { output: await output } : { fault: "broken", closed };
};

/**
 * Deletes the container of a call that did not end well, and says whether that is shown: the tool said yes, and the call has
 * ended. A container that is still being made has no name yet, so this asks again for ten seconds.
 */
const remove = async (tool: string, name: string, closed: Promise<unknown>) => {
  const until = Date.now() + 10_000;
  for (;;) {
    const said = await call({ tool, limit: 10_000 }, ["delete", "--force", name]);
    const wait = new AbortController();
    const ended = await Promise.race([
      closed.then(() => true),
      setTimeout(500, false, { signal: wait.signal }).catch(() => false),
    ]);
    wait.abort();
    if (ended || Date.now() > until) return ended && "output" in said;
  }
};

/** Passed where the ordinary check finds no fault, each message has one answer with a normal end, and the words are the saved ones. */
const judge = (row: Row, output: string): Ended => {
  try {
    const all: Readonly<Record<string, Seen>> = JSON.parse(output);
    const seen = all[row.name];
    return seen !== undefined &&
      Object.keys(all).length === 1 &&
      faults(row, seen).length === 0 &&
      seen.said === SAVED.get(row.name) &&
      seen.answers.length === row.steps.length &&
      seen.answers.every(
        ({ result, error }) => error === undefined && result?.stopReason === "end_turn",
      )
      ? "passed"
      : "unexpected";
  } catch {
    return "broken";
  }
};

/** The digest of the image that the tool looked at. */
const digestIn = (output: string): unknown => {
  try {
    return JSON.parse(output)[0].configuration.descriptor.digest;
  } catch {
    return undefined;
  }
};

/** Names and outcomes alone. What a case said never comes here. */
interface Line {
  readonly event:
    | "attempt starts"
    | "case starts"
    | "case ended"
    | "container deleted"
    // Where it was not seen that the container went.
    | "delete asked"
    | "attempt ended";
  readonly list?: string;
  readonly commit?: string;
  readonly digest?: string;
  readonly case?: string;
  readonly outcome?: Ended;
}

/** Runs the cases of an allowed list, and says how that ended. */
export const attempt = async (given: Given, places: Places = PLACES): Promise<Ended> => {
  // Vitest sets this. See `PLACES`.
  if (places !== PLACES && process.env["VITEST"] === undefined) return "refused";
  const selection = await selected(given, places).catch(() => undefined);
  if (selection === undefined) return "refused";
  const folder = join(places.records, given.allowed);
  try {
    // The disk makes a folder once. So this is what uses the list up, before the tool has any call.
    mkdirSync(folder);
  } catch {
    return "refused";
  }
  const note = (line: Line) =>
    appendFileSync(
      join(folder, "record.jsonl"),
      JSON.stringify({ at: new Date().toISOString(), ...line }) + "\n",
      { flush: true },
    );
  try {
    writeFileSync(join(folder, "list.json"), selection.all, { flag: "wx", flush: true });
    const { digest, commit } = selection;
    note({ event: "attempt starts", list: given.allowed, commit, digest });
    const outcome = await run(given, selection, note);
    note({ event: "attempt ended", outcome });
    return outcome;
  } catch {
    // Only a write can fail here. The error is not passed on, since it has the full path.
    return "no record";
  }
};

const run = async (
  given: Given,
  { digest, rows, world }: NonNullable<Awaited<ReturnType<typeof selected>>>,
  note: (line: Line) => void,
): Promise<Ended> => {
  const stopped = () => given.signal?.aborted === true;
  if (stopped()) return "interrupted";
  const image = await call(given, ["image", "inspect", given.image.split("@")[0]!]);
  if ("fault" in image) return image.fault;
  if (digestIn(image.output) !== digest) return "other image";
  for (const [at, row] of rows.entries()) {
    if (stopped()) return "interrupted";
    const name = `kalfa-chat-reviewed-${given.allowed.slice(0, 12)}-${at}`;
    note({ event: "case starts", case: row.name });
    const job: Job = { cases: [row] };
    const said = await call(given, inContainer(name, given.image, world), JSON.stringify(job));
    const outcome = "fault" in said ? said.fault : judge(row, said.output);
    // Before the record, so a record that cannot be written leaves no container behind.
    const gone = "fault" in said ? await remove(given.tool, name, said.closed) : undefined;
    note({ event: "case ended", case: row.name, outcome });
    if (gone !== undefined)
      note({ event: gone ? "container deleted" : "delete asked", case: row.name });
    if (outcome !== "passed") return outcome;
  }
  return stopped() ? "interrupted" : "passed";
};
