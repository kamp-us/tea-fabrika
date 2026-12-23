// Ticket 4387: this app's agents on a project's own file, installed as `Programs.ts` names them: what "runs" means, and that the closed host of turns lets the project open again.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import { Membership } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { RemoteLedger } from "@kalfa/ledger";
import { SendDoor } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Exit, FileSystem, Layer, Option, Result, Schedule, Schema } from "effect";
import { Digest } from "effect/crypto";

import { asked } from "./Agents.test-support.ts";
import { computer, mounted, place, project, read } from "./CI.test-support.ts";
import { programs } from "./Programs.ts";

const slot = programs.agents!;
const restart = ProcessLedger.restartAfter([10]);
type Install = typeof slot.turns.install;
/** Opens the project with this app's agents, as an installed one does, and makes its desk. */
const open = Effect.fnUntraced(function* (
  file: string,
  caller: Effect.Success<ReturnType<typeof mounted>>["caller"],
  over: { version?: string } = {},
) {
  const { program, desk } = slot.make(restart);
  const nowhere = {} as Parameters<Install>[0];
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
        const services = yield* slot.turns.install(nowhere, { ...host, turns: { ...made, own } });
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
  return { runner, ledger, members, asks, host, desk: yield* desk(nowhere, { ...host, ledger }) };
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
