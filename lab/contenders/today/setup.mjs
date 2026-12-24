/**
 * Links the real product packages, and the one copy of Effect they use, into this folder's own node_modules, so that a
 * program here imports `@kalfa/program` exactly as a pack does. It changes no product file.
 * Run `pnpm install --frozen-lockfile` at the repository root first, then `node setup.mjs`.
 */
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const kalfa = join(here, "../../../kalfa");
const links = {
  "@kalfa/program": join(kalfa, "program"),
  "@kalfa/ledger": join(kalfa, "ledger"),
  "@demlik/tea": join(kalfa, "program/node_modules/@demlik/tea"),
  effect: join(kalfa, "program/node_modules/effect"),
};
for (const [name, target] of Object.entries(links)) {
  if (!existsSync(target)) throw new Error(`${target} is missing: run pnpm install --frozen-lockfile at the root`);
  const link = join(here, "node_modules", name);
  mkdirSync(dirname(link), { recursive: true });
  rmSync(link, { force: true, recursive: true });
  symlinkSync(target, link, "dir");
}
console.log(`linked ${Object.keys(links).join(", ")}`);
