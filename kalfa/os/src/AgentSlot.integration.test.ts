// Ticket 4387: a project's agents plug in through a slot of their own. S13, on the project that `kalfa project serve`
// opens: a real file, `setUp` and then `host`, and a laptop over a real socket.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { AgentId, Signed } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { ConnectWait } from "@kalfa/transport";
import {
  Arbitrary,
  Context,
  Effect,
  Equal,
  Option,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";

import { approve } from "./AccessFile.test-support.ts";
import { saver } from "./AccessSetup.ts";
import { signedPair, standIn } from "./AgentDesk.test-support.ts";
import { settings } from "./HostSettings.ts";
import { implementation as interpreter } from "./InterpreterBuild.ts";
import { membership } from "./MiniMember.ts";
import { host } from "./MiniReceiver.ts";
import { loopback, scratch, seed } from "./node.test-support.ts";
import { Computer, openWith, prepare as personal, setUp } from "./node.ts";
import { native, source, version } from "./Pack.test-support.ts";
import { openPersonal } from "./Personal.ts";
import { prepare, type ProjectAgents, type ProjectPrograms } from "./Project.ts";
import type { ProjectPlace } from "./ProjectSetup.ts";
import { dial } from "./ProjectTLS.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { once } from "./Up.ts";

const text = [
  "[access]",
  'repository = "acme/shop"',
  "rooms = []",
  "roles = []",
  "relationships = []",
  'controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }',
].join("\n");
const slotVersion = version(7);
const contract = {
  role: "agents",
  operation: "turn",
  path: [],
  version: "1",
  input: Schema.Int,
  answer: Schema.Void,
  events: {},
} as const;
interface Turns {
  readonly Turns: unique symbol;
}
const Turns = Context.Service<Turns, Program.Provider<typeof contract>>("test/slot/Turns");
const declaration = Program.make("agent", {
  args: { agent: AgentId },
  inputs: { ask: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [{ service: Turns, contract }],
});

const decode = Schema.decodeUnknownSync(Signed.Json);
const unused = Turns.of({ contract, call: () => Effect.die("the host of whoever summoned") });

it.live.prop(
  "S13 the agent program and its host come from the slot, over two opens, and without the slot a summon says there are no agents",
  {
    id: draws.id,
    word: draws.word,
    slot: Arbitrary.schema(Schema.Boolean),
    harnesses: Arbitrary.schema(Schema.Literals([0, 1, 1])),
  },
  ({ slot, harnesses, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* fixture({ ...drawn, order: true });
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      const folder = yield* scratch;
      const file = join(folder, "history.db");
      // The file is this computer's first, and then holds the members.
      yield* Effect.scoped(
        openWith({ file, computer, senders: [f.host], programs: [] }, () =>
          Effect.succeed(Context.empty()),
        ),
      );
      yield* seed(file, f.ledger);
      const inits: string[] = [];
      const implementation = Program.implement(declaration, {
        init: () => Effect.sync(() => void inits.push("agent")),
        inputs: { ask: () => Effect.void },
      });
      const program = Result.getOrThrow(Program.bind({ declaration, implementation }));
      const desk = standIn({ harnesses: harnesses ? ["claude_code"] : [] });
      const opened: Parameters<ReturnType<ProjectAgents<ProjectPlace>["make"]>["desk"]>[1][] = [];
      const files = [native("worker", source("worker", "v1", []), version(1))];
      const programs: ProjectPrograms<ProjectPlace> = {
        packs: [{ name: "sample", files, documents: [] }],
        hosts: [],
        ...(slot
          ? {
              agents: {
                version: slotVersion,
                turns: {
                  admissions: [],
                  install: () =>
                    Effect.succeed(
                      Context.make(Turns, Turns.of({ contract, call: () => Effect.void })),
                    ),
                },
                make: () => ({
                  program,
                  desk: (_place, agents) => {
                    opened.push(agents);
                    return Effect.succeed(desk.desk);
                  },
                }),
              },
            }
          : {}),
      };
      const prepared = yield* prepare<ProjectPlace>(programs, {
        restart: ProcessLedger.restartAfter([10]),
        // This pack has no script, so nothing runs with it.
        scripts: {
          interpreter: { version: version(8), implementation: interpreter },
          project: f.project,
          computer: f.computer,
        },
      });
      const access = yield* setUp({
        file,
        computer,
        sender: f.host,
        approved: approve(text),
        installed: prepared.changes,
      });
      const place = {
        project: f.project,
        computer: computer.place,
        repository: access.repository,
        settings: folder,
        git: join(folder, "repository.git"),
      };
      const open = host(computer, f.host, folder, { prepared, place, access }).pipe(
        // Fixed: an open that waits for itself never ends, and this names it.
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () => Effect.die(new Error("the project did not open")),
        }),
      );
      yield* loopback;
      const home = yield* scratch;
      const laptop = yield* personal(f.project, f.member, f.other, home);
      const at = { name: "laws", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const agent = Process.Name.make(f.member + "/scout0");
      const rights = {
        agent: AgentId.make("agent-0"),
        taken: { relation: "agentUser", subject: "agent:agent-0" },
      };
      let first: typeof Process.Id.Type | undefined;
      for (const turn of [0, 1])
        yield* Effect.gen(function* () {
          const { gateway } = yield* open;
          yield* gateway.register(laptop);
          const input = JSON.stringify(yield* turn ? gateway.listen(at) : gateway.setup(at));
          const config = yield* settings;
          const dialing = dial(config.connectWait);
          const link = yield* once(yield* openPersonal(home), input, dialing).pipe(
            Effect.provide(ConnectWait.layer(config.connectWait)),
          );
          const signed = yield* signedPair(f.project, "agent-" + turn, "scout" + turn, f.other);
          const ask = {
            _tag: "summonAgent",
            ...signed,
            harness: "claude_code",
            model: "m",
          } as const;
          const answer = yield* link.exchange(ask);
          expect(answer).toEqual(
            slot && harnesses
              ? { _tag: "agentRuns", takesTurns: false }
              : { _tag: "agentRefused", reason: "noAgents" },
          );
          const given = opened.pop();
          expect(given === undefined).toBe(!slot);
          if (!given) return;
          if (turn && !harnesses) {
            // An agent from before the project took its harnesses away: its person still finds it, and ends it.
            yield* (yield* membership(given.ledger)).submit(decode(signed.joined));
            const { harness: _, model: __, _tag, ...pair } = ask;
            const { name, ...stop } = pair;
            expect(yield* link.exchange({ _tag: "agent", name })).toEqual({
              _tag: "agentFound",
              had: false,
              agent: { id: signed.id },
            });
            expect(yield* link.exchange({ _tag: "stopAgent", ...stop, how: "stop" })).toEqual({
              _tag: "agentEnded",
            });
          }
          const { home: own, services, ledger } = given;
          const process = Context.get(services, Process);
          if (!turn) {
            // Joined already when the desk took the summon. The same change again adds nothing.
            yield* (yield* membership(ledger)).submit(decode(signed.joined));
            const started = yield* process
              .startChild(
                {
                  name: agent,
                  program,
                  args: { agent: signed.id },
                  room: yield* own.room(signed.id),
                  version: slotVersion,
                },
                { id: "start", caller: own.caller, root: own.root, retryOnPending: true },
              )
              .pipe(
                // What the project gives the agent wins over this, as with a real summon.
                Effect.provideService(Turns, unused),
                Effect.provideContext(services),
              );
            if (started._tag !== "started") return yield* Effect.die(started);
            first = started.id;
          }
          // Its person takes one right after the first open. The second open and a repeated summon do not bring it back.
          const about = { object: "room:" + (yield* own.room(rights.agent)), ...rights.taken };
          if (!turn) {
            const save = yield* saver(f.project, f.guest);
            yield* ledger.transaction((tx) =>
              save(tx)(Permissions.STREAM, { type: "Delete", body: about }),
            );
          }
          yield* own.room(rights.agent);
          const saved = yield* Stream.runCollect(ledger.read(Permissions.STREAM, Revision.make(0)));
          expect(
            saved.filter((row) => Equal.equals(row.body, about)).map(({ type }) => type),
          ).toEqual(["Write", "Delete"]);
          // The second open takes the agent back: the same start, with the program and the host of the slot.
          const live = yield* Effect.repeat(process.whereis(agent), {
            until: Option.isSome,
            schedule: Schedule.spaced("10 millis"),
            times: 200,
          });
          expect(Option.getOrUndefined(live)?.id).toBe(first);
        }).pipe(Effect.scoped);
      expect(inits).toHaveLength(slot ? 1 : 0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: runsFor({ fast: 6, full: 20 }) }, timeout: 60_000 },
);
