// Ticket 4190: what a project's saved rooms and rights are after its access file was applied. F1's half about the saved
// state, F3 and F4, on one Ledger with the tree's own rules. The expected access comes from the model in the test support.
import { expect, it } from "@effect/vitest";
import type { Sender } from "@kalfa/identity";
import { Ledger, Revision } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Result, Schema, Stream } from "effect";

import {
  approve,
  type Caller,
  depth,
  edit,
  lineOf,
  lists,
  may,
  pathOf,
  type Plan,
  planOf,
  repository,
  type Row,
  rowsOf,
  textOf,
  World,
  worlds,
} from "./AccessFile.test-support.ts";
import { applyAccess } from "./AccessSetup.ts";
import { agentRooms } from "./AgentRoom.ts";
import { Tree, TreeChange } from "./index.ts";
import { lines } from "./ProjectLines.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { ProgramVersion } from "./version.ts";

const version = (digit: string) => ProgramVersion.make(digit.repeat(64));
const program = (name: string, id: string) =>
  ({ _tag: "added", parent: "pack-s", entry: { kind: "program", name, id } }) as const;
const installed = [
  { _tag: "added", parent: "packs", entry: { kind: "room", id: "pack-s", name: "sample" } },
  program("worker", version("a")),
] as const;

const lab = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const f = yield* fixture(draw);
  const helper = yield* f.summon;
  const people = { b: f.member, helper: helper.id };
  const apply = (
    text: string,
    {
      n = 1,
      ledger = f.ledger,
      programs = installed as Parameters<typeof applyAccess>[1]["installed"],
      sender = f.host,
    } = {},
  ) =>
    applyAccess(ledger, {
      file: approve(text, n),
      project: f.project,
      sender,
      installed: programs,
    });
  /** Every row of every stream, in order. */
  const held = Effect.gen(function* () {
    const rows = [];
    for (const stream of yield* Stream.runCollect(f.ledger.streams("")))
      rows.push(...(yield* Stream.runCollect(f.ledger.read(stream, Revision.make(0)))));
    return rows.toSorted((a, b) => a.position - b.position);
  });
  const chains: Record<Caller, readonly Sender[]> = { a: [f.host], b: [f.guest], helper: [helper] };
  /** Who really may do what in each room, by a member's own reads. */
  const seen = Effect.fnUntraced(function* (plan: Plan) {
    const rows: string[] = [];
    // The project's own person may read every room, so a path that does not open is no room of that name.
    const mine = yield* f.browser(chains.a);
    for (const [at, { id }] of plan.rooms.entries())
      expect((yield* mine.open(pathOf(plan, at))).read.room).toBe(id);
    for (const [who, chain] of Object.entries(chains)) {
      const tree = yield* f.browser(chain);
      for (const [at, { id }] of plan.rooms.entries())
        for (const list of lists) {
          const answer = yield* Effect.result(tree.check(id, list));
          if (Result.isFailure(answer)) expect(answer.failure.reason).toBe("denied");
          rows.push(`${who} ${pathOf(plan, at)} ${id} ${list} ${Result.isSuccess(answer)}`);
        }
    }
    return rows;
  });
  return { ...f, people, apply, held, seen };
});
const modeled = (plan: Plan) =>
  (["a", "b", "helper"] as const).flatMap((who) =>
    plan.rooms.flatMap(({ id }, at) =>
      lists.map((list) => `${who} ${pathOf(plan, at)} ${id} ${list} ${may(plan, who, at, list)}`),
    ),
  );
const refusal = <A, E>(answer: Result.Result<A, E>) => {
  if (!Result.isFailure(answer)) return "taken";
  const { failure } = answer;
  if (!failure || typeof failure !== "object") return "unknown";
  if ("reason" in failure && "_tag" in failure && failure._tag === "ProjectRefused")
    return String(failure.reason);
  return "message" in failure ? String(failure.message) : "unknown";
};

it.effect.prop(
  "F1 property: a row that the saved project makes wrong stops at its line and names its room, and saves nothing",
  { world: worlds, id: draws.id, word: draws.word },
  ({ world, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab({ ...draw, order: true });
      const plan = planOf({
        ...world,
        rooms: [
          ...world.rooms.slice(0, 2),
          { ...world.rooms[0]!, under: 0, follows: false, on: "none" },
        ],
      });
      const at = plan.rooms.length - 1;
      const rows = rowsOf(plan, f.people);
      yield* f.apply(textOf(rows));
      const refused = Effect.fnUntraced(function* (
        label: string,
        changed: readonly Row[],
        key: string | undefined,
        says: readonly string[],
        options: Parameters<typeof f.apply>[1] = {},
      ) {
        const before = yield* f.held;
        const why = refusal(yield* Effect.result(f.apply(textOf(changed), options)));
        if (key) expect(why, label).toContain(`kalfa.toml, line ${lineOf(changed, key)}: `);
        for (const part of says) expect(why, label).toContain(part);
        expect(yield* f.held, label).toEqual(before);
      });
      const path = pathOf(plan, at);
      const key = "room" + at;
      const drop = (which: string) =>
        rows.filter((row) => row.key !== which && !row.key.startsWith(which + "."));
      yield* refused("removed", drop(key), undefined, [path, "keep its row and empty its lists"]);
      const follows = drop(key).concat(
        { key, text: "[[access.rooms]]" },
        { key: key + ".id", text: `id = "${plan.rooms[at]!.id}"` },
        { key: key + ".path", text: `path = "${path}"` },
        { key: key + ".follows", text: "follows = true" },
      );
      yield* refused("follows again", follows, key + ".follows", [path]);
      const above = pathOf(plan, 0);
      const moved = edit(rows, key + ".path", `path = "${above}/${plan.rooms[at]!.name}"`);
      yield* refused("moved", moved, key + ".path", [path]);
      const extra = (id: string, name: string) =>
        rows.concat(
          { key: "x", text: "[[access.rooms]]" },
          { key: "x.id", text: `id = "${id}"` },
          { key: "x.path", text: `path = "/public/${name}"` },
          { key: "x.follows", text: "follows = true" },
        );
      for (const id of ["public", "bin", "root", "pack-s"])
        yield* refused("a taken id " + id, extra(id, "x"), "x.id", ["/public/x"]);
      const right = (name: string) =>
        rows
          .filter((row) => row.key !== "relationships")
          .concat(
            { key: "y", text: "[[access.relationships]]" },
            { key: "y.subject", text: `subject = "program:sample/${name}"` },
            { key: "y.relation", text: 'relation = "pusher"' },
            { key: "y.object", text: `object = "branches:${repository}/work/**"` },
          );
      yield* refused("a program nobody installed", right("other"), "y.subject", ["program"]);
      yield* refused(
        "another repository",
        edit(rows, "repository", 'repository = "acme/other"'),
        undefined,
        [lines.otherRepository(repository, "acme/other")],
      );
      yield* refused("somebody who is no member's key", rows, undefined, [], {
        n: 2,
        sender: { ...f.host, key: f.device.key },
      });
      yield* f.apply(textOf(right("worker")));

      // What other hands left there before.
      yield* f.fact("room:bin", "reader", f.them);
      yield* refused("a right that no row can name", rows, undefined, [lines.notNamed("/bin")]);
      yield* f.fact("room:bin", "reader", f.them, "Delete");
      yield* f.add("public", "stray", "stray", "own");
      yield* refused("a room the file does not name", rows, undefined, ["/public/stray"]);
      const other = rows.concat(
        { key: "x", text: "[[access.rooms]]" },
        { key: "x.id", text: 'id = "stray"' },
        { key: "x.path", text: 'path = "/public/stray"' },
        ...lists.map((list) => ({ key: "x." + list, text: list + " = []" })),
      );
      yield* f.fact("room:stray", "owner", f.them, "First");
      yield* refused("another person's room", other, "x", ["/public/stray", "another person"]);
      yield* f.fact("role:theirs", "owner", f.them, "First");
      const role = other.concat(
        { key: "z", text: "[[access.roles]]" },
        { key: "z.id", text: 'id = "theirs"' },
        { key: "z.members", text: "members = []" },
      );
      yield* refused("another person's role", role, "z", ["role belongs to another person"]);
    }),
  depth,
);

/** One step of a history: what the next file changes, or how it is bad. */
const Step = Schema.Struct({
  what: Schema.Literals([
    "again",
    "renames",
    "lists",
    "roles",
    "controls",
    "adds",
    "opens",
    "removes",
    "moves",
    "breaks",
    "cut",
  ]),
  next: World,
});
const good = (plan: Plan, { what, next }: typeof Step.Type): Plan => {
  const other = planOf(next);
  if (what === "roles") return { ...plan, roles: other.roles };
  if (what === "controls") return { ...plan, controls: other.controls };
  if (what === "renames") {
    // The rooms under one parent hand their names around, and the last of them takes a new one.
    const names = plan.rooms.map(({ name }) => name);
    return {
      ...plan,
      rooms: plan.rooms.map((room) => {
        const row = plan.rooms.flatMap(({ parent }, i) => (parent === room.parent ? [i] : []));
        const i = plan.rooms.indexOf(room);
        return {
          ...room,
          name: names[row[(row.indexOf(i) + 1) % row.length]!]! + (row.length === 1 ? "x" : ""),
        };
      }),
    };
  }
  if (what === "adds")
    return {
      ...plan,
      rooms: plan.rooms.concat({
        ...other.rooms[0]!,
        id: "n" + plan.rooms.length,
        name: "n" + plan.rooms.length,
      }),
    };
  if (what === "lists" || what === "opens")
    return {
      ...plan,
      rooms: plan.rooms.map((room, i) => {
        const { lists: drawn, rules } = other.rooms[i % other.rooms.length]!;
        return (what === "lists" && !room.lists) || !drawn
          ? room
          : { ...room, lists: drawn, rules };
      }),
    };
  return plan;
};

it.effect.prop(
  "F3 property: after any history of files the project is what the last good one says, ids stay, and a repeat saves nothing",
  {
    world: worlds,
    steps: Arbitrary.schema(Schema.Array(Step).check(Schema.isMinLength(3), Schema.isMaxLength(6))),
    id: draws.id,
    word: draws.word,
  },
  ({ world, steps, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab({ ...draw, order: true });
      // A grant and a role that were there before the first file, and that it does not name.
      yield* f.add("public", "r-0", "before", "own");
      for (const relation of ["reader", "writer", "user"])
        yield* f.fact("room:r-0", relation, f.me);
      yield* f.fact("role:old", "owner", f.me, "First");
      yield* f.fact("role:old", "member", f.them);
      yield* f.fact("room:r-0", "useRole", "role:old");
      yield* f.fact("room:r-0", "writer", f.them);
      yield* f.fact("room:r-0", "owner", f.me, "First");
      yield* f.add("users", "mine", "mine", "own");
      yield* f.add("mine", "deeper", "deeper", "own");
      const private_ = yield* f.held;
      let plan = planOf({
        ...world,
        rooms: [{ ...world.rooms[0]!, follows: false }, ...world.rooms.slice(1, 3)],
      });
      let n = 1;
      yield* f.apply(textOf(rowsOf(plan, f.people)), { n });
      expect(yield* f.seen(plan)).toEqual(modeled(plan));
      // A role that no file names has its owner and nobody else.
      const roles = yield* f.held;
      const last = roles
        .filter(({ body }) => JSON.stringify(body)?.includes('"object":"role:old"'))
        .at(-1);
      expect(last).toMatchObject({ type: "Delete", body: { object: "role:old", subject: f.them } });
      for (const step of [
        ...steps,
        // Every history has these, whatever it drew.
        { what: "renames", next: world },
        { what: "roles", next: steps[0]!.next },
        { what: "opens", next: steps[1]!.next },
        { what: "breaks", next: world },
      ] as const) {
        const rows = rowsOf(good(plan, step), f.people);
        const before = yield* f.held;
        if (step.what === "removes" || step.what === "breaks" || step.what === "moves") {
          const last = "room" + (plan.rooms.length - 1);
          const bad =
            step.what === "removes"
              ? rows.filter(({ key }) => key !== last && !key.startsWith(last + "."))
              : edit(
                  rows,
                  last + (step.what === "moves" ? ".path" : ".id"),
                  step.what === "moves" ? 'path = "/public/a/b"' : 'id = "a b"',
                );
          expect(refusal(yield* Effect.result(f.apply(textOf(bad), { n: ++n })))).not.toBe("taken");
          expect(yield* f.held).toEqual(before);
        } else {
          plan = good(plan, step);
          const text = textOf(rowsOf(plan, f.people));
          const applied = yield* f.apply(text, { n: ++n });
          expect(applied.others).toBe(2);
          expect(applied.revision).toBe(approve(text, n).revision);
          const after = yield* f.held;
          yield* f.apply(text, { n });
          expect(yield* f.held).toEqual(after);
        }
        expect(yield* f.seen(plan), step.what).toEqual(modeled(plan));
      }
      const { rooms } = yield* (yield* f.browser()).open("/users");
      expect(rooms.map(({ id }) => id)).toEqual([]);
      expect((yield* f.held).slice(0, private_.length)).toEqual(private_);
    }),
  depth,
);

it.effect.prop(
  "F3 property: files that rename rooms leave every room under /users/ its path, and cannot take the id of one",
  { world: worlds, id: draws.id, word: draws.word },
  ({ world, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab({ ...draw, order: true });
      const { helper } = f.people;
      const summoned = agentRooms(f.ledger, { project: f.project, sender: f.host });
      const id = yield* summoned(helper);
      const home = "/users/" + f.member;
      /** The id at each path, by its own person's reads. */
      const theirs = Effect.gen(function* () {
        const tree = yield* f.browser([f.guest]);
        const ids: Record<string, string> = {};
        for (const path of [home, home + "/agents", home + "/agents/helper"])
          ids[path] = (yield* tree.open(path)).read.room;
        return ids;
      });
      const before = yield* theirs;
      expect(before[home + "/agents/helper"]).toBe(id);
      // The first two are side by side, so every world has rooms that trade names.
      const [first] = world.rooms;
      const beside = { ...first!, under: 0 };
      const old = planOf({ ...world, rooms: [beside, beside, ...world.rooms.slice(1)] });
      const traded = good(old, { what: "renames", next: world });
      yield* f.apply(textOf(rowsOf(old, f.people)));
      const saved = yield* f.held;
      const rows = rowsOf(traded, f.people);
      for (const taken of Object.values(before)) {
        const claimed = rows.concat(
          { key: "x", text: "[[access.rooms]]" },
          { key: "x.id", text: `id = "${taken}"` },
          { key: "x.path", text: 'path = "/public/x"' },
          { key: "x.follows", text: "follows = true" },
        );
        expect(refusal(yield* Effect.result(f.apply(textOf(claimed), { n: 2 }))), taken).toContain(
          "This id is taken",
        );
        expect(yield* f.held, taken).toEqual(saved);
      }
      yield* f.apply(textOf(rows), { n: 2 });
      expect(yield* summoned(helper)).toBe(id);
      expect(yield* theirs).toEqual(before);
      expect(yield* f.seen(traded)).toEqual(modeled(traded));
      const renamed = (yield* f.held).flatMap(({ stream, body }) =>
        stream === Tree.stream && Schema.is(TreeChange)(body) && body._tag === "renamed"
          ? [body.room]
          : [],
      );
      expect(new Set(renamed)).toEqual(
        new Set(
          traded.rooms.flatMap((room, at) => (room.name === old.rooms[at]!.name ? [] : [room.id])),
        ),
      );
    }),
  depth,
);

/** The Ledger of a computer that stops at its `at`th saved row, or right after the save when its reply is lost. */
const stopping = (source: Ledger["Service"], at: number) => {
  const count = { rows: 0 };
  const row = () => {
    if (count.rows++ === at) throw new Error("stopped");
  };
  const ledger = Ledger.of({
    ...source,
    append: (...args) => Effect.andThen(Effect.sync(row), source.append(...args)),
    transaction: (step) =>
      source
        .transaction((tx) =>
          step({
            ...tx,
            append: (...args) => {
              row();
              return tx.append(...args);
            },
          }),
        )
        .pipe(Effect.tap(() => (at < 0 ? Effect.die("no reply") : Effect.void))),
  });
  return { count, ledger };
};
it.effect.prop(
  "F4 property: cut at any row or with its answer lost, the next start leaves the state of a setup that was never cut",
  { first: worlds, next: worlds, id: draws.id, word: draws.word },
  ({ first, next, ...draw }) =>
    Effect.gen(function* () {
      const cuts = new Set<string>();
      for (const replacing of [false, true]) {
        const old = planOf(first);
        const plan = replacing
          ? good(good(old, { what: "lists", next }), { what: "roles", next })
          : old;
        const text = textOf(rowsOf(plan, { b: "b", helper: "h" }));
        for (let at = -1, done = false; !done; at++) {
          const f = yield* lab({ ...draw, order: replacing });
          const mine = textOf(rowsOf(plan, f.people));
          if (replacing) yield* f.apply(textOf(rowsOf(old, f.people)));
          const before = yield* f.held;
          const cut = stopping(f.ledger, at);
          const exit = yield* Effect.exit(f.apply(mine, { n: 2, ledger: cut.ledger }));
          done = at >= 0 && Exit.isSuccess(exit);
          const kept = yield* f.held;
          if (at < 0) {
            expect(kept.length).toBeGreaterThan(before.length);
            cuts.add("no reply");
          } else if (!done) {
            expect(kept, text).toEqual(before);
            cuts.add("row");
          }
          yield* f.apply(mine, { n: 2 });
          const after = yield* f.held;
          expect(after.slice(0, before.length)).toEqual(before);
          if (at < 0 || done) expect(after).toEqual(kept);
          expect(yield* f.seen(plan)).toEqual(modeled(plan));
        }
      }
      expect([...cuts].toSorted()).toEqual(["no reply", "row"]);
    }),
  { arbitrary: { runs: 2 }, timeout: 60_000 },
);

it.effect.prop(
  "F1 property: only a program's older version is passed over, and any other taken name stops the setup",
  { world: worlds, id: draws.id, word: draws.word },
  ({ world, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab({ ...draw, order: true });
      const text = textOf(rowsOf(planOf(world), f.people));
      const first = yield* f.apply(text);
      expect(first.outdated).toEqual([]);
      const updated = [
        installed[0],
        program("worker", version("b")),
        program("next", version("b")),
      ];
      const second = yield* f.apply(text, { programs: updated });
      expect(second.outdated).toEqual(["/packs/sample/worker"]);
      const { entries } = yield* (yield* f.browser()).open("/packs/sample");
      expect(entries).toEqual([
        { kind: "program", name: "worker", id: version("a") },
        { kind: "program", name: "next", id: version("b") },
      ]);
      const before = yield* f.held;
      yield* f.apply(text, { programs: updated });
      expect(yield* f.held).toEqual(before);
      for (const taken of [
        [
          installed[0],
          { ...program("worker", "room"), entry: { kind: "room", name: "worker", id: "w" } },
        ],
        [{ ...installed[0], entry: { ...installed[0].entry, id: "pack-other" } }],
        [installed[0], { ...program("late", version("c")), parent: "nowhere" }],
        [installed[0], program("late", "no version")],
      ] as const) {
        expect(refusal(yield* Effect.result(f.apply(text, { programs: taken })))).not.toBe("taken");
        expect(yield* f.held).toEqual(before);
      }
    }),
  depth,
);

it.effect.prop(
  "F2 property: a room with empty lists is the project's own person's alone, and what was saved is what is told",
  { world: worlds, id: draws.id, word: draws.word },
  ({ world, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab({ ...draw, order: true });
      const plan = planOf({
        ...world,
        rooms: [
          {
            ...world.rooms[0]!,
            follows: false,
            read: ["b", "ghost"],
            write: ["b"],
            use: ["helper"],
            on: "none",
          },
          { ...world.rooms[0]!, under: 0, follows: true },
        ],
        roles: [["b"], []],
      });
      const me = f.me;
      const agent = "agent:" + f.people.helper;
      const first = yield* f.apply(textOf(rowsOf(plan, f.people)));
      expect(first.changed).toEqual([
        {
          path: "/public/room0",
          read: [me, f.them, "human:ghost"],
          write: [me, f.them],
          use: [me, agent],
        },
        { path: "/public/room1", read: "everyone", write: "everyone", use: "everyone" },
      ]);
      expect(first.waiting).toEqual(expect.arrayContaining(["human:ghost"]));
      expect(first.waiting).not.toContain(f.them);
      // An agent whose person is not in the list can do nothing there.
      expect(first.idle).toEqual([{ path: "/public/room0", list: "use", agent, person: f.them }]);
      const empty = {
        ...plan,
        rooms: [{ ...plan.rooms[0]!, lists: { read: [], write: [], use: [] } }, plan.rooms[1]!],
      };
      const second = yield* f.apply(textOf(rowsOf(empty, f.people)), { n: 2 });
      expect(second.changed).toEqual([
        { path: "/public/room0", read: [me], write: [me], use: [me] },
      ]);
      expect(yield* f.seen(empty)).toEqual(modeled(empty));
      for (const list of lists)
        expect(["b", "helper"].map((who) => may(empty, who as Caller, 0, list))).toEqual([
          false,
          false,
        ]);
      expect((yield* f.apply(textOf(rowsOf(empty, f.people)), { n: 2 })).changed).toEqual([]);
      const later = { ...f.people, helper: "later" };
      const third = yield* f.apply(textOf(rowsOf(plan, later)), { n: 3 });
      expect(third.waiting).toEqual(expect.arrayContaining(["human:ghost", "agent:later"]));
    }),
  depth,
);
