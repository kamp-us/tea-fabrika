// One project opened as an installed one is: `openWith` on a real file, with the rules `node.ts` gives its Ledger.
import { NodeServices } from "@effect/platform-node";
import type { Ledger } from "@kalfa/ledger";
import { Context, Effect } from "effect";

import { fileOf } from "./node.test-support.ts";
import { Computer, openWith } from "./node.ts";
import { copyMembers, type Fixture } from "./SignedChange.test-support.ts";

export const installed = Effect.fnUntraced(function* (f: Fixture) {
  let ledger: Ledger["Service"] | undefined;
  const { gateway } = yield* openWith(
    {
      computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
      file: yield* fileOf,
      senders: [f.host],
      programs: [],
    },
    (host) => {
      ledger = host.ledger;
      return Effect.succeed(Context.empty());
    },
  );
  if (!ledger || !gateway) return yield* Effect.die(new Error("no project host"));
  yield* copyMembers(f, ledger);
  return { raw: ledger, ...gateway };
}, Effect.provide(NodeServices.layer));
