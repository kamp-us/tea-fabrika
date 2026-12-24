/**
 * Links the product's own packages and the one copy of Effect they use into this folder's node_modules, so that the
 * bridge runs on the store Kalfa ships. It changes no product file.
 *
 *   node setup.mjs             the Ledger as it sits in this repository (run `pnpm install --frozen-lockfile` at the root first)
 *   node setup.mjs published   the Ledger as npm has it, version 0.2.0
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const kalfa = join(here, "../../../kalfa");
const links = {
  "@kalfa/ledger": join(kalfa, "ledger"),
  effect: join(kalfa, "ledger/node_modules/effect"),
  // Only `bench/tea-light.ts` imports the engine. Nothing in `kalfa/` does, and a test holds it to that.
  "@demlik/tea": join(kalfa, "program/node_modules/@demlik/tea"),
};
if (process.argv[2] === "published") {
  const store = join(here, "node_modules/.published");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "package.json"), JSON.stringify({ private: true, dependencies: { "@kalfa/ledger": "0.2.0", effect: "4.2.1" } }));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--silent"], { cwd: store, stdio: "inherit" });
  links["@kalfa/ledger"] = join(store, "node_modules/@kalfa/ledger");
  links.effect = join(store, "node_modules/effect");
}
for (const [name, target] of Object.entries(links)) {
  if (!existsSync(target)) throw new Error(`${target} is missing: run pnpm install --frozen-lockfile at the root`);
  const link = join(here, "node_modules", name);
  mkdirSync(dirname(link), { recursive: true });
  rmSync(link, { force: true, recursive: true });
  symlinkSync(target, link, "dir");
}
console.log(`linked ${Object.entries(links).map(([name, target]) => `${name} -> ${target.replace(join(here, "../../.."), ".")}`).join(", ")}`);
