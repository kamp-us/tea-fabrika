// Runs before this package's tests, from its test scripts (ticket 4476). The first project a fresh checkout opens works out the versions of
// the installed programs, and saves them in `kalfa/os/.turbo/installed.json` for every later process. That takes 10 to 19 seconds, and a law
// has 60, so an empty project is opened here, outside every law's own time.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HumanId, Sender } from "@kalfa/identity";
import * as Node from "@kalfa/os/node";
import { Effect } from "effect";

import { computer, key } from "./CI.test-support.ts";

const folder = mkdtempSync(join(tmpdir(), "installed-"));
try {
  await Effect.runPromise(
    Effect.gen(function* () {
      const { key: command } = yield* key("command");
      const sender = Sender.cases.command.make({ key: command, actsFor: HumanId.make("member") });
      yield* Node.open({
        computer,
        file: join(folder, "project.db"),
        programs: [],
        senders: [sender],
      });
    }).pipe(Effect.scoped),
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
