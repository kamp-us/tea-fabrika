/**
 * Links the product's Ledger and its one copy of Effect into this folder, as `lab/candidates/joined/setup.mjs` does for
 * the kernel these tests stand on. It changes no product file.
 * First: `pnpm install --frozen-lockfile` at the root, `npm install` in `lab/`, and `node candidates/joined/setup.mjs`.
 */
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ledger = join(here, "../../../kalfa/ledger");
for (const [name, target] of Object.entries({
  "@kalfa/ledger": ledger,
  effect: join(ledger, "node_modules/effect"),
})) {
  const link = join(here, "node_modules", name);
  mkdirSync(dirname(link), { recursive: true });
  rmSync(link, { force: true, recursive: true });
  symlinkSync(target, link, "dir");
}
