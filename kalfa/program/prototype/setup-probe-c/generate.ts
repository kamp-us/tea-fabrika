// Throwaway: probe C of ticket 4078. The generator: it puts a visible table in front of the setup, and leaves every byte of the author's as it is.
// The names are the ones that probe B's checker proved from the source.
import { readFileSync } from "node:fs";

import type { Checked } from "../setup-probe-b/check.ts";

export const generated = ({
  entry,
  handlers,
  setup: [from, to],
}: Pick<Checked, "entry" | "handlers" | "setup">) => {
  const source = readFileSync(entry, "utf8");
  const rows = handlers.map((name) => {
    const key = JSON.stringify(name);
    return `    ${key}: (data, made) => made[${key}](data),\n`;
  });
  return `${source.slice(0, from)}{\n  inputs: {\n${rows.join("")}  },\n  setup: ${source.slice(from, to)},\n}${source.slice(to)}`;
};
