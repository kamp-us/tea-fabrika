import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Sender } from "@kalfa/identity";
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

// Plants: open the home rooms for any sender, or for mail from others.
it.live("J2 a joined laptop's home opens for its own person alone, and other rooms as before", () =>
  Effect.gen(function* () {
    const { f, binding, runner, calls, ledger } = yield* joined(draw);
    const { sender } = binding;
    const state = (door: SendDoor["Service"]) =>
      runner
        .files!.read({ room: "home", name: "profile.fab" })
        .pipe(Effect.provideService(SendDoor, door), Effect.result);
    expect((yield* state(calls.door))._tag).toBe("Success");
    const agent = Sender.cases.agent.make({
      ...(yield* f.summon),
      actsFor: sender.actsFor,
    });
    // Mail that comes in is checked at the door of its own senders.
    for (const chain of [[sender], [agent, sender], [f.guest]] as const)
      expect(yield* state(localDoor(f.project, place, chain))).toMatchObject({
        failure: {
          reason: chain.length === 1 && chain[0] === sender ? "denied" : "unauthenticated",
        },
      });
    const { gate } = yield* ledger.transaction((tx) => calls.door(tx));
    for (const room of ["home", "home-bin"])
      expect(Result.isSuccess(gate.check(room, "write"))).toBe(true);
    for (const room of ["homes", "nowhere"])
      expect(Result.isFailure(gate.check(room, "read"))).toBe(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
