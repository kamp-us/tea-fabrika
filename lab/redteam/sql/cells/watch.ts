// Watch with typed cells only, and with the guard that the prototype's Watch is missing: one question at a time.
import { type Duration, Schema } from "effect";

import { Ask, Cell, Program, say } from "../../../contenders/sql/kernel.ts";
import * as Every from "../../../contenders/sql/lib/every.ts";
import { Change, Changed, Folder, Scanned } from "../../../contenders/sql/programs/watch.ts";

const changes = Ask.make("watch/changes", {
  request: Schema.Struct({ folder: Schema.String, why: Schema.Literals(["scan", "tick"]) }),
  answer: Schema.Array(Change),
  run: ({ folder }) => Folder.use((host) => host.changes(folder)),
});
const told = (path: string) => Cell.make(`watch/told/${path}`, Schema.NullOr(Schema.String), { initial: null });
const asking = Cell.make("watch/asking", Schema.Boolean, { initial: false });

export const Watch = (options: { readonly folder: string; readonly every: Duration.Input }) => {
  const tick = Every.make("watch/tick", { every: options.every });
  return Program.make("watch", {
    uses: [tick],
    asks: [changes],
    inputs: {
      scan: Program.input(Schema.Struct({}), function* () {
        yield* changes.ask({ folder: options.folder, why: "scan" });
      }),
      ...tick.on(function* () {
        if (yield* Cell.get(asking)) return; // the last tick's answer is still on its way
        yield* Cell.set(asking, true);
        yield* changes.ask({ folder: options.folder, why: "tick" });
      }),
      [changes.answered]: changes.onAnswer(function* ({ request, answer }) {
        if (request.why === "scan") return yield* say(Scanned, { changes: answer });
        yield* Cell.set(asking, false);
        for (const each of answer) {
          if ((yield* Cell.get(told(each.path))) === each.change) continue;
          yield* Cell.set(told(each.path), each.change);
          yield* say(Changed, each);
        }
      }),
    },
  });
};
