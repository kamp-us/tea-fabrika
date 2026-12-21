import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { EntryId, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Stream } from "effect";

import { Tree } from "./index.ts";
import { depth, draws, fixture, refused } from "./Tree.test-support.ts";

it.effect.prop(
  "T6 installation, rename and grants enforce layout and current authority at append",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        project,
        ledger,
        guest,
        host,
        browser,
        add,
        change,
        room,
        name,
        path,
        me,
        them,
        grant,
        setup,
        revoke,
      } = yield* fixture(draw);
      const tree = yield* browser();
      const added = {
        _tag: "added",
        parent: "public",
        entry: { kind: "room", id: room, name },
        access: "own",
      };
      for (const bad of [
        change(added, guest),
        change(added, host, ProjectId.make(project + "other")),
        change({ ...added, entry: { ...added.entry, hidden: true } }),
        change({ ...added, extra: true }),
        add("missing", room, name),
        add(room, room, name),
        add("root", room, name),
        change({ _tag: "renamed", parent: "root", room: "bin", name }),
        ledger.append(Tree.stream, EntryId.make("raw"), { type: "changed", body: added }),
      ])
        yield* Effect.flip(bad);
      yield* change(added);
      yield* add(room, "child", "child");
      yield* add("public", "occupied", "occupied");
      for (const bad of [
        grant(room, "owner", them, "First", guest),
        grant(room, "reader", them, "Write", guest),
        grant("bin", "writer", me),
        grant("missing", "reader"),
        grant("child", "reader"),
        grant(room, "parent", "room:public"),
      ])
        yield* Effect.flip(bad);
      yield* setup(room);
      yield* grant(room, "reader");
      const old = yield* tree.open(path);
      expect(old.entries).toEqual([{ id: "child", name: "child", kind: "room" }]);
      const rename = { _tag: "renamed", parent: "public", room, name: "new" };
      for (const bad of [
        change(rename, guest),
        change({ ...rename, name: "occupied" }),
        change({ ...rename, parent: "packs" }),
        add("packs", room, "fresh"),
        add("public", "new", name),
        add("child", room, "child"),
        grant(room, "owner", them, "First"),
        grant(room, "user", them, "Write", guest),
      ])
        yield* Effect.flip(bad);
      for (const bad of ["", "/", "..", ".", "a b", "a\\b", '"a"'])
        yield* Effect.flip(change({ ...rename, name: bad }));
      yield* change(rename);
      yield* refused(tree.open(path), "denied");
      yield* add("public", "replacement", name);
      expect((yield* tree.open(path)).read.room).toBe("replacement");
      expect(yield* tree.resume(old.read)).toEqual(old);
      expect(yield* tree.open("/public/new")).toEqual(old);
      const stale = grant(room, "writer", them);
      yield* grant(room, "writer", me, "Delete");
      yield* Effect.flip(stale);
      yield* refused(tree.check(room, "write"), "denied");
      const rows = yield* Stream.runCollect(ledger.read(Tree.stream, Revision.make(0)));
      expect(rows[0]).toMatchObject({
        type: "changed",
        body: added,
        metadata: {
          tree: { project, sentAt: draw.id },
          identity: { _tag: "stamped", senders: [host] },
        },
        revision: 1,
      });
      expect(rows.at(-1)?.revision).toBe(rows.length);
      expect((yield* ledger.transaction((tx) => tx.head(Permissions.STREAM))).revision).toBe(6);
      // A different command can manage its own room, even if the installer created it.
      yield* add("public", "other", "other", "own");
      yield* grant("other", "reader", them);
      yield* grant("other", "owner", them, "First");
      yield* grant("other", "reader", me, "Write", guest);
      yield* Effect.flip(grant("other", "reader", them, "Delete", host));
      yield* Effect.flip(grant("other", "user", them, "Write", guest));
      yield* revoke;
      yield* Effect.flip(grant("other", "reader", me, "Delete", guest));
      yield* Effect.flip(change({ ...rename, name: "again" }, guest));
    }),
  depth,
);
