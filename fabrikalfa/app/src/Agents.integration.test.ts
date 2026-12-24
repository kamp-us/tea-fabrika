// Ticket 4387: this app's agents on a project's own file, installed as `Programs.ts` names them: what "runs" means, and that the closed host of turns lets the project open again.
import { join } from "node:path";
import { inspect } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import { Membership } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { RemoteLedger } from "@kalfa/ledger";
import { SendDoor } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import type { ProjectRefused } from "@kalfa/os/command";
import * as Node from "@kalfa/os/node";
import { listen } from "@kalfa/os/socket";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Context,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";
import { SocketServer } from "effect/socket";

import { asked } from "./Agents.test-support.ts";
import { sockets } from "./AgentsCalls.ts";
import { noSessions } from "./AgentsSocket.test-support.ts";
import { serveAgents } from "./AgentsSocket.ts";
import { computer, mounted, place, project, read } from "./CI.test-support.ts";
import { programs } from "./Programs.ts";

const slot = programs.agents!;
const restart = ProcessLedger.restartAfter([10]);
type Install = typeof slot.turns.install;
/** Opens the project with this app's agents, as an installed one does, and makes its desk. */
const open = Effect.fnUntraced(function* (
  file: string,
  caller: Effect.Success<ReturnType<typeof mounted>>["caller"],
  over: { version?: string; settings?: string } = {},
) {
  const { program, desk } = slot.make(restart);
  // One place object for both, as the installed project has.
  const at = { project, ...over } as Parameters<Install>[0];
  const asks: Agent.TurnOperation[] = [];
  let given: Node.ProjectHost | undefined;
  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [program],
      versions: new Map([[program, over.version ?? slot.version]]),
      senders: [caller],
    },
    (host) =>
      Effect.gen(function* () {
        given = host;
        // Each host of the list gets the project's paid turns ready made. An agent here pays for none.
        const made = host.turns({
          budget: () => Result.succeed(undefined),
          current: () => Result.fail("An agent takes no turn yet."),
        });
        const { own } = made;
        if (!own) return yield* Effect.die("the project was not opened with one key");
        const services = yield* slot.turns.install(at, { ...host, turns: { ...made, own } });
        const turns = Context.getUnsafe(services, Agent.Turns);
        // It passes every question on, and keeps what was asked.
        return Context.make(
          Agent.Turns,
          Agent.Turns.of({
            ...turns,
            call: (operation) => {
              asks.push(operation);
              return turns.call(operation);
            },
          }),
        );
      }).pipe(Effect.orDie),
  );
  const { ledger, agents } = given!;
  const host = yield* agents!;
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  return { runner, ledger, members, asks, host, desk: yield* desk(at, { ...host, ledger }) };
});
const word = Schema.String.check(Schema.isPattern(/^\S{1,40}$/u));
const draws = { model: word, effort: Schema.optionalKey(word) };
const options = { arbitrary: { runs: runsFor({ fast: 3, full: 8 }) }, timeout: 60_000 };
const services = Layer.merge(NodeServices.layer, Digest.layerWebCrypto);
/** A project's own file with one person's agent `scout` on it. */
const summoned = Effect.fnUntraced(function* (settings: { model: string; effort?: string }) {
  const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const file = join(home, "project.db");
  const { caller, device } = yield* mounted(file, yield* assemble("fabrika", []), true);
  if (!device) return yield* Effect.die("no device");
  const { given, ask } = yield* asked(project, device, { id: "one", name: "scout", ...settings });
  const name = Process.Name.make(caller.actsFor + "/scout");
  return { file, caller, device, given, ask, name };
});
/** The project's own file in a private folder, with these harnesses. The image is here too: only the agents process reads that one. */
const approved = Effect.fnUntraced(function* (harnesses: string) {
  // A private socket is refused if others could reach it for a moment. The installed kalfa sets this first of all.
  yield* Effect.acquireRelease(
    Effect.sync(() => process.umask(0o077)),
    (old) => Effect.sync(() => process.umask(old)),
  );
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped({ prefix: "slot-" });
  yield* fs.makeDirectory(join(folder, ".kalfa"));
  yield* fs.writeFileString(join(folder, ".kalfa", "kalfa.toml"), harnesses);
  return folder;
});
/** Sends the agent one prompt under this reference, as whoever asks for its turn does. */
const prompt = Effect.fnUntraced(function* (
  { runner, host }: Pick<Effect.Success<ReturnType<typeof open>>, "runner" | "host">,
  at: Effect.Success<ReturnType<typeof summoned>>,
  reference: string,
) {
  const { id } = Option.getOrThrow(yield* runner.whereis(at.name));
  const to = { name: at.name, id: id!, computer: place, room: yield* host.home.room(at.ask.id) };
  const sent = yield* runner
    .submit(to, Program.DeliveryId.make("ask"), { _tag: "prompt", data: { reference } })
    .pipe(Effect.provideService(SendDoor, SendDoor.bound(project, place, [at.caller])));
  expect(sent).toMatchObject({ _tag: "accepted" });
  return to.id;
});

it.live.prop(
  "S6 a summon says that the agent runs only while its process is live",
  draws,
  (settings) =>
    Effect.gen(function* () {
      const at = yield* summoned(settings);
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const { desk, members, runner } = yield* open(at.file, at.caller);
          expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
          return Option.getOrThrow(yield* runner.whereis(at.name)).id;
        }),
      );
      // An app whose agent program was raised takes no older agent back.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { desk, members, runner } = yield* open(at.file, at.caller, {
            version: "2".padStart(64, "0"),
          });
          expect(yield* runner.whereis(at.name)).toEqual(Option.none());
          expect(yield* desk.summon(members, at.given, at.ask)).toBe("down");
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { desk, members, runner } = yield* open(at.file, at.caller);
          expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
          expect(Option.getOrThrow(yield* runner.whereis(at.name)).id).toBe(first);
          // A stop that is cut between the end of the process and the leave.
          const cut = Membership.of({ ...members, submit: () => Effect.die("cut") });
          expect(Exit.hasDies(yield* Effect.exit(desk.end(cut, at.given, at.ask, "stop")))).toBe(
            true,
          );
          expect(yield* desk.summon(members, at.given, at.ask)).toBe("down");
          expect(yield* desk.end(members, at.given, at.ask, "stop")).toBe("ended");
          expect(yield* desk.summon(members, at.given, at.ask)).toBe("changed");
          const next = yield* asked(project, at.device, { id: "two", name: "scout", ...settings });
          expect(yield* desk.summon(members, next.given, next.ask)).toBe("runs");
          expect(Option.getOrThrow(yield* runner.whereis(at.name)).id).not.toBe(first);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(services)),
  options,
);

it.live.prop(
  "S8 a summon asks for no turn, and after a prompt the project opens twice more with the same agent",
  draws,
  (settings) =>
    Effect.gen(function* () {
      const at = yield* summoned(settings);
      const id = yield* Effect.scoped(
        Effect.gen(function* () {
          const { desk, members, runner, asks, host } = yield* open(at.file, at.caller);
          expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
          expect(asks).toEqual([]);
          const live = Option.getOrThrow(yield* runner.whereis(at.name));
          const to = {
            name: at.name,
            id: live.id!,
            computer: place,
            room: yield* host.home.room(at.ask.id),
          };
          const sent = yield* runner
            .submit(to, Program.DeliveryId.make("ask"), {
              _tag: "prompt",
              data: { reference: "0d0b7a7e-55a4-4d55-9f55-0b1f8d2c7e02" },
            })
            .pipe(Effect.provideService(SendDoor, SendDoor.bound(project, place, [at.caller])));
          expect(sent).toMatchObject({ _tag: "accepted" });
          yield* Effect.repeat(
            Effect.sync(() => asks.length),
            { until: (count) => count > 0, schedule: Schedule.spaced("10 millis") },
          );
          return to.id;
        }),
      );
      for (const _ of [1, 2])
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { desk, members, runner, ledger } = yield* open(at.file, at.caller).pipe(
              // Fixed: an open that waits for an answer nobody gives never ends, and this names it.
              Effect.timeoutOrElse({
                duration: "10 seconds",
                orElse: () => Effect.die(new Error("the project did not open")),
              }),
            );
            expect(Option.getOrUndefined(yield* runner.whereis(at.name))?.id).toBe(id);
            expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
            const rows = yield* read(ledger, ProcessLedger.streamOf(at.name));
            expect(rows.filter(({ type }) => type === "starting")).toHaveLength(1);
          }),
        );
    }).pipe(Effect.scoped, Effect.provide(services)),
  options,
);

/** A stand-in for the agents process, on its real socket. It says yes to every call, and keeps what it heard. */
const agentsProcess = Effect.fnUntraced(function* (folder: string) {
  const heard: unknown[] = [];
  const never = () => Effect.die("not asked");
  yield* serveAgents(
    {
      call: ({ _tag, reference }) => {
        heard.push([_tag, reference]);
        return Effect.succeed(true);
      },
      retire: (one) => Effect.sync(() => void heard.push(one)),
      issue: never,
      resume: never,
      ...noSessions,
    },
    () => Effect.void,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets.agents)));
  const until = (count: number) =>
    Effect.repeat(
      Effect.sync(() => heard.length),
      { until: (now) => now >= count, schedule: Schedule.spaced("10 millis") },
    );
  return { heard, until };
});
const reference = "0d0b7a7e-55a4-4d55-9f55-0b1f8d2c7e02";
const harness =
  '[agents.harnesses]\nclaude_code = ["/bin/agent"]\nmy_own = ["/bin/other", "--flag"]\n';

// Plants: give the desk the closed host; give the program the closed host.
it.live.prop(
  "S13 with approved harnesses the desk names them, and a prompt and a stop reach the agents process through one host",
  { ...draws, how: Schema.Literals(["stop", "kill"]) },
  ({ how, ...settings }) =>
    Effect.gen(function* () {
      const folder = yield* approved(harness);
      const at = yield* summoned(settings);
      const { desk, members, runner, host } = yield* open(at.file, at.caller, { settings: folder });
      expect([desk.harnesses, desk.takesTurns]).toEqual([["claude_code", "my_own"], false]);
      const { heard, until } = yield* agentsProcess(folder);
      expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
      const start = yield* prompt({ runner, host }, at, reference);
      yield* until(1);
      expect(heard).toEqual([["prompt", reference]]);
      expect(yield* desk.end(members, at.given, at.ask, how)).toBe("ended");
      yield* until(2);
      expect(heard.slice(1)).toEqual([{ start, how }]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  options,
);

// Plant: ask the agents process in `install`.
it.live(
  "S14 with approved harnesses and no agents process, a project whose prompt was cut in the hand-over opens again in under ten seconds, and the same agent runs once that process answers, or ends when it is stopped",
  () =>
    Effect.gen(function* () {
      for (const then of ["answered", "stopped"] as const)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const folder = yield* approved(harness);
            const at = yield* summoned({ model: "fast-one" });
            const id = yield* Effect.scoped(
              Effect.gen(function* () {
                const first = yield* open(at.file, at.caller, { settings: folder });
                expect(yield* first.desk.summon(first.members, at.given, at.ask)).toBe("runs");
                const id = yield* prompt(first, at, reference);
                yield* Effect.repeat(
                  Effect.sync(() => first.asks.length),
                  { until: (count) => count > 0, schedule: Schedule.spaced("10 millis") },
                );
                return id;
              }),
            );
            const again = open(at.file, at.caller, { settings: folder }).pipe(
              Effect.timeoutOrElse({
                duration: "10 seconds",
                orElse: () => Effect.die(new Error("the project did not open")),
              }),
            );
            // Nobody answers this one at all.
            yield* Effect.scoped(again);
            const { runner, desk, members } = yield* again;
            if (then === "stopped") {
              const ended = desk.end(members, at.given, at.ask, "stop").pipe(
                Effect.timeoutOrElse({
                  duration: "10 seconds",
                  orElse: () => Effect.die(new Error("the stop waited")),
                }),
              );
              expect(yield* ended).toBe("ended");
              return expect(yield* runner.whereis(at.name)).toEqual(Option.none());
            }
            const { heard } = yield* agentsProcess(folder);
            const live = yield* runner
              .whereis(at.name)
              .pipe(
                Effect.repeat({ until: Option.isSome, schedule: Schedule.spaced("10 millis") }),
                Effect.timeout("10 seconds"),
              );
            expect(Option.getOrThrow(live).id).toBe(id);
            // The cut step is not done twice: it hands over the prompt that it was cut in.
            expect(heard).toEqual([["prompt", reference]]);
          }),
        );
    }).pipe(Effect.provide(services)),
  90_000,
);

// Plants: serve the socket also without harnesses; raise the version of the agent program with the rows.
it.live(
  "S15 a project that approved no harness serves nothing and its agents take no turn, and once it approves one the same agent takes its turns",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      for (const text of ["", "[agents]\ncpus = 2\n"]) {
        const folder = yield* approved(text);
        const at = yield* summoned({ model: "fast-one" });
        const id = yield* Effect.scoped(
          Effect.gen(function* () {
            const { desk, members, runner } = yield* open(at.file, at.caller, { settings: folder });
            expect([desk.harnesses, desk.takesTurns]).toEqual([[], false]);
            // The project lets nobody summon here, so this stands for an agent from before.
            expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
            expect(yield* fs.readDirectory(folder)).toEqual([".kalfa"]);
            return Option.getOrThrow(yield* runner.whereis(at.name)).id;
          }),
        );
        yield* fs.writeFileString(join(folder, ".kalfa", "kalfa.toml"), harness);
        const { desk, members, runner, host } = yield* open(at.file, at.caller, {
          settings: folder,
        });
        expect(yield* desk.summon(members, at.given, at.ask)).toBe("runs");
        const { heard, until } = yield* agentsProcess(folder);
        expect(yield* prompt({ runner, host }, at, reference)).toBe(id);
        yield* until(1);
        expect(heard).toEqual([["prompt", reference]]);
      }
    }).pipe(Effect.scoped, Effect.provide(services)),
  30_000,
);

// Plant: leave the refusal of the socket as it is.
it.live("S17 a project that cannot open its socket stops its start, and says what to do", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const settings = yield* approved(harness);
    // A folder that others may look into holds no private socket.
    yield* fs.chmod(settings, 0o755);
    const at = yield* summoned({ model: "fast-one" });
    const { cause } = (yield* Effect.flip(
      Effect.scoped(open(at.file, at.caller, { settings })),
    )) as Node.OpenFailed;
    expect(inspect(cause && Redacted.value(cause), { depth: 9 })).toContain(
      "Stop any other kalfa and run this again.",
    );
  }).pipe(Effect.scoped, Effect.provide(services)),
);

// Plant: take a wrong row for none.
it.live(
  "S16 a wrong row of harnesses stops the project's start with the file, the line and the key",
  () =>
    Effect.gen(function* () {
      const settings = yield* approved('[agents.harnesses]\nclaude_code = ["agent"]\n');
      const place = { project, settings } as Parameters<Install>[0];
      const refused = yield* Effect.flip(slot.turns.install(place, {} as Parameters<Install>[1]));
      expect(refused._tag).toBe("ProjectRefused");
      const { reason } = refused as ProjectRefused;
      for (const part of ["kalfa.toml, line 2", "agents.harnesses"]) expect(reason).toContain(part);
    }).pipe(Effect.scoped, Effect.provide(services)),
);
