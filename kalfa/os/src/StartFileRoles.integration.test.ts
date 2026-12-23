import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { build, native, root, script, source } from "./Pack.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { prepareStartup } from "./StartFile.ts";
import { depth, draws } from "./Tree.test-support.ts";

const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
const tips = { ...watch, role: "tips", path: ["tips"], operation: "read_tips" } as const;
const feed = { ...watch, role: "feed", path: ["feed"], operation: "read_feed" } as const;
/** Nobody on this host gives it. */
class Feed extends Context.Service<Feed, Program.Provider<typeof feed>>()(
  "start-file-roles-test/feed",
) {}
/** This host gives it with a part that the step does not list. */
class Tips extends Context.Service<Tips, Program.Provider<typeof tips>>()(
  "start-file-roles-test/tips",
) {}
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "start-file-roles-test/watch",
) {}

// Plants: give the prompt no way to the start file (main); fill the role with the process of the first open by a remembered id;
// take the project's own service for a step also when it has a part that the step does not list.
// Live: the real host waits for its clock now and then, and nothing here moves a test clock.
it.live.prop(
  "R11 property: on an installed host a typed line and a role nobody chose get the process the real start file started, by its saved id, a role that only a step names is left to the project when it answers that itself with no part the step does not list, all also after the file is closed and opened again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { spec, setup: inputs } = source("pull", "pull", []);
      const needs = {
        pull: [{ service: Watch, contract: watch }],
        sip: [{ service: Feed, contract: feed }],
        nap: [{ service: Tips, contract: tips }],
      } as const;
      const pull = Program.make("pull", { ...spec, needs: needs.pull });
      const sip = Program.make("sip", { ...spec, needs: needs.sip });
      const nap = Program.make("nap", { ...spec, needs: needs.nap });
      const pack = yield* build([
        script("fills", "use @own\nfrom . use pull\npull with { changes: @own } as p"),
        script("picks", "use @any\nfrom . use pull\npull with { changes: @any } as p"),
        // Roles that no script names: this host answers the first one itself, and has nothing for the second.
        script("given", "from . use pull\npull as p"),
        script("needy", "from . use sip\nsip as s"),
        // This host's own service for it has a part more, so it does not fit.
        script("spare", "from . use nap\nnap as n"),
        native("nap", { declaration: nap, implementation: Program.implement(nap, inputs) }),
        native("pull", { declaration: pull, implementation: Program.implement(pull, inputs) }),
        native("sip", { declaration: sip, implementation: Program.implement(sip, inputs) }),
      ]);
      const services = yield* assemble("services", [
        native("listener", source("listener", "listener", [], [watch, feed, tips])),
      ]).pipe(Effect.provide(Digest.layerWebCrypto));
      for (const change of [...pack.changes, ...services.changes]) yield* f.change(change);
      yield* f.grant("packs", "user", f.them);
      const { tree, sendDoor } = yield* f.bind([f.guest]);
      const prepare = (name: string) =>
        Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, tree));
      const plans = {
        fills: yield* prepare("fills"),
        picks: yield* prepare("picks"),
        given: yield* prepare("given"),
        needy: yield* prepare("needy"),
        spare: yield* prepare("spare"),
      };
      const all = Object.values(plans);
      const installation = yield* prepareStartup({
        packs: [services],
        changes: [],
        direct: [],
        restart: ProcessLedger.restartAfter([0, 0]),
      });
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = openWith(
        {
          ...f.installed,
          file,
          senders: [f.guest],
          programs: [...new Set(all.flatMap((plan) => [...plan.programs]))],
          versions: new Map(all.flatMap((plan) => [...plan.versions])),
          startup: { installation, grants: () => true },
        },
        (active) => {
          ledger = active.ledger;
          // A project with scripts opens only when its installer gives them the tree.
          const own = Context.make(Watch, { contract: watch, call: Effect.succeed });
          const more = { contract: tips, call: Effect.succeed, watch: Context.get(own, Watch) };
          return Effect.succeed(own.pipe(Context.add(Tips, more), Context.add(Tree, tree)));
        },
      );
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      yield* session(host);
      yield* seed(file, f.ledger);
      /** Each line, and the role and the process its script gets. */
      const lines = [
        ["fills as one", ["own", "own"]],
        ["picks with { any: @own } as two", ["any", "own"]],
        ["given as three"],
        ["needy as four", ["feed", "feed"]],
        ["spare as five", ["tips", "tips"]],
      ] as const;
      const ids: Record<string, string> = {};
      const names = ["own", "changes", "feed", "tips"];
      for (const open of ["first", "again"])
        yield* session(
          Effect.gen(function* () {
            const p = yield* host;
            const reports = yield* p.startup!.deploySource(
              "from /packs/services use listener" +
                names.map((name) => "\nsummon listener as " + name).join(""),
            );
            for (const [i, name] of names.entries()) {
              const { id } = reports[i]!.actual!;
              expect((ids[name] ??= id)).toBe(id);
            }
            // No `top`: the installed product gives its prompts no lookup of their own either.
            const prompt = yield* p
              .fabsh({
                packs: new Map([["sample", pack]]),
                script: ({ name }) => Effect.succeed(plans[name as "fills"].declaration),
              })
              .prompt(f.path);
            for (const [i, [line, lent]] of (draw.order ? lines : lines.toReversed()).entries()) {
              status(yield* prompt.line("from /packs/sample use " + line.split(" ")[0]), "local");
              const typed = line + "_" + open;
              status(yield* prompt.line(typed, delivery(open + i)), "accepted");
              const sent = (yield* p.find()).at(-1)!;
              const started = yield* Effect.repeat(p.step(sent.send), { until: (v) => !!v });
              if (started?.result._tag !== "started") return yield* Effect.die(started);
              const { name } = started.result.to;
              const [start] = yield* read(ledger, ProcessLedger.streamOf(name));
              expect(start!.body).toMatchObject({
                args: {
                  borrowed: lent ? [{ role: lent[0], name: lent[1], id: ids[lent[1]] }] : [],
                },
              });
            }
          }),
        );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
