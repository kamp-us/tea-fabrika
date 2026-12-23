import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { ConnectWait } from "@kalfa/transport";
import { Context, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import { maxAge, wire as saved } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { settings } from "./HostSettings.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, loopback, scratch, seed } from "./node.test-support.ts";
import { Computer, openWith, prepare as personal } from "./node.ts";
import { build, native, root, script, source, version } from "./Pack.test-support.ts";
import { decisions, setup } from "./RoomFlow.test-support.ts";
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
const feed = { ...watch, role: "feed", path: ["feed"], operation: "read_feed" } as const;
/** Nobody on this host gives it. */
class Feed extends Context.Service<Feed, Program.Provider<typeof feed>>()(
  "start-file-roles-test/feed",
) {}
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "start-file-roles-test/watch",
) {}

const Step = Schema.Struct({
  result: Schema.TaggedStruct("started", {
    to: Schema.Struct({ name: Process.Name, id: Process.Id }),
  }),
});

// Nothing is handed to a prompt here, as the installed product hands nothing over: the scripts are those of the project's installation.
// Plants: give the prompt no way to the start file (main); fill the role with the process of the first open by a remembered id; give the
// prompts of the project, or the laptop's, no scripts (main).
// Live: the real host waits for its clock now and then, and nothing here moves a test clock.
it.live.prop(
  "R11 property: on an installed host a typed line and a role nobody chose get the process the real start file started, by its saved id, a role that only a step names is left to the project when it answers that itself, all also after the file is closed and opened again, and a joined laptop gets the same for the same line",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { spec, setup: inputs } = source("pull", "pull", []);
      const needs = {
        pull: [{ service: Watch, contract: watch }],
        sip: [{ service: Feed, contract: feed }],
      } as const;
      const seconds = 30 + draw.word;
      const slow = Program.make("slow", { ...spec, args: { age: Schema.Duration } });
      const pull = Program.make("pull", { ...spec, needs: needs.pull });
      const sip = Program.make("sip", { ...spec, needs: needs.sip });
      const pack = yield* build([
        script("fills", "use @own\nfrom . use pull\npull with { changes: @own } as p"),
        script("picks", "use @any\nfrom . use pull\npull with { changes: @any } as p"),
        // Roles that no script names: this host answers the first one itself, and has nothing for the second.
        script("given", "from . use pull\npull as p"),
        script("needy", "from . use sip\nsip as s"),
        // Its line leaves the age out, so the project's own value counts.
        script("aged", "use @own\nfrom . use slow\nargs --age = @own.maxAge\nslow --age $age as p"),
        native("slow", { declaration: slow, implementation: Program.implement(slow, inputs) }),
        native("pull", { declaration: pull, implementation: Program.implement(pull, inputs) }),
        native("sip", { declaration: sip, implementation: Program.implement(sip, inputs) }),
      ]);
      const listener = source("listener", "listener", [], [watch, feed, maxAge]);
      const services = yield* assemble("services", [native("listener", listener, version(7))]).pipe(
        Effect.provide(Digest.layerWebCrypto),
      );
      for (const change of [...pack.changes, ...services.changes]) yield* f.change(change);
      yield* f.grant("packs", "user", f.them);
      const { tree, sendDoor } = yield* f.bind([f.guest]);
      const registration = "/packs/services/listener";
      const room = services.changes.find(({ entry }) => entry.name === "listener")!.parent;
      const own = { declaration: listener.declaration, registration, version: version(7), room };
      const installation = yield* prepareStartup({
        packs: [pack, services],
        script: ({ path }) =>
          Script.prepare(
            pack,
            root,
            path.slice(root.length + 1),
            // Only a script that asks the role for an age is checked with the program that answers.
            new Map(path === root + "/aged" ? [["own", own]] : []),
          ).pipe(Effect.provideService(Tree, tree), Effect.orDie),
        changes: [],
        direct: [],
        restart: ProcessLedger.restartAfter([0, 0]),
      });
      const accepted = {
        program: registration,
        operation: maxAge.operation,
        version: version(7),
        answer: saved(seconds),
        source: "project file" as const,
      };
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = openWith(
        {
          ...f.installed,
          file,
          senders: [f.guest],
          programs: [],
          versions: new Map(),
          startup: { installation, grants: () => true },
        },
        (active) => {
          ledger = active.ledger;
          // A project with scripts opens only when its installer gives them the tree.
          const own = Context.make(Watch, { contract: watch, call: Effect.succeed });
          return Effect.succeed(Context.add(own, Tree, tree));
        },
      );
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      yield* session(host);
      yield* seed(file, f.ledger);
      yield* loopback;
      const home = yield* scratch;
      const joining = yield* personal(f.project, f.member, f.laptopKey, home);
      /** A computer that joined the project, with a room of the project open. */
      const joined = Effect.fnUntraced(function* ({ gateway }: Effect.Success<typeof host>) {
        if (!gateway) return yield* Effect.die("no gateway");
        const binding = yield* gateway.register(joining);
        const at = { name: "laws", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
        const connection = JSON.stringify(yield* gateway.setup(at));
        const computer = Computer.cases.personal.make({
          project: f.project,
          place: Process.Place.make("personal"),
          owner: binding.sender.actsFor,
        });
        const laptop = yield* openWith(
          { computer, file: home + "/history.db", programs: [], senders: [binding.sender] },
          () => Effect.succeed(Context.empty()),
        );
        const calls = yield* laptop.attach(binding, []);
        const { remote } = yield* calls.connect(connection);
        const ask = Effect.provideService(SendDoor, calls.door);
        const prompt = yield* ask(laptop.fabsh({ remote }).prompt(f.path));
        return (...line: Parameters<typeof prompt.line>) => ask(prompt.line(...line));
      });
      /** Each line, and the role and the process its script gets. */
      const lines = [
        ["fills as one", ["own", "own"]],
        ["picks with { any: @own } as two", ["any", "own"]],
        ["given as three"],
        ["needy as four", ["feed", "feed"]],
        ["aged as five", ["own", "own"]],
      ] as const;
      const ids: Record<string, string> = {};
      const names = ["own", "changes", "feed"];
      for (const open of ["first", "again"])
        yield* session(
          Effect.gen(function* () {
            const p = yield* host;
            const reports = yield* p.startup!.deploySource(
              "from /packs/services use listener" +
                names.map((name) => "\nsummon listener as " + name).join(""),
              [accepted],
            );
            for (const [i, name] of names.entries()) {
              const { id } = reports[i]!.actual!;
              expect((ids[name] ??= id)).toBe(id);
            }
            const prompt = yield* p.fabsh({}).prompt(f.path);
            const places = { project: prompt.line, laptop: yield* joined(p) };
            for (const [place, type] of Object.entries(places))
              for (const [line, lent] of draw.order ? lines : lines.toReversed()) {
                const typed = `${line}_${open}_${place}`;
                status(yield* type("from /packs/sample use " + line.split(" ")[0]), "local");
                const before = (yield* read(ledger, "os/steps")).length;
                status(yield* type(typed, delivery(typed)), "accepted");
                const { result } = Schema.decodeUnknownSync(Step)(
                  (yield* decisions(ledger, before + 1)).at(-1),
                );
                const [start] = yield* read(ledger, ProcessLedger.streamOf(result.to.name));
                expect(start!.body, typed).toMatchObject({
                  args: {
                    borrowed: lent ? [{ role: lent[0], name: lent[1], id: ids[lent[1]] }] : [],
                  },
                });
                if (!line.startsWith("aged")) continue;
                const child = ProcessLedger.streamOf(Script.childName(result.to.id, 0));
                const [step] = yield* Effect.repeat(read(ledger, child), {
                  until: (rows) => rows.length > 0,
                });
                expect(step!.body, typed).toMatchObject({ args: { age: saved(seconds) } });
              }
          }).pipe(Effect.provide(ConnectWait.layer((yield* settings).connectWait))),
        );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
