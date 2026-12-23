/** What one question about a room costs, however long the room is, and that a kept history always answers as a whole read does. */
import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { BadEntry, EntryId, type Ledger, Revision, type Transaction } from "@kalfa/ledger";
import { Arbitrary, Effect, Exit, Result, Schema, Stream } from "effect";

import { delivery } from "./node.test-support.ts";
import { counted, shared, whole } from "./PostCost.test-support.ts";
import { records, save, transaction } from "./PostLedger.ts";
import { inputs, join } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { network } from "./Routing.test-support.ts";
import { fingerprint, type PostAttempt } from "./RoutingLedger.ts";
import { lab, read } from "./Send.test-support.ts";
import type { SendFailed } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";

const zero = Revision.make(0);
type Spent = { rows: number; bytes: number; words: number };
type Costs = Record<string, Spent>;
/** One more row would be hundreds of bytes. A longer room only has longer numbers in its rows. */
const flat = (short: Costs, long: Costs) => {
  for (const [name, spent] of Object.entries(short)) {
    expect(long[name], name).toMatchObject({ rows: spent.rows, words: spent.words });
    expect(Math.abs(long[name]!.bytes - spent.bytes), name + " bytes").toBeLessThan(200);
  }
};

// Plants: read the posts, a room or its joins from the start on each call; read every post's words again; read a whole stream for one mention.
it.effect.prop(
  "PC1 a post, a page, a join, a leave and a wake check read as many rows, bytes and words in a long room as in a short one, and as beside a long room",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const measure = Effect.fnUntraced(function* (posts: number) {
        const f = yield* lab(draw);
        yield* f.add("public", f.room, f.path.slice(8));
        const { ledger, cost } = counted(f.ledger);
        const { runner, run } = yield* f.install([f.guest], ledger);
        let words = 0;
        const content = {
          ...f.postContent,
          get: (key: string) => (words++, f.postContent.get(key)),
        };
        const origin = { _tag: "project", project: f.project, root: f.root } as const;
        const room = projectPosts(runner, f.computer, origin, [f.guest], content);
        const { client } = room;
        const pin = yield* run(client.open("/public"));
        const crowd = draw.order ? pin : yield* run(client.open(f.path));
        yield* run(client.change(join(pin, 1)));
        yield* run(client.submit(pin, delivery("mention"), "@nobody" + draw.text));
        for (let n = 0; n < posts; n++) {
          yield* run(client.submit(crowd, delivery("fill" + n), draw.text));
          if (n === 0)
            yield* run(client.remove(crowd.room, { issuer: f.root, local: delivery("fill0") }));
        }
        const costs: Costs = {};
        const once = Effect.fnUntraced(function* <A, E>(name: string, work: Effect.Effect<A, E>) {
          Object.assign(cost, { rows: 0, bytes: 0 });
          words = 0;
          const answer = yield* work;
          costs[name] = { ...cost, words };
          return answer;
        });
        // The first round reads what the filling left. The second is what a running host pays.
        for (const round of ["a", "b"]) {
          yield* once("post", run(client.submit(pin, delivery("one" + round), draw.text)));
          const now = yield* once("membership", run(client.membership(pin)));
          if (!("join" in now.state)) return expect.fail("joined");
          const pull = { read: pin, after: Revision.make(now.head - 1) } as const;
          yield* once("page", run(client.page({ _tag: "updates", join: now.state.join, ...pull })));
          expect(yield* once("wake", run(room.joined(pin.room)))).toBe(true);
          const move = { read: pin, sentAt: draw.id };
          const left = yield* once(
            "leave",
            run(
              client.change({
                ...move,
                _tag: "leave",
                local: delivery("leave" + round),
                expected: now.state.revision,
              }),
            ),
          );
          yield* once(
            "join",
            run(
              client.change({
                ...move,
                _tag: "join",
                local: delivery("join" + round),
                expected: left.state.revision,
              }),
            ),
          );
        }
        return costs;
      });
      const short = 1 + (draw.id % 3);
      flat(yield* measure(short), yield* measure(short + 24));
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plants: walk every attempt in `sync`; read the laptop's own attempts from the start.
it.effect.prop(
  "PC2 a laptop's sync and its next post read as many rows of its own history after many posts as after a few",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const measure = Effect.fnUntraced(function* (posts: number) {
        const n = yield* network(draw);
        const { ledger, cost } = counted(n.a.ledger);
        const laptop = n.make(ledger, n.left, []);
        const link = yield* n.open(n.a);
        const { posts: client } = laptop.remote(link);
        const pin = yield* client.open("/public");
        for (let i = 0; i < posts; i++) yield* client.submit(pin, delivery("fill" + i), draw.text);
        yield* laptop.sync(link);
        const costs: Costs = {};
        for (const [name, work] of [
          ["sync", laptop.sync(link)],
          ["post", client.submit(pin, delivery("last"), draw.text)],
        ] as const) {
          Object.assign(cost, { rows: 0, bytes: 0 });
          yield* work;
          costs[name] = { ...cost, words: 0 };
        }
        return costs;
      });
      const short = 1 + (draw.id % 3);
      flat(yield* measure(short), yield* measure(short + 24));
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

const moves = Arbitrary.array(
  Arbitrary.all({
    kind: Arbitrary.schema(
      Schema.Literals(["post", "mention", "cut", "settle", "remove", "join", "close", "reopen"]),
    ),
    who: Arbitrary.schema(Schema.Boolean),
    where: Arbitrary.schema(Schema.Boolean),
    at: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }))),
  }),
  { minLength: 6, maxLength: 12 },
);
/** The step gets this far, then fails, and the Ledger keeps nothing of it. */
const failing = (ledger: Ledger["Service"], stream: string): Ledger["Service"] => ({
  ...ledger,
  transaction: (step) =>
    ledger.transaction((tx, ...rest) =>
      step(
        {
          ...tx,
          append: (name, id, row) =>
            name === stream
              ? Result.fail(new BadEntry({ part: "entry" }))
              : tx.append(name, id, row),
        },
        ...rest,
      ),
    ),
});

// Plants: skip the check that a kept row is still there; keep a history whose last row did not fold; count a room's posts but not its removals.
it.effect.prop(
  "PC3 after any history, by two Ledgers on one file and one opened later, every answer about a room is the answer of a whole read",
  { ...inputs, moves },
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      yield* s.add("public", s.room, s.path.slice(8), "own");
      yield* s.setup(s.room);
      yield* s.grant(s.room, "reader");
      yield* s.grant(s.room, "writer");
      const ledgers = [yield* s.reopen, yield* s.reopen];
      yield* s.follow(ledgers[0]!);
      const paths = ["/public", s.path] as const;
      const names = ["public", s.room] as const;
      const sent: { room: string; send: PostAttempt["send"] }[] = [];
      const answers = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
        const all = [];
        for (const sender of [s.guest, s.host]) {
          const { run, client, posts } = yield* s.person(ledger, sender);
          const tell = <A, E>(work: Effect.Effect<A, E>) =>
            work.pipe(
              Effect.exit,
              Effect.map((exit) => (Exit.isSuccess(exit) ? exit.value : "refused")),
            );
          for (const [index, path] of paths.entries()) {
            const room = names[index]!;
            const pin = yield* tell(run(client.open(path)));
            all.push(pin, yield* tell(run(posts.joined(room))));
            all.push(yield* tell(run(client.read(room))));
            if (typeof pin === "string") continue;
            const now = yield* tell(run(client.membership(pin)));
            all.push(now);
            const pulls = [
              { _tag: "history" as const, after: zero },
              { _tag: "personal" as const, after: zero },
              ...(typeof now !== "string" && "join" in now.state
                ? [{ _tag: "updates" as const, after: now.state.start, join: now.state.join }]
                : []),
            ];
            for (const pull of pulls)
              all.push(yield* tell(run(Stream.runCollect(client.pages({ ...pull, read: pin })))));
          }
          for (const { room, send } of sent) all.push(yield* tell(run(client.lookup(room, send))));
        }
        return all;
      });
      let open = true;
      for (const [turn, move] of draw.moves.entries()) {
        const which = move.at % 2;
        const ledger = ledgers[which]!;
        const sender = move.who ? s.guest : s.host;
        const room = names[move.where ? 0 : 1]!;
        const person = yield* s.person(ledger, sender);
        const { client, run } = person;
        const pinned = client.open(move.where ? paths[0] : paths[1]);
        const local = delivery("turn" + turn);
        const post = (target: typeof client, words: string) =>
          Effect.exit(run(Effect.flatMap(pinned, (pin) => target.submit(pin, local, words))));
        const keep = () => sent.push({ room, send: { issuer: s.root, local } });
        if (move.kind === "post" || move.kind === "mention") {
          yield* post(client, (move.kind === "mention" ? "@nobody" : "") + draw.text + turn);
          keep();
        } else if (move.kind === "cut") {
          const stream = ["os/post-prepared", "os/post-decisions"][move.at % 3 ? 1 : 0]!;
          yield* post((yield* s.person(failing(ledger, stream), sender)).client, draw.text + turn);
          keep();
        } else if (move.kind === "settle") yield* run(client.sync);
        else if (move.kind === "remove") {
          const target = sent[move.at % (sent.length || 1)];
          if (target) yield* Effect.exit(run(client.remove(target.room, target.send)));
        } else if (move.kind === "join") {
          yield* Effect.exit(
            run(
              Effect.gen(function* () {
                const pin = yield* pinned;
                const { state } = yield* client.membership(pin);
                const _tag = state._tag === "joined" ? "leave" : "join";
                yield* client.change({
                  _tag,
                  read: pin,
                  expected: state.revision,
                  local,
                  sentAt: turn,
                });
              }),
            ),
          );
        } else if (move.kind === "close") {
          open = !open;
          yield* s.grant(s.room, "writer", s.them, open ? "Write" : "Delete");
          yield* s.follow(ledger);
        } else ledgers[which] = yield* s.reopen;
        const expected = yield* answers(whole(ledger));
        // One opened later has nothing kept yet, as a whole read, so it is asked once, after everything.
        const later = turn === draw.moves.length - 1 ? [["later", yield* s.reopen] as const] : [];
        for (const [name, one] of [...ledgers.entries(), ...later])
          expect(yield* answers(one), `turn ${turn} ${move.kind}, ledger ${name}`).toEqual(
            expected,
          );
      }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plant: answer from what was kept, without the rows saved since.
it.effect.prop(
  "PC4 what another writer changed about access or a post is in the very next page, post and wake check",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      const [mine, other] = [yield* s.reopen, yield* s.reopen];
      const { client, run, posts } = yield* s.person(mine, s.guest);
      const elsewhere = yield* s.person(other, s.guest);
      const pin = yield* run(client.open("/public"));
      const local = delivery("first");
      yield* run(client.submit(pin, local, draw.text));
      const joined = yield* run(client.change(join(pin, 1)));
      if (!("join" in joined.state)) return expect.fail("joined");
      const history = { _tag: "history", read: pin, after: zero } as const;
      const updates = {
        _tag: "updates",
        read: pin,
        join: joined.state.join,
        after: joined.state.start,
      } as const;
      const warm = Effect.gen(function* () {
        expect(yield* run(posts.joined("public"))).toBe(true);
        yield* run(client.page(updates));
      });
      // A post taken away.
      yield* warm;
      expect((yield* run(client.page(history))).rows[0]?.words).toBe(draw.text);
      yield* elsewhere.run(elsewhere.client.remove("public", { issuer: s.root, local }));
      const [gone] = (yield* run(client.page(history))).rows;
      expect(gone).toMatchObject({ removed: expect.any(Number) });
      expect(gone?.words).toBeUndefined();
      // A person who left.
      yield* elsewhere.run(
        elsewhere.client.change({
          _tag: "leave",
          read: pin,
          sentAt: 2,
          local: delivery("leave"),
          expected: joined.state.revision,
        }),
      );
      expect(yield* run(posts.joined("public"))).toBe(false);
      expect(yield* Effect.flip(run(client.page(updates)))).toMatchObject({ reason: "denied" });
      const again = yield* elsewhere.run(
        elsewhere.client.change({
          ...join(pin, 3),
          expected: (yield* run(client.membership(pin))).state.revision,
        }),
      );
      if (!("join" in again.state)) return expect.fail("joined again");
      expect(yield* run(posts.joined("public"))).toBe(true);
      // A person removed from the project.
      yield* s.submit(Change.Revoked.make({ project: s.project, key: s.guest.key! }), s.other);
      yield* s.follow(other);
      const before = yield* read(mine, "os/post-prepared");
      const asks: Effect.Effect<unknown, unknown>[] = [
        run(posts.joined("public")),
        run(client.page(history)),
        run(client.submit(pin, delivery("late"), draw.text)),
      ];
      for (const ask of asks)
        expect(yield* Effect.flip(ask)).toMatchObject({ reason: "unauthenticated" });
      expect(yield* read(mine, "os/post-prepared")).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: keep the rows of a step before the Ledger does.
it.effect.prop(
  "PC5 rows a step saved and then lost are never kept, and a damaged row is refused each time",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      const ledger = yield* s.reopen;
      const { client, run, runner } = yield* s.person(ledger, s.guest);
      const pin = yield* run(client.open("/public"));
      yield* run(client.submit(pin, s.local, draw.text));
      const keys = transaction(runner, (tx, prefix) =>
        Result.succeed([...records(tx, prefix, s.origin).items.keys()]),
      );
      const before = yield* keys;
      expect(before).toHaveLength(1);
      const request = yield* transaction(runner, (tx, prefix) =>
        Result.succeed([...records(tx, prefix, s.origin).items.values()][0]!.request),
      );
      const put = (tx: Transaction, name: string) =>
        save(tx, "post-prepared", {
          ...request,
          send: { ...request.send, local: delivery(name) },
        });
      const lose = Effect.exit(
        transaction(runner, (tx, prefix) => {
          for (const name of ["lost", "again"]) put(tx, name);
          expect(records(tx, prefix, s.origin).items.size).toBe(3);
          throw new Error("lost");
        }),
      );
      expect(Exit.isFailure(yield* lose)).toBe(true);
      expect(yield* keys).toEqual(before);
      yield* lose;
      // The last row is saved again as it was, in its old place. Only the row before it differs.
      yield* transaction(runner, (tx) => {
        for (const name of ["other", "again"]) put(tx, name);
        return Result.void;
      });
      expect((yield* keys).slice(1).map((key) => key.split(":")[1])).toEqual(["other", "again"]);
      yield* run(client.submit(pin, delivery("next"), draw.text));
      expect(yield* keys).toHaveLength(4);
      const [row] = yield* read(ledger, "os/post-prepared");
      yield* runner.append("os/post-prepared", EntryId.make("damaged"), {
        type: "post-prepared",
        body: row!.body,
      });
      for (let i = 0; i < 2; i++)
        expect(yield* Effect.flip(keys)).toMatchObject({ reason: "unavailable" });
      expect(
        yield* Effect.flip(run(client.submit(pin, delivery("after"), draw.text))),
      ).toMatchObject({ reason: "unavailable" });
    }).pipe(Effect.scoped),
  depth,
);

// Plants: answer one read of the Ledger as a page; go on past the size.
it.effect.prop(
  "PC6 a page carries many small posts and stops soon after its words are large, and every post comes once, in order",
  {
    ...inputs,
    rows: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 6 }))),
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const origin = { _tag: "project", project: f.project, root: f.root } as const;
      const room = (rows?: number) =>
        projectPosts(
          f.runner,
          f.computer,
          origin,
          [f.guest],
          f.postContent,
          {},
          undefined,
          undefined,
          rows,
        ).client;
      const pin = yield* f.run(room().open("/public"));
      const pages = (rows?: number, after = zero) =>
        f.run(Stream.runCollect(room(rows).pages({ _tag: "history", read: pin, after })));
      const small = Array.from({ length: 11 }, (_, n) => draw.text + n);
      for (const [n, words] of small.entries())
        yield* f.run(room().submit(pin, delivery("small" + n), words));
      for (const [rows, count] of [
        [draw.rows, Math.ceil(small.length / draw.rows)],
        [undefined, 1],
      ] as const) {
        const got = yield* pages(rows);
        expect(got).toHaveLength(count);
        expect(got.flatMap((p) => p.rows).map((r) => r.words)).toEqual(small);
      }
      const size = 70_000;
      const large = Array.from({ length: 7 }, (_, n) => String(n).repeat(size));
      for (const [n, words] of large.entries())
        yield* f.run(room().submit(pin, delivery("large" + n), words));
      const got = yield* pages(undefined, Revision.make(small.length));
      expect(got.map((p) => p.rows.length)).toEqual([3, 3, 1]);
      expect(got.flatMap((p) => p.rows).map((r) => r.words)).toEqual(large);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plants: skip the look at the last kept row; show a kept row without reading it again.
it.effect.prop(
  "PC7 a file put back under a running host is read again whole, and an old row edited there is refused before it is shown",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      const ledger = yield* s.reopen;
      const { client, run } = yield* s.person(ledger, s.guest);
      const pin = yield* run(client.open("/public"));
      const read = (after = zero) =>
        run(Stream.runCollect(client.pages({ _tag: "history", read: pin, after }))).pipe(
          Effect.map((pages) => pages.flatMap((page) => page.rows).map((row) => row.words)),
        );
      const post = (name: string) =>
        run(client.submit(pin, delivery(name), draw.text + " " + name));
      const said = (...names: string[]) => names.map((name) => draw.text + " " + name);
      yield* post("kept");
      const cut = s.db.prepare("SELECT max(position) AS at FROM ledger_entries").get()!["at"]!;
      for (const name of ["one", "two"]) yield* post(name);
      expect(yield* read()).toEqual(said("kept", "one", "two"));
      s.db.prepare("DELETE FROM ledger_entries WHERE position > ?").run(cut);
      expect(yield* read()).toEqual(said("kept"));
      // The new rows take the places of the lost ones.
      for (const name of ["three", "four"]) yield* post(name);
      expect(yield* read()).toEqual(said("kept", "three", "four"));
      const edit = s.db.prepare(
        "UPDATE ledger_entries SET body = json_set(body, '$.sentAt', ?) WHERE stream = 'os/rooms/public' AND revision = 1",
      );
      expect(edit.run(draw.id + 1).changes).toBe(1);
      expect(yield* read(Revision.make(1))).toEqual(said("three", "four"));
      expect(yield* Effect.flip(read())).toMatchObject({ reason: "unavailable" });
    }).pipe(Effect.scoped),
  depth,
);

// Plants: compare only the id of a removal; do not compare the position of a post or a removal; compare a removal without its writer.
it.effect.prop(
  "PC7 an old post, removal or position edited under a running host is refused by a page, a read of the room and an export",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      const { client, run } = yield* s.person(yield* s.reopen, s.guest);
      const pin = yield* run(client.open("/public"));
      const local = delivery("removed");
      yield* run(client.submit(pin, local, draw.text));
      yield* run(client.remove("public", { issuer: s.root, local }));
      yield* run(client.submit(pin, delivery("last"), draw.text));
      const history = run(
        Stream.runCollect(client.pages({ _tag: "history", read: pin, after: zero })),
      );
      const before = yield* history;
      const others: Effect.Effect<unknown, SendFailed>[] = [
        run(client.read("public")),
        run(client.exportRoom(pin, { format: "jsonl", includeMine: false })),
      ];
      const refused = Effect.fnUntraced(function* (change: string) {
        for (const ask of [history, ...others])
          expect(yield* Effect.flip(ask), change).toMatchObject({
            reason: "unavailable",
          });
      });
      for (const ask of others) yield* ask;
      expect(before.flatMap((page) => page.rows).map((row) => row.words)).toEqual([
        undefined,
        undefined,
        draw.text,
      ]);
      const at = "WHERE stream = 'os/rooms/public' AND revision = ?";
      for (const [revision, change] of [
        [1, "position = position + 1000"],
        [1, "body = json_set(body, '$.sentAt', -1)"],
        [1, "metadata = json_set(metadata, '$.writer._tag', 'another')"],
        [2, "position = position + 1000"],
        [2, "id = id || 'x'"],
        [2, "body = json_set(body, '$.senders[0].actsFor', 'another')"],
        [2, "metadata = json_set(metadata, '$.writer._tag', 'another')"],
      ] as const) {
        const saved = s.db.prepare(`SELECT * FROM ledger_entries ${at}`).get(revision)!;
        expect(
          s.db.prepare(`UPDATE ledger_entries SET ${change} ${at}`).run(revision).changes,
        ).toBe(1);
        yield* refused(change);
        s.db
          .prepare(`UPDATE ledger_entries SET position = ?, id = ?, body = ?, metadata = ? ${at}`)
          .run(saved["position"]!, saved["id"]!, saved["body"]!, saved["metadata"]!, revision);
        expect(yield* history, "put back after " + change).toEqual(before);
        for (const ask of others) yield* ask;
      }
      // The post and its removal change places.
      for (const [from, to] of [
        [1, 99],
        [2, 1],
        [99, 2],
      ] as const)
        s.db.prepare(`UPDATE ledger_entries SET revision = ? ${at}`).run(to, from);
      yield* refused("changed places");
      s.db.prepare(`DELETE FROM ledger_entries ${at}`).run(1);
      yield* refused("lost");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: read a repeated change's receipt without its checks; do not compare it with the one that was kept.
it.effect.prop(
  "PC7 an old join edited under a running host is refused when the same join is sent again",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      const { client, run } = yield* s.person(yield* s.reopen, s.guest);
      const pin = yield* run(client.open("/public"));
      const first = { ...join(pin, draw.id), local: delivery("first") };
      const again = run(client.change(first));
      const joined = yield* again;
      yield* run(
        client.change({
          ...first,
          _tag: "leave",
          expected: joined.state.revision,
          local: delivery("left"),
        }),
      );
      const { state } = yield* run(client.membership(pin));
      expect(yield* again).toEqual(joined);
      const at = "WHERE stream = 'os/room-membership' AND revision = 1";
      const saved = s.db.prepare(`SELECT * FROM ledger_entries ${at}`).get()!;
      const set = s.db.prepare(`UPDATE ledger_entries SET body = ?, metadata = ? ${at}`);
      const { fingerprint: _, ...body } = JSON.parse(String(saved["body"])) as Record<
        string,
        Schema.Json
      > & { result: { state: Record<string, Schema.Json> } };
      const other = { ...body, result: { ...body.result, state: { ...body.result.state } } };
      other.result.state["revision"] = 77;
      const { metadata } = saved;
      for (const [change, bytes, by] of [
        ["result", JSON.stringify({ ...other, fingerprint: _ ?? null }), metadata],
        ["whole result", JSON.stringify({ ...other, fingerprint: fingerprint(other) }), metadata],
        ["writer", saved["body"], String(metadata).replace('"runner"', '"another"')],
      ] as const) {
        expect(set.run(bytes!, by!).changes).toBe(1);
        expect(yield* Effect.flip(again), change).toMatchObject({ reason: "unavailable" });
        expect((yield* run(client.membership(pin))).state).toEqual(state);
        set.run(saved["body"]!, metadata!);
        expect(yield* again, "put back after " + change).toEqual(joined);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read a whole stream for each mention.
it.effect.prop(
  "PC8 each post that mentions someone adds the same few rows to a page, however many there are",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ledger, cost } = counted(f.ledger);
      const { runner, run } = yield* f.install([f.guest], ledger);
      const origin = { _tag: "project", project: f.project, root: f.root } as const;
      const { client } = projectPosts(runner, f.computer, origin, [f.guest], f.postContent);
      const pin = yield* run(client.open("/public"));
      const rows = [];
      for (let round = 0; round < 3; round++) {
        for (let n = 0; n < 5; n++)
          yield* run(client.submit(pin, delivery(round + "-" + n), "@nobody" + draw.text));
        const { head } = yield* run(client.membership(pin));
        cost.rows = 0;
        const page = yield* run(
          client.page({ _tag: "history", read: pin, after: Revision.make(head - 1) }),
        );
        expect(page.reports).toHaveLength(5 * (round + 1));
        rows.push(cost.rows);
      }
      const [first, second, third] = rows;
      expect(third! - second!).toBe(second! - first!);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: do not compare how many posts the decisions put in a room with how many it has.
it.effect.prop(
  "PC9 a room that lost a post its decision put there answers nothing, and another room still answers",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      yield* s.add("public", s.room, s.path.slice(8), "own");
      yield* s.setup(s.room);
      yield* s.grant(s.room, "reader");
      yield* s.grant(s.room, "writer");
      const ledger = yield* s.reopen;
      yield* s.follow(ledger);
      const { client, run } = yield* s.person(ledger, s.guest);
      for (const [at, path] of ["/public", s.path].entries())
        for (const name of ["one", "two"])
          yield* run(
            Effect.flatMap(client.open(path), (pin) =>
              client.submit(pin, delivery(name + at), draw.text),
            ),
          );
      const lost = s.db.prepare(
        "DELETE FROM ledger_entries WHERE stream = 'os/rooms/public' AND revision = 2",
      );
      expect(lost.run().changes).toBe(1);
      for (const host of [ledger, yield* s.reopen]) {
        const { client, run } = yield* s.person(host, s.guest);
        const pin = yield* run(client.open("/public"));
        const pull = { _tag: "history", read: pin, after: zero } as const;
        for (const ask of [client.page(pull), client.membership(pin), client.read("public")])
          expect(yield* Effect.flip(run<unknown, SendFailed, never>(ask))).toMatchObject({
            reason: "unavailable",
          });
        expect(yield* run(client.read(s.room))).toHaveLength(2);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: give a page the unposted attempts of every room.
it.effect.prop(
  "PC10 an attempt that has not posted is in the pages of its own room only, while it waits and once it is closed",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const s = yield* shared(draw);
      yield* s.add("public", s.room, s.path.slice(8), "own");
      yield* s.setup(s.room);
      yield* s.grant(s.room, "reader");
      yield* s.grant(s.room, "writer");
      const ledger = yield* s.reopen;
      yield* s.follow(ledger);
      const { client, run } = yield* s.person(ledger, s.guest);
      const cut = yield* s.person(failing(ledger, "os/post-decisions"), s.guest);
      const pins = [yield* run(client.open("/public")), yield* run(client.open(s.path))] as const;
      const [own, other] = draw.order ? pins : ([pins[1], pins[0]] as const);
      const local = delivery("waiting");
      const tags = (read: typeof own) =>
        run(client.page({ _tag: "history", read, after: zero })).pipe(
          Effect.map((page) => page.rows.map((row) => row._tag)),
        );
      yield* Effect.exit(cut.run(cut.client.submit(own, local, draw.text)));
      expect(yield* tags(own)).toEqual(["pending"]);
      expect(yield* tags(other)).toEqual([]);
      yield* run(client.sync);
      yield* run(client.submit(own, delivery("said"), draw.text));
      expect(yield* tags(own)).toEqual(["posted", "notPosted"]);
      expect(yield* tags(other)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
