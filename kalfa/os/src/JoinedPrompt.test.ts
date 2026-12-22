import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, HumanId, Sender } from "@kalfa/identity";
import { Effect, Result } from "effect";

import { joined } from "./JoinedPrompt.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { place } from "./Routing.test-support.ts";
import { localDoor } from "./Routing.ts";
import { read } from "./Send.test-support.ts";
import { SendDoor } from "./Tree.ts";

// Fixed: one laptop opens files on disk and signs in, and what a person types does not change what is checked.
const draw = { id: 5, word: 7, order: false };

// Plant: give the prompt the door that knows only the laptop's own tree, as `Mini.ts` had.
it.live(
  "J1 a person on a joined laptop imports a program and starts one job, in their own name",
  () =>
    Effect.gen(function* () {
      const { f, rooms, binding, link, runner, calls } = yield* joined(draw);
      const ask = Effect.provideService(SendDoor, calls.door);
      const prompt = yield* runner
        .fabsh({ remote: calls.join(link) })
        .prompt(f.path)
        .pipe(ask);
      expect(yield* prompt.line("from /bin use ci").pipe(ask)).toEqual({ _tag: "local" });
      expect(yield* prompt.line(f.line(draw.id, "t7")).pipe(ask)).toMatchObject({
        _tag: "accepted",
      });
      const [step] = yield* decisions(f.ledger, 1);
      expect(step).toMatchObject({ senders: [binding.sender], result: { _tag: "started" } });
      expect(yield* rooms.local(f.room, "t7")).toMatchObject({ registration: "/bin/ci" });
      expect(yield* read(f.ledger, "os/sends")).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plants: let the new door open the home for any sender, answer for every room with the home's gate, or open the home in `localDoor`, which mail from others also uses.
it.live("J2 a joined laptop's home opens for its own person alone, and other rooms as before", () =>
  Effect.gen(function* () {
    const { f, binding, runner, calls, ledger } = yield* joined(draw);
    const { sender } = binding;
    const state = (door: SendDoor["Service"]) =>
      runner
        .files!.read({ room: "home", name: "profile.fab" })
        .pipe(Effect.provideService(SendDoor, door), Effect.result);
    const at = (door: SendDoor["Service"]) =>
      ledger.transaction((tx) => door(tx)).pipe(Effect.flatMap(Effect.fromResult));
    expect((yield* state(calls.door))._tag).toBe("Success");
    const agent = Sender.cases.agent.make({
      id: AgentId.make("helper"),
      name: AgentName.make("helper"),
      actsFor: sender.actsFor,
    });
    const stranger = Sender.cases.computer.make({
      key: sender.key,
      actsFor: HumanId.make("other"),
    });
    // Mail that comes in is checked at the door of its own senders, which never opens a home.
    for (const chain of [[sender], [agent, sender], [stranger]] as const) {
      const door = localDoor(f.project, place, chain);
      expect((yield* state(door))._tag).toBe("Failure");
      const { gate } = yield* at(door);
      expect(Result.isFailure(gate.check("home", "read"))).toBe(true);
    }
    const { gate } = yield* at(calls.door);
    for (const room of ["home", "home-bin"])
      expect(Result.isSuccess(gate.check(room, "write"))).toBe(true);
    // The home's gate knows no other room, so this answer comes from the laptop's own tree.
    expect(Result.isSuccess(gate.check("public", "use"))).toBe(true);
    for (const room of ["homes", "nowhere"])
      expect(Result.isFailure(gate.check(room, "read"))).toBe(true);
    // The same laptop, opened for an agent of the same person: its prompt's own door keeps the home shut.
    const other = yield* joined(draw, "helper");
    const shut = yield* other.ledger
      .transaction((tx) => other.calls.door(tx))
      .pipe(Effect.flatMap(Effect.fromResult));
    for (const room of ["home", "home-bin"])
      for (const action of ["read", "write", "use"] as const)
        expect(Result.isFailure(shut.gate.check(room, action)), room + " " + action).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
