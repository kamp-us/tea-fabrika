/**
 * Links the product's packages and the one copy of Effect they use into this folder, so that these tests and the
 * programs they open share one copy of everything. Run `pnpm install --frozen-lockfile` at the root first, and
 * `node contenders/today/setup.mjs` too.
 */
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const kalfa = join(here, "../../../../kalfa");
const links = {
  "@kalfa/program": join(kalfa, "program"),
  "@kalfa/ledger": join(kalfa, "ledger"),
  effect: join(kalfa, "program/node_modules/effect"),
};
for (const [name, target] of Object.entries(links)) {
  if (!existsSync(target))
    throw new Error(`${target} is missing: run pnpm install --frozen-lockfile at the root`);
  const link = join(here, "node_modules", name);
  mkdirSync(dirname(link), { recursive: true });
  rmSync(link, { force: true, recursive: true });
  symlinkSync(target, link, "dir");
}
