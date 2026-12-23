import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, Change, HumanId, Sender, Signed, SignIn } from "@kalfa/identity";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Option, Result, Schema, Stream } from "effect";

import { agentRooms, free } from "./AgentRoom.ts";
import { childName } from "./Bindings.ts";
import { AgentRooms, Tree } from "./index.ts";
import { roomName, stepName } from "./Pause.ts";
import { depth, draws, ownerFixture, refused } from "./Tree.test-support.ts";

const word = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,20}$/u));
const actions = ["read", "write", "use"] as const;
const relations = ["reader", "writer", "user"] as const;
type Draw = { id: number; word: number; order: boolean };
type Command = typeof Sender.cases.command.Type;

/** A project where any number of people join under chosen names, each with a device and a command key. */
const world = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* ownerFixture(draw);
  const { project, submit, members, key, ledger } = f;
  const login = Effect.fnUntraced(function* (device: typeof f.device, name: string) {
    const client = yield* key(name + "-command");
    yield* submit(Change.Granted.make({ project, key: client.key, kind: "command" }), device);
    const challenge = SignIn.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const proof = yield* SignIn.prove(project, challenge, client);
    const sender = Result.getOrThrow(
      SignIn.check(Option.getOrThrow(yield* members.view), proof, challenge),
    );
    if (!Sender.guards.command(sender)) return yield* Effect.die("no command key");
    return sender;
  });
  let serial = 0;
  const invite = Effect.fnUntraced(function* (human: HumanId, brings: "newHuman" | "sameHuman") {
    const at = "device" + serial++;
    const device = yield* key(at);
    const link = yield* key(at + "-invite");
    const sheet = yield* key(at + "-sheet");
    yield* submit(
      Change.Invited.make({ project, human, invite: link.key, brings: { _tag: brings } }),
    );
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: sheet.key }, device, link),
    );
    yield* submit(
      Change.Granted.make({ project, key: device.key, kind: "human", invite: link.key }),
    );
    return { human, device, sender: yield* login(device, at) };
  });
  const summon = Effect.fnUntraced(function* (
    { human, device }: { human: HumanId; device: typeof f.device },
    name: string,
    id = "agent" + serial++,
  ) {
    const agent = { id: AgentId.make(id), name: AgentName.make(name) };
    yield* submit(Change.Joined.make({ project, agent }), device);
    return Sender.cases.agent.make({ ...agent, actsFor: human });
  });
  const rows = Effect.forEach([Tree.stream, Permissions.STREAM], (stream) =>
    Stream.runCollect(ledger.read(stream, Revision.make(0))),
  ).pipe(Effect.map((all) => all.flat()));
  return {
    ...f,
    invite,
    summon,
    rows,
    room: agentRooms(ledger, { project, sender: f.host }),
    leave: (person: { device: typeof f.device }, agent: AgentId) =>
      submit(Change.Left.make({ project, agent }), person.device),
    lose: (person: { device: typeof f.device }) =>
      submit(Change.Revoked.make({ project, key: person.device.key })),
    may: Effect.fnUntraced(function* (chain: readonly Sender[], room: string) {
      const tree = yield* f.browser(chain);
      return yield* Effect.forEach(actions, (action) =>
        Effect.map(Effect.result(tree.check(room, action)), Result.isSuccess),
      );
    }),
  };
});
const all = [true, true, true];
const none = [false, false, false];
const pathOf = (human: string, name: string) => "/users/" + human + "/agents/" + name;

/** Pairs that a careless key, a folded case or a joined name would mix up. */
const twins = (base: string, more: string) =>
  [
    [base, base.toUpperCase()],
    [base, base + "-" + more],
    ["agents", "users"],
    ["root", "public"],
    [base[0]!, base.padEnd(64, "x")],
  ] as const;
const names = {
  ...draws,
  base: Arbitrary.schema(word),
  more: Arbitrary.schema(word),
};

it.effect.prop(
  "R1 property: an agent's room is under the person who signed for it, by that person's own names, and nothing else moves",
  names,
  ({ base, more, ...draw }) =>
    Effect.gen(function* () {
      for (const [pair, [one, two]] of twins(base, more).entries()) {
        const f = yield* world({ ...draw, id: draw.id + pair });
        const people = [
          yield* f.invite(HumanId.make(one), "newHuman"),
          yield* f.invite(HumanId.make(two), "newHuman"),
        ];
        yield* f.add("public", "other", "other", "own");
        yield* f.setup("other");
        const before = yield* f.rows;
        const found = new Map<string, string>();
        // Both names under both people, so one text can be cut into a person and a name in two ways.
        for (const person of draw.order ? people : people.toReversed())
          for (const name of [one, two, more]) {
            if (found.has(pathOf(person.human, name))) continue;
            const agent = yield* f.summon(person, name);
            found.set(pathOf(person.human, name), yield* f.room(agent.id));
          }
        expect(new Set(found.values()).size).toBe(found.size);
        for (const person of people) {
          const tree = yield* f.browser([person.sender]);
          for (const [path, id] of found) {
            if (!path.startsWith("/users/" + person.human + "/")) {
              yield* refused(tree.open(path), "denied");
              continue;
            }
            expect((yield* tree.open(path)).read.room).toBe(id);
          }
          expect((yield* tree.open("/users")).entries.map((entry) => entry.name)).toEqual([
            person.human,
          ]);
        }
        const after = yield* f.rows;
        const kept = new Set(before.map((row) => row.id));
        expect(after.filter((row) => kept.has(row.id))).toEqual(before);
        // Two people, their two `agents`, and one room for each agent.
        expect(after.filter((row) => row.stream === Tree.stream)).toHaveLength(
          before.filter((row) => row.stream === Tree.stream).length + 4 + found.size,
        );
      }
    }),
  depth,
);

/** The Ledger of a host that stops at its `at`th saved row, or loses the reply of a save that was kept. */
const stopping = (source: Ledger["Service"], at: number | "reply") =>
  Ledger.of({
    ...source,
    transaction: (step) =>
      Effect.andThen(
        source.transaction((tx) => {
          let saved = 0;
          return step({
            ...tx,
            append: (...args) => {
              if (saved++ === at) throw new Error("stopped");
              return tx.append(...args);
            },
          });
        }),
        (answer) => (at === "reply" ? Effect.die(new Error("no reply")) : Effect.succeed(answer)),
      ),
  });

it.effect.prop(
  "R2 property: one room and one id, after a cut at any row, a lost reply, a call beside it and a new agent of the name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const scout = yield* f.summon(ada, "scout");
      const before = yield* f.rows;
      const cut = (at: number | "reply") =>
        agentRooms(stopping(f.ledger, at), { project: f.project, sender: f.host })(scout.id);
      let at = 0;
      while ((yield* Effect.exit(cut(at)))._tag === "Failure") {
        expect(yield* f.rows, "cut at " + at).toEqual(before);
        at++;
        expect(at).toBeLessThan(50);
        if (at === 14) break;
      }
      // Three rooms, for two of them three rights and an owner, and the agent's own three rights in its room.
      expect(at).toBe(14);
      expect((yield* Effect.exit(cut("reply")))._tag).toBe("Failure");
      const kept = yield* f.rows;
      expect(kept).toHaveLength(before.length + 14);
      const [one, two] = yield* Effect.all([f.room(scout.id), f.room(scout.id)], {
        concurrency: "unbounded",
      });
      expect(one).toBe(two);
      const { read } = yield* (yield* f.browser([ada.sender])).open(pathOf("ada", "scout"));
      expect(read.room).toBe(one);
      yield* f.leave(ada, scout.id);
      const next = yield* f.summon(ada, "scout");
      expect(yield* f.room(next.id)).toBe(one);
      expect(yield* f.rows).toEqual(kept);
      const forge = yield* f.summon(ada, "forge");
      expect(yield* f.room(forge.id)).not.toBe(one);
      expect(yield* f.rows).toHaveLength(kept.length + 8);
    }),
  depth,
);

it.effect.prop(
  "R3 property: only the person and the room's own agent may use it until they let one person in, and only as far as they say",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const noor = yield* f.invite(HumanId.make("noor"), "newHuman");
      const scout = yield* f.summon(ada, "scout");
      const forge = yield* f.summon(ada, "forge");
      const kite = yield* f.summon(noor, "kite");
      const [room, other] = [yield* f.room(scout.id), yield* f.room(forge.id)];
      const alone = Effect.gen(function* () {
        for (const at of [room, other]) {
          expect(yield* f.may([ada.sender], at)).toEqual(all);
          for (const chain of [[noor.sender], [f.host], [kite]] as const)
            expect(yield* f.may(chain, at)).toEqual(none);
          expect(yield* f.may([scout], at)).toEqual(at === room ? all : none);
          expect(yield* f.may([forge], at)).toEqual(at === other ? all : none);
          expect(yield* f.may([ada.sender, noor.sender], at)).toEqual(none);
        }
      });
      yield* alone;
      for (const [i, relation] of relations.entries()) {
        // Nobody but the owner gives a right: not the one it is for, and not the installer.
        for (const caller of [noor.sender, f.host])
          expect(
            (yield* Effect.exit(f.grant(room, relation, "human:noor", "Write", caller)))._tag,
          ).toBe("Failure");
        yield* f.grant(room, relation, "human:noor", "Write", ada.sender);
        expect(yield* f.may([noor.sender], room)).toEqual(relations.map((_, n) => n === i));
        expect(yield* f.may([noor.sender], other)).toEqual(none);
        expect(yield* f.may([kite], room)).toEqual(none);
        yield* f.grant(room, relation, "human:noor", "Delete", ada.sender);
      }
      yield* alone;
      // To open it by its path, Noor also reads the folder above, and still sees only what she may.
      const home = (yield* (yield* f.browser([ada.sender])).open("/users/ada")).read.room;
      yield* f.grant(room, "reader", "human:noor", "Write", ada.sender);
      const guest = yield* f.browser([noor.sender]);
      yield* refused(guest.open(pathOf("ada", "scout")), "denied");
      yield* f.grant(home, "reader", "human:noor", "Write", ada.sender);
      expect((yield* guest.open(pathOf("ada", "scout"))).read.room).toBe(room);
      expect((yield* guest.open("/users/ada/agents")).entries.map((entry) => entry.name)).toEqual([
        "scout",
      ]);
    }),
  depth,
);

// The lead's row Q9 of ticket 4191, for a room that is made for the agent. Each right is asked for alone, so one that is left out shows.
it.effect.prop(
  "Q9 property: an agent may read, write and use its own new room and no other, and loses each with its person",
  { ...draws, name: Arbitrary.schema(word), left: Arbitrary.schema(Schema.Literals([0, 1, 2])) },
  ({ name, left, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const noor = yield* f.invite(HumanId.make("noor"), "newHuman");
      // An id that a saved row holds in another form than the membership does.
      const agent = yield* f.summon(ada, name, "agent:" + draw.word);
      const own = yield* f.room(agent.id);
      const others = [
        yield* f.room((yield* f.summon(ada, name + "-2")).id),
        yield* f.room((yield* f.summon(noor, name)).id),
      ];
      const { read } = yield* (yield* f.browser([ada.sender])).open("/users/ada");
      expect(yield* f.may([agent], own)).toEqual(all);
      for (const at of [...others, read.room]) expect(yield* f.may([agent], at)).toEqual(none);
      const lost = actions.map((_, n) => n !== left);
      yield* f.grant(own, relations[left], "human:ada", "Delete", ada.sender);
      expect(yield* f.may([ada.sender], own)).toEqual(lost);
      expect(yield* f.may([agent], own)).toEqual(lost);
    }),
  depth,
);

it.effect.prop(
  "R4 property: a member's key writes no row of the tree and names no owner, wherever it points",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const noor = yield* f.invite(HumanId.make("noor"), "newHuman");
      const room = yield* f.room((yield* f.summon(ada, "scout")).id);
      yield* f.room((yield* f.summon(noor, "scout")).id);
      const homeOf = (who: { sender: Command }, human: string) =>
        Effect.map(
          Effect.flatMap(f.browser([who.sender]), (tree) => tree.open("/users/" + human)),
          ({ read }) => read,
        );
      const own = yield* homeOf(ada, "ada");
      const hers = yield* homeOf(noor, "noor");
      const before = yield* f.rows;
      const added = (parent: string, access: "own" | "inherited") => ({
        _tag: "added",
        parent,
        entry: { kind: "room", id: "new", name: "new" },
        access,
      });
      for (const body of [
        ...["users", "public", own.room, hers.room, room].flatMap((parent) => [
          added(parent, "own"),
          added(parent, "inherited"),
        ]),
        { _tag: "renamed", parent: own.room, room, name: "new" },
        { _tag: "restricted", room },
      ])
        expect((yield* Effect.exit(f.change(body, ada.sender)))._tag, JSON.stringify(body)).toBe(
          "Failure",
        );
      yield* f.add("public", "open", "open", "own");
      for (const at of ["open", own.room, hers.room, room])
        expect(
          (yield* Effect.exit(f.grant(at, "owner", "human:ada", "First", ada.sender)))._tag,
        ).toBe("Failure");
      expect(yield* f.rows).toHaveLength(before.length + 1);
    }),
  depth,
);

it.effect.prop(
  "R5 property: an agent that is not here and a place that is taken get one refusal, and nothing is saved",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const { room } = f;
      const no = Effect.fnUntraced(function* (agent: AgentId, why: string) {
        const before = yield* f.rows;
        const refusal = yield* Effect.flip(room(agent));
        expect({ ...refusal }, why).toEqual({ ...unknown });
        expect(yield* f.rows, why).toEqual(before);
      });
      const unknown = yield* Effect.flip(room(AgentId.make("nobody")));
      expect(unknown.reason).toBe("denied");
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const gone = yield* f.summon(ada, "gone");
      yield* f.leave(ada, gone.id);
      yield* no(gone.id, "left");
      const lost = yield* f.summon(ada, "lost");
      yield* f.lose(ada);
      yield* no(lost.id, "its person has left");

      const taken = {
        file: (parent: string, name: string) =>
          f.change({ _tag: "added", parent, entry: { kind: "file", id: "f-" + name, name } }),
        "a room nobody owns": (parent: string, name: string) =>
          f.add(parent, "n-" + name + parent, name, "own"),
        "a room that follows the one above": (parent: string, name: string) =>
          f.add(parent, "i-" + name + parent, name),
      };
      let n = 0;
      for (const [why, occupy] of Object.entries(taken))
        for (const level of ["person", "agents", "agent"] as const) {
          // `agents` follows the folder above it, as the project itself makes it.
          if (level === "agents" && why === "a room that follows the one above") continue;
          const human = "person" + n++;
          const person = yield* f.invite(HumanId.make(human), "newHuman");
          if (level === "person") yield* occupy("users", human);
          if (level === "agents") {
            yield* f.add("users", human + "-home", human, "own");
            yield* f.grant(human + "-home", "owner", "human:" + human, "First");
            yield* occupy(human + "-home", "agents");
          }
          if (level === "agent") {
            yield* room((yield* f.summon(person, "first")).id);
            const tree = yield* f.browser([person.sender]);
            const { read } = yield* tree.open("/users/" + human + "/agents");
            yield* occupy(read.room, "scout");
          }
          yield* no((yield* f.summon(person, "scout")).id, level + ": " + why);
        }
      // A host whose own key is out gets no answer either, not even for a room that is there.
      const last = yield* f.invite(HumanId.make("last"), "newHuman");
      const kept = yield* f.summon(last, "kept");
      yield* room(kept.id);
      yield* f.submit(Change.Revoked.make({ project: f.project, key: f.host.key }));
      yield* no(kept.id, "the host's key is out");
    }),
  depth,
);

it.effect.prop(
  "R6 property: under a person's folder only that person owns, and a role gets in only by its own owner",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      yield* f.invite(HumanId.make("noor"), "newHuman");
      yield* f.add("users", "h", "noor", "own");
      yield* f.add("h", "deep", "deep", "own");
      for (const at of ["h", "deep"]) {
        for (const who of ["human:ada", f.me])
          expect((yield* Effect.exit(f.grant(at, "owner", who, "First")))._tag).toBe("Failure");
        yield* f.grant(at, "owner", "human:noor", "First");
      }
      const role = "role:reviewers";
      yield* f.fact(role, "owner", f.me, "First");
      const room = yield* f.room((yield* f.summon(ada, "scout")).id);
      for (const relation of ["readRole", "writeRole", "useRole"])
        expect((yield* Effect.exit(f.grant(room, relation, role, "Write", ada.sender)))._tag).toBe(
          "Failure",
        );
      // The setup can still say who is in the role, and a public room can still have it.
      yield* f.fact(role, "member", "human:noor");
      yield* f.add("public", "open", "open", "own");
      for (const relation of relations) yield* f.grant("open", relation, f.me);
      yield* f.grant("open", "useRole", role);
      yield* f.grant("open", "owner", f.me, "First");
      yield* f.fact(role, "member", "human:noor", "Delete");
    }),
  depth,
);

it.effect.prop(
  "R7 property: when a person has left, nobody gets into their rooms, and a view from before the gap has ended",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const noor = yield* f.invite(HumanId.make("noor"), "newHuman");
      const scout = yield* f.summon(ada, "scout");
      const room = yield* f.room(scout.id);
      const kite = yield* f.summon(noor, "kite");
      const mine = yield* f.room(kite.id);
      const owner = yield* f.browser([ada.sender]);
      const home = (yield* owner.open("/users/ada")).read.room;
      for (const relation of relations)
        yield* f.grant(room, relation, "human:noor", "Write", ada.sender);
      yield* f.grant(home, "reader", "human:noor", "Write", ada.sender);
      const guest = yield* f.browser([noor.sender]);
      const held = yield* guest.open(pathOf("ada", "scout"));
      expect(yield* f.may([noor.sender], room)).toEqual(all);
      // An agent that left takes nothing with it: the room is its person's.
      yield* f.leave(ada, scout.id);
      expect(yield* f.may([scout], room)).toEqual(none);
      expect(yield* f.may([noor.sender], room)).toEqual(all);
      expect((yield* guest.resume(held.read)).read).toEqual(held.read);

      yield* f.lose(ada);
      for (const at of [room, home]) {
        expect(yield* f.may([noor.sender], at)).toEqual(none);
        expect(yield* f.may([ada.sender], at)).toEqual(none);
      }
      yield* refused(guest.resume(held.read), "ended");
      const missing = yield* refused(guest.open("/users/nobody/agents/scout"), "denied");
      expect({ ...(yield* refused(guest.open(pathOf("ada", "scout")), "denied")) }).toEqual({
        ...missing,
      });
      expect((yield* guest.open("/users")).entries.map((entry) => entry.name)).toEqual(["noor"]);
      expect(yield* f.may([noor.sender], mine)).toEqual(all);

      const back = yield* f.invite(HumanId.make("ada"), "sameHuman");
      expect(yield* f.may([back.sender], room)).toEqual(all);
      expect(yield* f.may([noor.sender], room)).toEqual(all);
      yield* refused(guest.resume(held.read), "ended");
      const again = yield* f.summon(back, "scout");
      expect(yield* f.room(again.id)).toBe(room);
    }),
  depth,
);

it.effect.prop(
  "R8 property: a turn of an agent needs use of the job's room and of the agent's own, as the grants stand at that moment, and its owner has both",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const ada = yield* f.invite(HumanId.make("ada"), "newHuman");
      const noor = yield* f.invite(HumanId.make("noor"), "newHuman");
      const scout = yield* f.summon(ada, "scout");
      const kite = yield* f.summon(ada, "kite");
      const may = (sender: Sender, room = "public", agent = scout.id) =>
        f.ledger
          .transaction((tx) => AgentRooms.mayUse(tx, { project: f.project, room, agent }, sender))
          .pipe(Effect.flatMap(Effect.fromResult));
      // Nobody may use a room that is not there yet.
      expect(yield* may(ada.sender)).toBe(false);
      const own = yield* f.room(scout.id);
      yield* f.room(kite.id);
      expect(yield* may(ada.sender)).toBe(true);
      expect(yield* may(noor.sender)).toBe(false);
      const let_ = (type?: "Delete") =>
        f.grant(own, "user", "human:noor", type ?? "Write", ada.sender);
      yield* let_();
      expect(yield* may(noor.sender)).toBe(true);
      // Reading is not using, and one agent's room says nothing of another's.
      expect(yield* may(noor.sender, "public", kite.id)).toBe(false);
      expect(yield* may(noor.sender, "public", AgentId.make("nobody"))).toBe(false);
      // An agent of the owner needs a yes of its own, as for a typed line.
      expect(yield* may(kite)).toBe(false);
      yield* f.add("public", "job", "job", "own");
      yield* f.setup("job");
      for (const { sender } of [ada, noor]) expect(yield* may(sender, "job")).toBe(false);
      for (const who of ["human:ada", "human:noor"]) yield* f.grant("job", "user", who);
      for (const { sender } of [ada, noor]) expect(yield* may(sender, "job")).toBe(true);
      yield* let_("Delete");
      expect(yield* may(noor.sender, "job")).toBe(false);
      expect(yield* may(noor.sender)).toBe(false);
      expect(yield* may(ada.sender, "job")).toBe(true);
      yield* let_();
      yield* f.grant("job", "user", "human:noor", "Delete");
      expect(yield* may(noor.sender, "job")).toBe(false);
      yield* f.submit(
        Change.Revoked.make({ project: f.project, key: noor.sender.key }),
        noor.device,
      );
      expect(yield* may(noor.sender)).toBe(false);
      // Rows that cannot be read are no answer.
      const broken = yield* f.ledger.transaction((tx) =>
        AgentRooms.mayUse(
          {
            head: tx.head,
            read: (stream, ...rest) => {
              const page = tx.read(stream, ...rest);
              if (stream !== Permissions.STREAM) return page;
              return { ...page, entries: page.entries.map((row) => ({ ...row, body: "x" })) };
            },
          },
          { project: f.project, room: "public", agent: scout.id },
          ada.sender,
        ),
      );
      expect(broken).toMatchObject({ failure: { reason: "unavailable" } });
    }),
  depth,
);

it.effect.prop(
  "S5 property: an agent takes no name under a prefix the project makes its own names with, and any other is free",
  { owner: Process.Id, room: Schema.NonEmptyString, n: draws.id, name: word, human: word },
  ({ owner: drawn, room, n, name, human }) =>
    Effect.sync(() => {
      // An id is made in small letters. A process name takes no others.
      const owner = Process.Id.make(drawn.toLowerCase());
      const made = [
        roomName(room),
        stepName(owner, name),
        childName(owner, n),
        "unnamed/" + owner + "/" + name,
      ];
      for (const own of made) {
        const prefix = own.split("/")[0]!;
        expect([prefix, free(own), free(prefix + "/" + name)]).toEqual([prefix, false, false]);
        for (const near of [prefix.slice(0, -1), prefix + "on", prefix.toUpperCase()])
          expect([near, free(near + "/" + name)]).toEqual([near, true]);
        expect(free(human + "-/" + prefix)).toBe(true);
      }
    }),
  depth,
);
