import { expect, it } from "@effect/vitest";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Schema } from "effect";

import { depth, draws, fixture, refused } from "./Tree.test-support.ts";

it.effect.prop(
  "T2 only rooms hold names and proc lists readable processes by stable id",
  { ...draws, process: Arbitrary.schema(Process.Id) },
  (draw) =>
    Effect.gen(function* () {
      const { browser, add, change, room, name, path, them, grant, seal } = yield* fixture(draw);
      const tree = yield* browser();
      const root = yield* tree.open("/");
      const tops = ["bin", "users", "packs", "proc", "etc", "public", "private"];
      expect(root.entries).toEqual(tops.map((id) => ({ kind: "room", name: id, id })));
      expect(root.rooms).toEqual(tops.map((id) => ({ id, access: "own" })));
      const file = { kind: "file", name: "profile.fab", id: "file" + draw.id };
      const program = {
        kind: "program",
        name: "tool",
        id: draw.word.toString(16).padStart(64, "0"),
      };
      const process = { kind: "process", name: draw.process, id: draw.process };
      const put = (parent: string, entry: Schema.Json, fields: Record<string, Schema.Json> = {}) =>
        change({ _tag: "added", parent, entry, ...fields });
      yield* add("public", room, name);
      yield* add("packs", room + "a", name);
      for (const entry of draw.order ? [file, program] : [program, file]) yield* put(room, entry);
      expect((yield* tree.open(path)).entries).toEqual(
        draw.order ? [file, program] : [program, file],
      );
      expect((yield* tree.open("/packs/" + name)).entries).toEqual([]);
      const secret = "hidden" + draw.id;
      const label = "meeting " + draw.word;
      yield* put("private", { kind: "room", id: secret, name: secret }, { access: "own", label });
      yield* put("proc", process, { room: secret });
      expect((yield* tree.open("/private")).rooms).toEqual([]);
      expect((yield* tree.open("/proc")).entries).toEqual([]);
      for (const relation of ["reader", "writer", "user"]) yield* grant(secret, relation, them);
      yield* seal(secret);
      const visible = yield* tree.open("/private");
      expect(visible.entries).toEqual([{ name: secret, kind: "room", id: secret }]);
      expect(visible.rooms).toEqual([{ id: secret, access: "own", label }]);
      expect((yield* tree.open("/proc")).entries).toEqual([process]);
      for (const entry of [file, program, process])
        yield* Effect.flip(add(entry.id, "child", "child"));
      for (const id of ["", "x y", "bad:ref", "#bad", "/path", ".", ".."])
        yield* Effect.flip(add(room, id, "invalid"));
      for (const id of ["", program.id.slice(1), "Z" + program.id.slice(1), program.id + "0"])
        yield* Effect.flip(put(room, { ...program, name: "other", id }));
      for (const id of ["", "pid" + draw.id, draw.process.slice(1)])
        yield* Effect.flip(put("proc", { kind: "process", id, name: id }, { room }));
      for (const bad of [
        put("bin", { ...file, content: "extra" }),
        put("bin", { ...program, handler: true }),
        put("proc", { ...file }),
        put("public", process, { room }),
        put("proc", { ...process, name: "alias" }, { room }),
        put("public", { ...file, name: "copy" }, { label: "no" }),
        add("private", "other", "name", "own"),
        add("private", "more", "more"),
      ])
        yield* Effect.flip(bad);
    }),
  depth,
);

it.effect.prop(
  "T3 path failures and mixed listings conceal every unreadable descendant",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { browser, add, change, room, name, path, them, grant, ledger } = yield* fixture(draw);
      const tree = yield* browser();
      yield* add("public", room, name);
      yield* add(room, "hidden", "hidden", "own");
      yield* add("hidden", "reachable", "reachable", "own");
      yield* grant("reachable", "reader", them);
      const file = { kind: "file", name: "a", id: "plain" };
      const program = { kind: "program", name: "b", id: "a".repeat(64) };
      const pid = crypto.randomUUID();
      const process = { kind: "process", name: pid, id: pid };
      yield* change({ _tag: "added", parent: "proc", entry: process, room });
      for (const entry of [file, program]) yield* change({ _tag: "added", parent: room, entry });
      for (const child of draw.order ? ["A", "B"] : ["B", "A"])
        yield* add(room, "id" + child, child);
      const children = (draw.order ? ["A", "B"] : ["B", "A"]).map((name) => ({
        name,
        kind: "room",
        id: "id" + name,
      }));
      const heads = ledger.transaction((tx) =>
        ["os/tree", "permissions/relationships", "identity/membership"].map((stream) =>
          tx.head(stream),
        ),
      );
      const before = yield* heads;
      const shown = yield* tree.open(path);
      expect(shown.entries).toEqual([file, program, ...children]);
      expect(shown.rooms).toEqual(children.map(({ id }) => ({ id, access: "inherited" })));
      const missing = yield* refused(tree.open(path + "/missing"), "denied");
      for (const bad of [
        path + "/a",
        path + "/b",
        "/proc/" + pid,
        path + "/hidden",
        path + "/hidden/reachable",
        "/missing",
        "/public/missing",
      ]) {
        const error = yield* refused(tree.open(bad), "denied");
        expect(JSON.stringify(error)).toBe(JSON.stringify(missing));
        expect(error.cause).toBeUndefined();
      }
      for (const bad of [
        "",
        name,
        "//",
        path + "/",
        path + "//A",
        path + "/hidden/../A",
        path + "/.",
        path + "/..",
        path + "/a b",
        path + "/a\tb",
        path + "/a\\b",
        '/"quoted"',
        "/'quoted'",
      ])
        yield* refused(tree.open(bad), "invalid");
      expect(yield* heads).toEqual(before);
    }),
  depth,
);
