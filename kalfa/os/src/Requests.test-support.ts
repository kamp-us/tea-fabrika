import { expect } from "@effect/vitest";
import { Effect, Option } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { interrupt } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { decisions, setupOwner } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";

export const missingReply = Effect.fnUntraced(function* (
  draw: Parameters<typeof setupOwner>[0],
  after = true,
) {
  const f = yield* setupOwner(draw);
  const local = yield* f.memory();
  const host = yield* projectHost(f.ledger, f.installed.computer, f.root, f.installed.programs, {
    rooms: local.rooms,
    options: f.options,
  });
  const computer = Effect.gen(function* () {
    const a = yield* laptop(f.owner);
    const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
    const binding = yield* host.register(prepared);
    const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
    const calls = routing({
      ledger: a.ledger,
      computer: { project: f.project, place },
      root: prepared.issuer,
      binding,
      programs: [],
      senders: [binding.sender],
    });
    return { ...a, link, calls };
  });
  const old = yield* computer;
  const lost = interrupt(old.link, "commit", after);
  const prompt = yield* local.prompt(f.path, { remote: old.calls.remote(lost.link) });
  const source = "  ci  --ticket " + draw.id + " as after ";
  expect((yield* prompt.line("from /bin use ci"))._tag).toBe("local");
  expect((yield* prompt.line(source))._tag).toBe("pending");
  const again = Effect.gen(function* () {
    yield* decisions(f.ledger, 1);
    const child = (yield* local.rooms.local(f.room, "after"))!;
    expect((yield* local.exec("@after finish"))._tag).toBe("accepted");
    yield* Effect.repeat(local.registry.whereis(child.to.name), { until: Option.isNone });
    expect((yield* local.exec(f.second))._tag).toBe("accepted");
    yield* decisions(f.ledger, 2);
    const replacement = yield* computer;
    const recorded = interrupt(replacement.link, "receive", false);
    const remote = replacement.calls.remote(recorded.link);
    return { child, replacement, recorded, remote };
  });
  return { f, local, old, lost, source, again };
});
