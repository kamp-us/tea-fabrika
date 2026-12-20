// Example driver for the two supplied prompt lines. This is not a fabsh parser.
// Only the review watch is executed. The .fab scripts illustrate the rest.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

import { Duration } from "effect";

import { run } from "./run.ts";

export const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));

export const prompts = readFileSync(new URL("./fab/prompts.txt", import.meta.url), "utf8")
  .split("\n")
  .filter((s) => s.startsWith("land "));

// Compact units are illustrative and applied to one known Duration argument.
// Omission is rejected in this experiment so no default is silently chosen.
function readDuration(token?: string) {
  const match = /^([1-9]\d*)(sec|min)$/.exec(token ?? "");
  if (!match || !Number.isSafeInteger(Number(match[1]) * 60_000)) {
    throw Error("Supply --reviewMaxAge as a positive duration such as 5min or 30sec");
  }
  return match[2] === "min"
    ? Duration.minutes(Number(match[1]))
    : Duration.seconds(Number(match[1]));
}

export function parseCall(line: string) {
  const { values, positionals } = parseArgs({
    args: line.trim().split(/\s+/),
    allowPositionals: true,
    options: {
      ticket: { type: "string" },
      builder: { type: "string" },
      reviewer: { type: "string" },
      reviewMaxAge: { type: "string" },
    },
  });
  const [caller, as, name] = positionals;
  if (
    (caller !== "land" && caller !== "try_once") ||
    !values.ticket ||
    !values.builder ||
    (caller === "land" && !values.reviewer) ||
    as !== "as" ||
    !name
  )
    throw Error("Expected one of the example calls");
  return {
    caller,
    name,
    ticket: values.ticket,
    builder: values.builder,
    reviewMaxAge: readDuration(values.reviewMaxAge),
  };
}

// Model the two ordinary argument forwards in the scripts and the one in native push.
export function invoke(
  line: string,
  declaration: unknown,
  selected: unknown,
  openPR: () => number | Promise<number>,
) {
  const call = parseCall(line);
  const build = { ticket: call.ticket, by: call.builder, reviewMaxAge: call.reviewMaxAge };
  const push = { ticket: build.ticket, reviewMaxAge: build.reviewMaxAge };
  return run(declaration, selected, { reviewMaxAge: push.reviewMaxAge }, openPR);
}
