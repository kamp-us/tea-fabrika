// J1 on the project as `node.ts` opens it: a real file, with the rules the installed host has and no others.
import { NodeServices } from "@effect/platform-node";
import { it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect } from "effect";

import { fileOf } from "./node.test-support.ts";
import { Computer, openWith } from "./node.ts";
import { copyMembers, moments, stillIn } from "./SignedChange.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

// Plant: leave the check out of the transaction that saves the change.
it.live.prop(
  "J1 the installed project takes a signed change only from a computer that is still in the project",
  moments,
  ({ draw, ...at }) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const file = yield* fileOf;
      let ledger: Ledger["Service"] | undefined;
      const { gateway } = yield* openWith(
        {
          computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
          file,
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
      yield* stillIn(f, ledger, gateway, at);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: runsFor({ fast: 12, full: 40 }) } },
);
