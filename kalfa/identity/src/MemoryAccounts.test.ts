// AC1 to AC5 on the memory site: the account laws every `Accounts` adapter passes, run on `@kalfa/identity/memory`'s site through the two entry point files,
// as a runner of `@kalfa/identity/test` reaches them. They run in memory on every pull request.
import { Site } from "./Ids.ts";
import * as Memory from "./Memory.ts";
import * as Test from "./Test.ts";

const site = Site.make("github");

// scenario: one call of `accounts` on the memory site; the suite carries the generated laws.
Test.accounts(
  "memory",
  {
    site,
    accounts: Memory.accounts(site),
    script: (answer) => Memory.MemorySite.use((memory) => memory.script(answer)),
  },
  { runs: 10, timeout: 60_000 },
);
