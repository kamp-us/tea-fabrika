import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, HumanId, ProjectId, Sender } from "@kalfa/identity";
import { Door, start } from "@kalfa/kernel";
import { Journal, Process, Program } from "@kalfa/program";
import { Effect, Equal, Result } from "effect";

import { depth, draws, fixture, refused } from "./Tree.test-support.ts";

it.effect.prop(
  "T4 read, write and use follow only effective rules, including at start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { bind, guest, add, change, room, name, path, them, grant, setup } =
        yield* fixture(draw);
      const { tree, door } = yield* bind([guest]);
      const actions = ["read", "write", "use"] as const;
      const relations = ["reader", "writer", "user"] as const;
      const matrix = Effect.fnUntraced(function* (room: string, bits: number) {
        for (const [i, action] of actions.entries()) {
          const result = yield* Effect.result(tree.check(room, action));
          expect(Result.isSuccess(result), room + " " + action).toBe((bits & (1 << i)) !== 0);
          if (Result.isFailure(result)) expect(result.failure.reason).toBe("denied");
        }
      });
      for (const system of ["bin", "private", "proc", "users"]) yield* matrix(system, 1);
      // The project's own rooms: every member reads and uses them, and writes neither.
      for (const own of ["packs", "etc"]) yield* matrix(own, 5);
      yield* matrix("public", 7);
      yield* add("public", room, name, "own");
      yield* setup(room);
      yield* add(room, "child", "child");
      yield* add("child", "deep", "deep");
      yield* add(room, "own", "own", "own");
      yield* grant("own", "reader");
      let prev = 0;
      const target = { room, name: Process.Name.make("app"), id: Program.DeliveryId.make("call") };
      const order = [0, 1, 3, 2, 6, 7, 5, 4];
      for (const bits of draw.order ? order : order.toReversed()) {
        for (const [i, relation] of relations.entries()) {
          const mask = 1 << i;
          if ((prev ^ bits) & mask)
            yield* grant(room, relation, them, bits & mask ? "Write" : "Delete");
        }
        prev = bits;
        yield* matrix("deep", bits);
        yield* matrix("own", 1);
        if (bits & 1) expect((yield* tree.open(path)).read.room).toBe(room);
        else yield* refused(tree.open(path), "denied");
        const answer = yield* Effect.result(door.check(target));
        expect(Result.isSuccess(answer)).toBe(Boolean(bits & 4));
        if (Result.isFailure(answer)) expect(answer.failure.reason).toBe("denied");
      }
      yield* grant("own", "reader", them, "Delete");
      yield* matrix("own", 0);
      yield* change({
        _tag: "added",
        parent: "private",
        entry: { kind: "room", id: "limited", name: "limited" },
        access: "own",
        label: "public",
      });
      yield* add("limited", "nested", "public");
      yield* matrix("nested", 0);
      for (const relation of relations) yield* grant("limited", relation);
      yield* matrix("nested", 7);
      const initial = yield* tree.open("/private/limited/public");
      yield* change({ _tag: "restricted", room: "nested" });
      yield* matrix("nested", 0);
      yield* grant("nested", "writer");
      yield* matrix("nested", 2);
      yield* refused(tree.resume(initial.read), "ended");
    }),
  depth,
);

it.effect.prop(
  "T5 each sender and the agent's human must still qualify on every request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        project,
        bind,
        browser,
        add,
        room,
        name,
        path,
        owner,
        guest,
        host,
        neighbor,
        grant,
        revoke,
        summon,
        leave,
      } = yield* fixture(draw);
      const second = yield* neighbor;
      const agent = yield* summon;
      const bad = { ...guest, actsFor: HumanId.make("outsider") };
      const original = { ...guest };
      const senders = [original];
      const bound = bind(senders);
      original.actsFor = owner;
      senders.push(bad);
      const { tree } = yield* bound;
      const valid = yield* tree.open("/public");
      expect((yield* (yield* browser([second])).resume(valid.read)).read).toEqual(valid.read);
      for (const chain of [
        [],
        [bad],
        [{ ...guest, actsFor: owner }],
        [{ ...guest, key: host.key }],
        [Sender.cases.window.make({ key: guest.key, actsFor: guest.actsFor })],
        [guest, bad],
        [guest, { ...agent, actsFor: owner }],
        [{ ...agent, id: AgentId.make("different") }],
        [{ ...agent, name: AgentName.make("different") }],
        [{ ...agent, key: guest.key }],
      ]) {
        yield* refused((yield* browser(chain)).open("/"), "unauthenticated");
      }
      const other = yield* bind([guest], undefined, ProjectId.make(project + "other"));
      yield* refused(other.tree.open("/"), "unauthenticated");
      yield* add("public", room, name, "own");
      const both = yield* browser([host, guest]);
      const helper = yield* browser([agent]);
      yield* grant(room, "reader", "human:" + owner);
      yield* refused(both.open(path), "denied");
      yield* grant(room, "agentReader", "agent:" + encodeURIComponent(agent.id));
      yield* refused(helper.open(path), "denied");
      yield* grant(room, "reader");
      expect((yield* helper.open(path)).read.readers).toEqual([
        { _tag: "agent", id: agent.id, owner: guest.actsFor },
      ]);
      expect((yield* both.open(path)).read.readers).toHaveLength(2);
      yield* grant(room, "agentReader", "agent:" + encodeURIComponent(agent.id), "Delete");
      yield* refused(helper.open(path), "denied");
      yield* leave(agent.id);
      yield* refused(helper.open("/"), "unauthenticated");
      yield* revoke;
      yield* refused(tree.resume(valid.read), "unauthenticated");
      yield* refused(both.open("/"), "unauthenticated");
      expect((yield* (yield* browser([second])).resume(valid.read)).read).toEqual(valid.read);
    }),
  depth,
);

it.effect.prop(
  "T11 the kernel delivers every checked contributor in order",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { bind, guest, host, project } = yield* fixture(draw);
      const senders = draw.order ? [host, guest] : [guest, host];
      const { door } = yield* bind(senders);
      const target = {
        name: Process.Name.make("call"),
        room: "public",
        id: Program.DeliveryId.make("start"),
      };
      const seen: Program.Metadata[] = [];
      const program = Program.make("probe").pipe(
        Program.inputs(Process.Name, function* () {
          seen.push((yield* Program.Step).metadata);
        }),
        Program.outputs(Process.Name, function* () {
          return yield* Effect.succeed(target.name);
        }),
      );
      yield* start(target, program).pipe(
        Effect.provideService(Door, door),
        Effect.provide(Journal.layerMemory),
      );
      expect(Equal.equals(seen, [{ project, sender: senders[0], senders }])).toBe(true);
    }),
  depth,
);
