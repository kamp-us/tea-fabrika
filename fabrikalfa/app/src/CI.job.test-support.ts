import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

const [mode = "", root = ""] = process.argv.slice(2);
const file = (key: string) => root + "/" + key;
const wait = async (key: string) => {
  while (!existsSync(file(key))) await setTimeout(10);
};
if (import.meta.main) {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "--abbrev-ref", "HEAD"), "HEAD");
  appendFileSync(file("jobs"), mode + " " + git("rev-parse", "HEAD") + "\n");
  await wait("release");
}
