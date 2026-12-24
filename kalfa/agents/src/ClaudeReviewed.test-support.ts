/** The start of the safeguard: it does what a run on a given image does today, and holds none of the laws yet. */
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { text } from "node:stream/consumers";

import {
  asked,
  brought,
  client,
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

export interface Selection {
  readonly digest: string;
  readonly commit: string;
  readonly cases: ReadonlyArray<string>;
}
export const listOf = ({ digest, commit, cases }: Selection) =>
  JSON.stringify({ digest, commit, cases }, null, 2) + "\n";

export interface Given {
  readonly list: string;
  readonly allowed: string;
  readonly image: string;
  readonly records: string;
  readonly tool: string;
  readonly tree?: string;
  readonly signal?: AbortSignal;
  readonly limit?: number;
}
export type Ended =
  | "passed"
  | "refused"
  | "other image"
  | "unexpected"
  | "broken"
  | "time limit"
  | "interrupted";

export const attempt = async ({ list, image, tool }: Given): Promise<Ended> => {
  const world = await readFile(
    new URL("./ClaudeChat.guest.test-support.ts", import.meta.url),
    "utf8",
  );
  const names: unknown = await readFile(list, "utf8")
    .then((all) => JSON.parse(all).cases)
    .catch(() => []);
  const cases = table.filter(({ name }) => Array.isArray(names) && names.includes(name));
  const child = spawn(tool, inContainer("today", image.split("@")[0]!, world), {
    stdio: ["pipe", "pipe", "ignore"],
  });
  child.stdin.on("error", () => {});
  child.stdin.end(JSON.stringify({ cases }));
  process.stdout.write(await text(child.stdout));
  return "passed";
};
