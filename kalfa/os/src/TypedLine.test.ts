import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, HumanId, KeyId, Sender } from "@kalfa/identity";
import { defaults, EntryId, Ledger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { ownerOf, typedBy } from "./JobOwner.ts";
import { roomName } from "./Pause.ts";
import { keyOf } from "./Send.ts";

type Life = { readonly name: typeof Process.Name.Type; readonly id: typeof Process.Id.Type };

const ada = HumanId.make("ada");
const ben = HumanId.make("ben");
const laptop = Sender.cases.computer.make({
  key: KeyId.make("ed25519:WGZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmZmY"),
  actsFor: ada,
});
const agent = Sender.cases.agent.make({
  id: AgentId.make("agent:1"),
  name: AgentName.make("ada"),
  actsFor: ada,
});
/** Who the project saved behind the line. Only the first is one person's own laptop, alone. */
const chains = {
  "one laptop": [laptop],
  "an agent on a laptop": [agent, laptop],
  "a laptop and an agent": [laptop, agent],
  "an agent alone": [agent],
  "an agent with its own key": [{ ...agent, key: laptop.key }],
  "the same laptop twice": [laptop, laptop],
  "two people's laptops": [laptop, { ...laptop, actsFor: ben }],
  "a window": [Sender.cases.window.make({ key: laptop.key, actsFor: ada })],
  "the project's own key": [Sender.cases.command.make({ key: laptop.key, actsFor: ada })],
} satisfies Record<string, readonly [Sender, ...Sender[]]>;
/** What started the job. Each but the first is a program, or the project itself. */
const parents = [
  "the room",
  "a script in the room",
  "a script in a script",
  "the root program",
  "a flow with another name",
  "a step of the room with the room's name of another room",
] as const;
/** What the project saved of the start. Each but the first is not one stamped start of this very job. */
const starts = [
  "one start",
  "no start",
  "the start of another job",
  "a refusal",
  "two starts",
  "no stamp",
  "another stamp",
  "another room's start",
  "another entry name",
] as const;
/** Where the job is now. */
const lives = ["running", "gone for good", "on another computer"] as const;
const facts = {
  life: lives,
  parent: parents,
  chain: Object.keys(chains) as (keyof typeof chains)[],
  start: starts,
};
type Facts = { readonly [Name in keyof typeof facts]: (typeof facts)[Name][number] };
const good: Facts = {
  life: "running",
  parent: "the room",
  chain: "one laptop",
  start: "one start",
};

/** One project's saved rows, exactly as drawn. No writer checks them here: what may be saved is not what this law is about. */
const world = Effect.fnUntraced(function* ({ life, parent, chain, start }: Facts, room: string) {
  const ledger = yield* Effect.provide(Ledger, Memory.layer(defaults, []));
  const place = Process.Place.make("home");
  let serial = 0;
  const id = () => Process.Id.make("00000000-0000-4000-8000-" + String(++serial).padStart(12, "0"));
  const root = id();
  const born = Effect.fnUntraced(function* (
    name: string,
    parent: { readonly name: string; readonly id: typeof Process.Id.Type },
    role?: "flow",
    at = place,
  ): Effect.fn.Return<Life, unknown> {
    const life = { name: Process.Name.make(name), id: id() };
    yield* ledger.append("processes/" + name, EntryId.make("start-" + life.id), {
      type: "starting",
      body: {
        _tag: "starting",
        process: life.name,
        id: life.id,
        place: at,
        journal: name + "#" + life.id,
        program: "approve",
        parent: { process: parent.name, pid: "pid", id: parent.id },
        room,
        shutdown: 1,
        request: JSON.stringify([
          parent.id === root ? JSON.stringify(["root", root]) : parent.id,
          life.id,
        ]),
        ...(role ? { role } : {}),
      },
      metadata: { identity: { _tag: "stamped", senders: chains[chain] } },
    });
    return life;
  });
  const top = { name: "root", id: root };
  const flow = yield* born(roomName(room), top, "flow");
  const script = yield* born("steps/script", flow, "flow");
  const above = {
    "the room": flow,
    "a script in the room": script,
    "a script in a script": yield* born("steps/inner", script, "flow"),
    "the root program": top,
    "a flow with another name": yield* born("rooms/other", top, "flow"),
    "a step of the room with the room's name of another room": yield* born(
      roomName(room + "2"),
      flow,
    ),
  }[parent];
  const away = life === "on another computer" ? Process.Place.make("away") : place;
  const job = yield* born("steps/job", above, undefined, away);
  if (life === "gone for good")
    yield* ledger.append("processes/" + job.name, EntryId.make("gone"), {
      type: "released",
      body: { _tag: "released", process: job.name, id: job.id },
    });
  const senders = chains[chain];
  const save = (of: Life, from = room, how: Facts["start"] = start) => {
    const to = { name: roomName(from), id: flow.id, room: from, computer: place };
    const send = { issuer: flow.id, local: "line-" + ++serial };
    const result =
      how === "a refusal"
        ? { _tag: "refused", reason: "NoProcess" }
        : { _tag: "started", to: { ...to, ...of } };
    const stamp =
      how === "another stamp" ? [{ ...laptop, actsFor: ben }] : (senders as readonly Sender[]);
    return ledger.append(
      "os/steps",
      how === "another entry name"
        ? EntryId.make("odd")
        : keyOf({ issuer: send.issuer, local: EntryId.make(send.local) } as never),
      {
        type: "decision",
        body: { to, send, entry: "entry-" + serial, senders, result } as unknown as Schema.Json,
        metadata: how === "no stamp" ? {} : { identity: { _tag: "stamped", senders: stamp } },
      },
    );
  };
  // Neither someone else's line nor the line that started the script, both typed in this room, speaks for this job.
  yield* save(script, room, "one start");
  const other = yield* born("steps/other", flow);
  yield* save(other, room, "one start");
  if (start === "the start of another job") yield* save({ ...other, name: job.name });
  else if (start === "another room's start") yield* save(job, room + "2");
  else if (start !== "no start") yield* save(job);
  if (start === "two starts") yield* save(job);
  const scope = { project: "p", computer: place, root } as never;
  return {
    job,
    typed: ledger.transaction((tx) => typedBy(tx, scope, job)),
    owner: ledger.transaction((tx) => ownerOf(tx, scope, job)),
  };
});

const oneOf = <const A extends readonly [string, ...string[]]>(names: A) =>
  Arbitrary.schema(Schema.Literals(names));
const drawn = {
  life: oneOf(lives),
  parent: oneOf(parents),
  chain: oneOf(facts.chain as [keyof typeof chains, ...(keyof typeof chains)[]]),
  start: oneOf(starts),
  room: Arbitrary.map(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }))),
    (n) => "room" + n,
  ),
};
const check = Effect.fnUntraced(function* (facts: Facts, room: string) {
  const { job, typed } = yield* world(facts, room);
  const isTyped = (Object.keys(good) as (keyof Facts)[]).every(
    (name) => facts[name] === good[name],
  );
  expect(yield* typed, JSON.stringify(facts)).toEqual(
    isTyped ? { job: job.id, person: ada } : "not typed",
  );
});

it.effect.prop(
  "A1 only a line that one person's own laptop sent to the room is typed by that person",
  drawn,
  ({ room, ...drawn }) =>
    Effect.gen(function* () {
      yield* check(good, room);
      // The good line with exactly one fact changed, so every guard is reached with the others passing.
      for (const name of ["life", "parent", "chain", "start"] as const)
        for (const other of facts[name].slice(1)) yield* check({ ...good, [name]: other }, room);
      yield* check(drawn, room);
    }),
  { arbitrary: { runs: runsFor({ fast: 5, full: 200 }) } },
);

it.effect(
  "pinned: A1 an agent's own line is not its person's, though its turns count for them",
  () =>
    Effect.gen(function* () {
      const { job, typed, owner } = yield* world({ ...good, chain: "an agent on a laptop" }, "a");
      expect(yield* owner).toEqual({ job: job.id, person: ada });
      expect(yield* typed).toBe("not typed");
    }),
);
it.effect("pinned: A1 two senders are not one person, even when both are the same laptop", () =>
  Effect.gen(function* () {
    expect(yield* (yield* world({ ...good, chain: "the same laptop twice" }, "a")).typed).toBe(
      "not typed",
    );
  }),
);
it.effect(
  "pinned: A1 a job that a script started is not typed, though a person typed the script's line",
  () =>
    Effect.gen(function* () {
      expect(yield* (yield* world({ ...good, parent: "a script in the room" }, "a")).typed).toBe(
        "not typed",
      );
    }),
);
