/**
 * Test code only: the one way to run the cases of the chat image on an image that is given. A person allows one list by its
 * checksum. The list names the image's digest, the commit and the exact cases. Those cases start, one at a time, each in a
 * container of its own, and the first surprise ends the attempt. A list works once, also after a crash.
 *
 * It is off: nothing here can be started as a program, and only the laws call `attempt`, with an inert stand-in for the
 * container tool. A use on a real tool needs a decision of its own, and then a file that calls it.
 *
 * It is not Vitest, because Vitest collects and loads files before it knows a list, and a name filter that matches nothing,
 * or more than it should, is no refusal. Its time limit ends the wait for a test and not the container that the test started.
 *
 * It cannot stop a person who starts the image by hand, or who takes the record of an old attempt away.
 */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  asked,
  brought,
  client,
  faults,
  inContainer,
  loosened,
  memory,
  named,
  renewed,
  type Row,
  saved,
  signing,
  written,
} from "./ClaudeChat.cases.test-support.ts";
import type { Job, Seen } from "./ClaudeChat.guest.test-support.ts";

/** Every case that a list can name. The cases written in the ordinary laws themselves are not here, so no list takes them. */
export const table: ReadonlyArray<Row> = [
  asked,
  written,
  brought,
  memory,
  loosened,
  named,
  client,
  saved,
  signing,
  renewed,
].flat();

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
  /** A folder that is there. Each list gets one folder in it for good. */
  readonly records: string;
}
export const PLACES: Places = {
  tree: fileURLToPath(new URL("../../..", import.meta.url)),
  records: "",
};
/** How an attempt ended. After "refused" the tool had no call, and nothing new was recorded. */
type Ended =
  | "passed"
  | "refused"
  | "other image"
  | "unexpected"
  | "broken"
  | "time limit"
  | "interrupted";

const sum = (all: string) => createHash("sha256").update(all).digest("hex");
const exec = promisify(execFile);

/** The rows of the list, where it is the one that is allowed and everything beside it is as it says. */
const selected = async ({ list, allowed, image }: Given, { tree }: Places) => {
  const all = await readFile(list, "utf8");
  const git = async (...args: ReadonlyArray<string>) =>
    (await exec("git", ["-C", tree, ...args])).stdout.trim();
  const { digest, commit, cases }: Selection = JSON.parse(all);
  const rows = cases.map((name) => table.find((row) => row.name === name));
  const right =
    sum(all) === allowed &&
    all === listOf({ digest, commit, cases }) &&
    // As `kalfa/container` takes an image. A name that starts with a dash would be an option of the tool.
    /^[a-z0-9][a-z0-9._/:-]*@sha256:[0-9a-f]{64}$/.test(image) &&
    image.split("@")[1] === digest &&
    cases.length > 0 &&
    new Set(cases).size === cases.length &&
    // What a case puts in place of the image's own files.
    rows.every((row) => row !== undefined && row.managed === undefined) &&
    (await git("rev-parse", "HEAD")) === commit &&
    (await git("status", "--porcelain", "--untracked-files=all")) === "";
  return right ? { all, digest, commit, rows: rows.filter((row) => row !== undefined) } : undefined;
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
  const child = spawn(tool, args, { stdio: ["pipe", "pipe", "ignore"] });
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

/** What the person read, or got as an error, and neither the model said nor the case names. */
const unnamed = ({ says = [], silent }: Row, { said, answers }: Seen) =>
  says
    .reduce((rest, one) => rest.replaceAll(one, ""), said)
    .replaceAll(/the model has read it \(\d+\)/g, "")
    .trim() !== "" ||
  answers.some(
    ({ result, error }) =>
      (error !== undefined && silent === undefined) ||
      (result?.stopReason !== undefined && result.stopReason !== "end_turn"),
  );

const judge = (row: Row, output: string): Ended => {
  try {
    const all: Readonly<Record<string, Seen>> = JSON.parse(output);
    const seen = all[row.name];
    return seen !== undefined &&
      Object.keys(all).length === 1 &&
      faults(row, seen).length === 0 &&
      !unnamed(row, seen)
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

/** Runs the cases of an allowed list, and says how that ended. It throws where the record cannot be written. */
export const attempt = async (given: Given, places: Places = PLACES): Promise<Ended> => {
  const world = await readFile(
    new URL("./ClaudeChat.guest.test-support.ts", import.meta.url),
    "utf8",
  );
  const selection = await selected(given, places).catch(() => undefined);
  if (selection === undefined) return "refused";
  const { all, digest, commit, rows } = selection;
  const id = sum(all);
  const folder = join(places.records, id);
  try {
    // The disk makes a folder once. So this is what uses the list up, before the tool has any call.
    mkdirSync(folder);
  } catch {
    return "refused";
  }
  writeFileSync(join(folder, "list.json"), all, { flag: "wx", flush: true });
  /** Names and outcomes alone. What a case said never comes here. */
  const note = (
    line:
      | { event: "attempt starts"; list: string; commit: string; digest: string }
      | { event: "case starts"; case: string }
      | { event: "case ended"; case: string; outcome: Ended }
      | { event: "container deleted"; case: string; shown: boolean }
      | { event: "attempt ended"; outcome: Ended },
  ) =>
    appendFileSync(
      join(folder, "record.jsonl"),
      JSON.stringify({ at: new Date().toISOString(), ...line }) + "\n",
      { flush: true },
    );
  const ends = (outcome: Ended) => {
    note({ event: "attempt ended", outcome });
    return outcome;
  };
  note({ event: "attempt starts", list: id, commit, digest });
  if (given.signal?.aborted) return ends("interrupted");
  const image = await call(given, ["image", "inspect", given.image.split("@")[0]!]);
  if ("fault" in image) return ends(image.fault);
  if (digestIn(image.output) !== digest) return ends("other image");
  for (const [at, row] of rows.entries()) {
    if (given.signal?.aborted) return ends("interrupted");
    const name = `kalfa-chat-reviewed-${id.slice(0, 12)}-${at}`;
    note({ event: "case starts", case: row.name });
    const job: Job = { cases: [row] };
    const said = await call(given, inContainer(name, given.image, world), JSON.stringify(job));
    const outcome = "fault" in said ? said.fault : judge(row, said.output);
    // Before the record, so a record that cannot be written leaves no container behind.
    const shown = "fault" in said ? await remove(given.tool, name, said.closed) : undefined;
    note({ event: "case ended", case: row.name, outcome });
    if (shown !== undefined) note({ event: "container deleted", case: row.name, shown });
    if (outcome !== "passed") return ends(outcome);
  }
  return ends("passed");
};
