/** Every model behind the shared suite's interface, by name. Each adapter is its checker's or its builder's own, unchanged. */
import { existsSync } from "node:fs";

import type { Driver } from "../../../conformance/driver.ts";

const root = new URL("../../../", import.meta.url);
const has = (path: string) => existsSync(new URL(path, root));

export const drivers: Record<string, () => Promise<Driver>> = {
  tx: async () => (await import("../../../redteam/tx/conformance/driver.ts")).make("tx"),
  cluster: async () =>
    (await import("../../../redteam/cluster/conformance/driver.ts")).make("suite"),
  workflow: async () => {
    const { make, ported } = await import("../../../redteam/workflow/adapter.ts");
    return make("workflow", ported, {
      undo: true,
      watch: true,
      brief: true,
      killAtStorageCall: true,
    });
  },
  eventlog: async () =>
    (await import("../../../redteam/eventlog/adapter.ts")).make("eventlog", "settled"),
  sql: async () => (await import("../../../redteam/sql/adapter.ts")).asBuilt,
  service: async () => (await import("../../../redteam/service/driver.ts")).driver,
  atom: async () => (await import("../../../redteam/atom/driver.ts")).make({ brief: "full list" }),
  ideal: async () =>
    (await import("../../../redteam/ideal/conformance/adapter.ts")).make({
      name: "ideal",
      watch: "keeps-all",
      side: "before",
    }),
  today: async () => (await import("../../../contenders/today/test/adapter.ts")).driver(),
  reading: async () => (await import("../../reading/test/conformance.test.ts")).driver,
  atlas: async () =>
    (await import("../../atlas/synthesis/test/adapter.ts")).make({ name: "atlas", side: "before" }),
};

/** The round-3 candidates, when `candidates.sh` (or a merge) has put them there. */
const late: typeof drivers = {
  record: async () =>
    (await import(new URL("candidates/record/conformance/adapter.ts", root).href)).make(),
  "record, a snapshot every 3 lines": async () =>
    (await import(new URL("candidates/record/conformance/adapter.ts", root).href)).make({
      snapshotEvery: 3,
      remember: 30,
    }),
  component: async () =>
    (await import(new URL("candidates/component/test/driver.ts", root).href)).make("component"),
  ledger: async () =>
    (await import(new URL("candidates/ledger/test/adapter.ts", root).href)).driver(),
};
for (const [name, load] of Object.entries(late))
  if (has(`candidates/${name.split(",")[0]}/tsconfig.json`)) drivers[name] = load;
