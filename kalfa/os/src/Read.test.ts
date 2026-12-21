import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, Position, Revision, type Transaction, Unreachable } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Redacted } from "effect";

import { Tree } from "./index.ts";
import { depth, draws, fixture, refused } from "./Tree.test-support.ts";

const wrap = (ledger: Ledger["Service"], read: (tx: Transaction) => Transaction["read"]) =>
  Ledger.of({
    ...ledger,
    transaction: (step) => ledger.transaction((tx) => step({ ...tx, read: read(tx) })),
  });

it.effect.prop(
  "T7 only loss of the last grant ends a read and restoration starts at its position",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        ledger,
        guest,
        browser,
        add,
        change,
        send,
        room,
        name,
        path,
        me,
        them,
        grant,
        fact,
        setup,
      } = yield* fixture(draw);
      const paged = wrap(ledger, (tx) => (stream, after) => tx.read(stream, after, { limit: 1 }));
      const fresh = browser([guest], paged);
      const tree = yield* fresh;
      yield* add("public", room, name, "own");
      yield* setup(room);
      yield* add(room, "child", "child");
      yield* add("child", "deep", "deep", "own");
      yield* grant("deep", "reader");
      const role = "role:" + room + "/team";
      yield* fact(role, "owner", me, "First");
      yield* grant(room, "readRole", role);
      const direct = (on: boolean) => grant(room, "reader", them, on ? "Write" : "Delete");
      const group = (on: boolean) => fact(role, "member", them, on ? "Write" : "Delete");
      const [first, last] = draw.order ? [direct, group] : [group, direct];
      const started = yield* first(true);
      yield* last(true);
      const old = yield* tree.open(path + "/child/deep");
      expect(old.read.since).toBe(started.position);
      yield* first(false);
      yield* change({ _tag: "renamed", parent: "public", room, name: "renamed" });
      yield* send("other", { type: "unrelated", body: null });
      yield* grant(room, "writer");
      expect(yield* (yield* fresh).resume(old.read)).toEqual(old);
      yield* last(false);
      yield* refused(tree.resume(old.read), "ended");
      yield* refused(tree.open("/public/renamed/child/deep"), "denied");
      const restored = yield* first(true);
      const again = yield* fresh;
      yield* refused(again.resume(old.read), "ended");
      const replacement = yield* again.open("/public/renamed/child/deep");
      expect(replacement.read).toEqual({ ...old.read, since: restored.position });
      yield* first(false);
      const next = yield* last(true);
      yield* refused((yield* fresh).resume(replacement.read), "ended");
      expect((yield* tree.open("/public/renamed/child/deep")).read.since).toBe(next.position);
    }),
  depth,
);

it.effect.prop(
  "T8 a read needs the exact binding and complete history, and only returns current rows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        project,
        computer,
        ledger,
        guest,
        host,
        browser,
        add,
        room,
        name,
        path,
        grant,
        setup,
      } = yield* fixture(draw);
      const tree = yield* browser([host, guest]);
      const created = yield* add("public", room, name);
      yield* add(room, "child", "child", "own");
      yield* setup("child");
      yield* grant("child", "reader");
      const { read, entries } = yield* tree.open(path);
      expect(entries).toEqual([{ name: "child", kind: "room", id: "child" }]);
      expect(read.since).toBe(created.position);
      for (const bad of [
        { ...read, room: "child" },
        { ...read, project: ProjectId.make(project + "other") },
        { ...read, computer: Process.Place.make(computer + "else") },
        { ...read, readers: read.readers.toReversed() },
        { ...read, readers: read.readers.slice(1) },
        { ...read, since: Position.make(read.since + 1) },
      ])
        yield* refused(tree.resume(bad), "ended");
      for (const bad of [
        { ...read, extra: true },
        { ...read, readers: [{ ...read.readers[0], extra: true }] },
      ])
        yield* refused(tree.resume(bad), "invalid");
      yield* grant("child", "reader", undefined, "Delete");
      expect(yield* tree.resume(read)).toEqual({ read, entries: [], rooms: [] });
      const failure = new Unreachable({ cause: Redacted.make(new Error("outage")) });
      for (const stream of [Tree.stream, Permissions.STREAM, Identity.STREAM]) {
        for (const fault of ["middle", "last", "position", "cursor", "malformed", "failure"]) {
          const source = wrap(ledger, (tx) => (key, after) => {
            const page = tx.read(key, after, { limit: 1 });
            if (key !== stream) return page;
            if (fault === "middle" && after === 0) return { ...page, entries: [] };
            if (fault === "last" && Option.isNone(page.next)) return { ...page, entries: [] };
            if (fault === "cursor" && after === 0)
              return { ...page, next: Option.some(Revision.make(0)) };
            if (after !== 1) return page;
            if (fault === "failure") throw failure;
            if (fault === "position")
              return {
                ...page,
                entries: page.entries.map((e) => ({ ...e, position: Position.make(1) })),
              };
            if (fault === "malformed")
              return { ...page, entries: page.entries.map((e) => ({ ...e, body: null })) };
            return page;
          });
          const broken = yield* browser([host, guest], source);
          yield* refused(broken.resume(read), "unavailable");
        }
      }
      const offline = yield* browser([host, guest], {
        ...ledger,
        transaction: () => Effect.fail(failure),
      });
      yield* refused(offline.open(path), "unavailable");
      yield* refused(offline.check(room, "read"), "unavailable");
    }),
  depth,
);

it.effect.prop(
  "T10 changing just the room cannot retarget a read even at a shared position",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { browser, add, room, name, path, change } = yield* fixture(draw);
      const tree = yield* browser();
      const bin = yield* tree.open("/bin");
      const packs = yield* tree.open("/packs");
      expect(bin.read.since).toBe(packs.read.since);
      yield* add("public", room, name);
      const old = yield* tree.open(path);
      yield* change({ _tag: "renamed", parent: "public", room, name: "renamed" });
      const again = yield* browser();
      expect(yield* again.resume(old.read)).toEqual(old);
      for (const [first, second] of [
        [bin, packs],
        [packs, bin],
      ] as const)
        yield* refused(again.resume({ ...first.read, room: second.read.room }), "ended");
    }),
  depth,
);
