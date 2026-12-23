import { expect, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { admissions } from "@kalfa/program/view";
import { Arbitrary, Effect, FileSystem, Layer, Schema, Stream } from "effect";

import { readPack } from "./build-pack.ts";
import { services } from "./build.test-support.ts";
import { Pack, Tree } from "./index.ts";
import {
  build,
  install,
  native,
  root,
  script,
  source,
  testDisk,
  version,
} from "./Pack.test-support.ts";
import { depth, draws, refused } from "./Tree.test-support.ts";

const word = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-zA-Z_][A-Za-z0-9_-]{1,12}$/u)),
);
const paths = {
  ...draws,
  name: word,
  rooms: Arbitrary.array(word, { minLength: 1, maxLength: 4 }),
};

it.effect.prop(
  "P2 discovery keeps direct names in their own room and refuses collisions",
  paths,
  (draw) =>
    Effect.gen(function* () {
      const { name, rooms } = draw;
      const room = ["0a" + draw.id, ...rooms].join("/");
      const child = root + "/" + room;
      const peer = "0b" + draw.word;
      const base = [script(name), script(room + "/" + name), script(peer + "/" + name)];
      const files = draw.order ? base : base.toReversed();
      const calls: unknown[] = [];
      const added = "extra" + name;
      const { pack, tree } = yield* install(draw, [
        ...files,
        script(room + "/" + added),
        { path: "helper.ts" },
      ]);
      const at = (path: string) => pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
      const selected = yield* at(root);
      const nested = yield* at(child);
      const sibling = yield* at(root + "/" + peer);
      expect(new Set([selected.room, nested.room, sibling.room]).size).toBe(3);
      expect(selected.version).toBe(nested.version);
      expect(nested).toMatchObject({
        _tag: "script",
        reading: { source: "from . use helper", faults: [] },
      });
      expect((yield* tree.open(root)).entries.map((e) => [e.kind, e.name]).sort()).toEqual(
        [
          ["program", name],
          ["room", "0a" + draw.id],
          ["room", peer],
        ].sort(),
      );
      expect((yield* tree.open(child)).entries.map((e) => e.name).sort()).toEqual(
        [name, added].sort(),
      );
      expect((yield* tree.open(root + "/" + peer)).entries.map((e) => e.name)).toEqual([name]);
      yield* Effect.flip(pack.inspect(root, added).pipe(Effect.provideService(Tree, tree)));
      yield* Effect.flip(pack.resolve(selected).pipe(Effect.provideService(Tree, tree)));
      const imports = (paths: string[]) =>
        pack.imports(paths.map((path) => ({ path, name }))).pipe(Effect.provideService(Tree, tree));
      expect((yield* imports([child])).get(name)).toEqual(nested);
      expect((yield* Effect.flip(imports([root, root]))).reason).toBe("duplicate");
      expect((yield* Effect.flip(imports([root, child]))).reason).toBe("ambiguous");
      const entry = native(name, source(name, root, calls));
      for (const bad of [
        [script("." + name)],
        [script(name + ".bad")],
        [script("-" + name)],
        [script("bad!/" + name)],
        [script(name), script(name)],
        [entry, script(name)],
        [script(name), entry],
        [entry, entry],
        [script(name + "/other"), entry],
        [entry, script(name + "/other")],
        [script(name, "from . use")],
      ])
        yield* Effect.flip(build(bad));
      expect(calls).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "P3 imports follow the authenticated read through changes and loading",
  paths,
  (draw) =>
    Effect.gen(function* () {
      const { name } = draw;
      const path = root + "/" + draw.rooms.join("/");
      const calls: unknown[] = [];
      const pair = source(name, path, calls);
      let during: Effect.Effect<void> = Effect.void;
      const load = Effect.suspend(() => Effect.as(during, pair));
      const { pack, tree, browser, host, change, grant, setup, add, revoke } = yield* install(
        draw,
        [native(path.slice(root.length + 1) + "/" + name, pair, version(1), load)],
      );
      const inspect = (at = path, as = tree) =>
        pack.inspect(at, name).pipe(Effect.provideService(Tree, as));
      const first = yield* inspect();
      const resolve = (selection: typeof first, as = tree) =>
        pack.resolve(selection).pipe(Effect.provideService(Tree, as));
      // A pack's room is the project's own: a member uses it with nothing granted to them.
      yield* tree.check(first.room, "use");
      const owner = yield* browser([host]);
      yield* Effect.flip(resolve(first, owner));
      yield* change({ _tag: "restricted", room: first.room });
      const denied = yield* Effect.flip(inspect());
      expect(denied.reason).toBe("denied");
      expect(denied).toEqual(yield* Effect.flip(inspect(root + "/missing")));
      yield* Effect.flip(resolve(first));
      yield* setup(first.room);
      yield* grant(first.room, "reader");
      yield* Effect.flip(resolve(first));
      const fresh = yield* inspect();
      yield* inspect(path, owner);
      during = grant(first.room, "reader", undefined, "Delete").pipe(Effect.orDie, Effect.asVoid);
      expect((yield* Effect.flip(resolve(fresh))).reason).toBe("ended");
      yield* grant(first.room, "reader");
      during = Effect.void;
      yield* Effect.flip(resolve(fresh));
      const current = yield* inspect();
      yield* resolve(current);
      yield* refused(tree.check(first.room, "use"), "denied");
      const ancestor = (yield* tree.open(root)).read.room;
      yield* change({ _tag: "restricted", room: ancestor });
      yield* Effect.flip(inspect());
      yield* Effect.flip(resolve(current));
      yield* setup(ancestor);
      yield* grant(ancestor, "reader");
      const before = yield* inspect();
      yield* change({ _tag: "renamed", parent: "packs", room: ancestor, name: "renamed" });
      yield* add("packs", "replacement", "sample");
      let parent = "replacement";
      for (const [index, part] of draw.rooms.entries()) {
        const id = "other" + index;
        yield* add(parent, id, part);
        parent = id;
      }
      yield* change({
        _tag: "added",
        parent,
        entry: { kind: "program", name, id: before.version },
      });
      yield* Effect.flip(inspect());
      yield* Effect.flip(resolve(before));
      yield* revoke;
      expect((yield* Effect.flip(inspect())).reason).toBe("unauthenticated");
      expect(calls).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "P4 the declaration, filename and every callback agree before setup",
  { ...draws, name: word },
  (draw) =>
    Effect.gen(function* () {
      const { name } = draw;
      const calls: unknown[] = [];
      const pair = source(name, root, calls);
      const { declaration, spec, setup } = pair;
      const missing = Object.fromEntries([]);
      const other = source(name, "other", calls);
      const changed = (field: Schema.Codec<unknown, unknown>) =>
        Program.make(name, { ...spec, inputs: { accept: field } });
      const invalid = [
        source(name + "x", root, calls),
        { declaration },
        {
          declaration,
          implementation: Program.implement(declaration, {
            ...setup,
            inputs: { ...setup.inputs, extra: () => Effect.void },
          }),
        },
        {
          declaration,
          implementation: Reflect.apply(Program.implement, undefined, [
            declaration,
            { ...setup, inputs: missing },
          ]),
        },
        { ...pair, implementation: other.implementation },
        { ...pair, declaration: other.declaration },
        { ...pair, declaration: changed(Schema.String.annotate({ actions: [] })) },
        {
          ...pair,
          declaration: changed(
            Schema.Int.check(Schema.isGreaterThan(draw.id)).annotate({ actions: [] }),
          ),
        },
      ];
      for (const bad of invalid) yield* Effect.flip(build([native(name, bad)]));
      const { tree, pack } = yield* install(
        draw,
        invalid.map((bad, index) =>
          native("r" + index + "/" + name, pair, version(index), Effect.succeed(bad)),
        ),
      );
      for (const index of invalid.keys()) {
        const selected = yield* pack
          .inspect(root + "/r" + index, name)
          .pipe(Effect.provideService(Tree, tree));
        yield* Effect.flip(pack.resolve(selected).pipe(Effect.provideService(Tree, tree)));
      }
      expect(calls).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "P5 equal local names keep separate registrations, versions and handlers",
  { ...paths, id1: Program.DeliveryId },
  (draw) =>
    Effect.gen(function* () {
      const { name, id1 } = draw;
      const nested = "0" + draw.rooms.join("/");
      const calls: unknown[] = [];
      const a = source(name, root, calls);
      const b = source(name, nested, calls);
      const left = native(name, a, version(draw.id));
      const right = native(nested + "/" + name, b, version(draw.order ? draw.id : draw.id + 1));
      const files = draw.order ? [left, right] : [right, left];
      const { tree, pack: installed } = yield* install(draw, files);
      const pack = yield* build(files.toReversed());
      const inspect = (path: string) =>
        pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
      const first = yield* inspect(root);
      const second = yield* inspect(root + "/" + nested);
      for (const [path, choice] of [
        [root, first],
        [root + "/" + nested, second],
      ] as const) {
        const before = yield* installed.inspect(path, name).pipe(Effect.provideService(Tree, tree));
        expect(choice).toEqual(before);
      }
      const resolve = (choice: unknown) =>
        pack.resolve(choice).pipe(Effect.provideService(Tree, tree));
      for (const bad of [
        { ...first, room: second.room },
        { ...first, read: second.read },
        { ...first, name: name + "y" },
        { ...first, kind: "file" },
        { ...first, version: version(draw.id + 2) },
      ])
        yield* Effect.flip(resolve(bad));
      const one = yield* resolve(first);
      const two = yield* resolve(second);
      expect((yield* resolve(first)).program).toBe(one.program);
      expect(one.program).not.toBe(two.program);
      expect(one.name).toBe(root + "/" + name);
      expect(two.name).toBe(root + "/" + nested + "/" + name);
      expect(one.version).toBe(left.version);
      expect(two.version).toBe(right.version);
      yield* Layer.build(admissions([one.program, two.program]).layer);
      expect(calls).toEqual([]);
      for (const [selected, pair, label] of [
        [one, a, root],
        [two, b, nested],
      ] as const) {
        if (!Pack.matches(selected, pair)) return yield* Effect.die("wrong pair");
        yield* Stream.make(
          Program.deliver({ _tag: "accept", data: draw.word } as const, { id: id1 }),
        ).pipe(selected.program(), Stream.runDrain, Effect.provide(Journal.layerMemory));
        expect(calls.splice(0)).toEqual([
          ["init", label],
          [label, draw.word, id1],
          ["output", label],
        ]);
      }
      expect(Pack.matches(one, b)).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 inspection loads no code and resolution loads only its checked module",
  { ...draws, name: word },
  (draw) =>
    Effect.gen(function* () {
      const { name } = draw;
      const calls: unknown[] = [];
      const loads: string[] = [];
      const pair = source(name, root, calls);
      const good = native(
        name,
        pair,
        version(1),
        Effect.sync(() => {
          loads.push(name);
          return pair;
        }),
      );
      const bad = native(
        "other/" + name,
        pair,
        version(1),
        Effect.sync(() => {
          loads.push("other");
          throw new Error("unavailable");
        }),
      );
      const changed = native(
        "changed/" + name,
        pair,
        version(1),
        Effect.succeed(source(name, "replacement", calls)),
      );
      const { pack, tree } = yield* install(draw, [bad, good, changed]);
      const inspect = (path: string) =>
        pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
      const selected = yield* inspect(root);
      const sibling = yield* inspect(root + "/other");
      const replaced = yield* inspect(root + "/changed");
      expect(Object.keys(selected).sort()).toEqual([
        "_tag",
        "description",
        "kind",
        "name",
        "read",
        "room",
        "version",
      ]);
      expect(selected).toMatchObject({ description: { name } });
      expect(loads).toEqual([]);
      const resolve = (choice: typeof selected) =>
        pack.resolve(choice).pipe(Effect.provideService(Tree, tree));
      yield* Effect.flip(resolve({ ...selected, version: version(2) }));
      expect(loads).toEqual([]);
      yield* resolve(selected);
      yield* resolve(selected);
      expect(loads).toEqual([name]);
      yield* Effect.flip(resolve(replaced));
      yield* Effect.flip(resolve(sibling));
      expect(loads).toEqual([name, "other"]);
      expect(calls).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "P8 a walk checks both suffixes, exact script bytes, module versions and failed reads",
  { ...draws, name: word },
  (draw) =>
    Effect.gen(function* () {
      const { name } = draw;
      const { fs, root: base } = yield* testDisk(name, draw.id);
      const id = version(draw.id);
      const original = source(name, "host", []);
      const file = base.href + name + id;
      const helper = file + "/helper";
      const compile = (path: string) =>
        Effect.succeed({
          inputs: new Map([
            [file, id],
            [helper, id],
          ]),
          version: id,
          load: Effect.succeed({
            ...original,
            version: path.endsWith(name + ".fab.ts") ? id : version(draw.id + 1),
          }),
        });
      const walk = (disk: FileSystem.FileSystem) =>
        readPack(base, compile).pipe(Effect.provideService(FileSystem.FileSystem, disk));
      const first = yield* walk(fs);
      expect(first.changes.map((c) => c.entry.name)).toEqual(["sample", name, "0child", name]);
      const native = first.changes[1]!.entry;
      expect(native).toEqual({ kind: "program", id, name });
      const script = first.changes.at(-1)!.entry;
      const another = yield* walk({
        ...fs,
        readFile: () => Effect.succeed(new TextEncoder().encode("from . use task\n")),
      });
      expect(another.changes.at(-1)!.entry.id).not.toBe(script.id);
      expect((yield* walk(fs)).changes.at(-1)!.entry.id).toBe(script.id);
      for (const changed of [file, helper]) {
        const next = version(draw.id + 1);
        const stale = readPack(base, (path) =>
          compile(path).pipe(
            Effect.map(({ inputs }) => ({
              inputs: inputs.set(changed, next),
              version: next,
              load: Effect.succeed({ ...original, version: next }),
            })),
          ),
        );
        expect(
          (yield* Effect.flip(stale.pipe(Effect.provideService(FileSystem.FileSystem, fs)))).reason,
        ).toBe("input");
      }
      const unavailable = FileSystem.makeNoop({});
      for (const bad of [
        { ...fs, readFile: unavailable.readFile },
        {
          ...fs,
          readDirectoryEntries: (dir: string) =>
            dir.endsWith("/0child")
              ? unavailable.readDirectoryEntries(dir)
              : fs.readDirectoryEntries(dir),
        },
        {
          ...fs,
          lstat: (file: string) =>
            fs
              .lstat(file)
              .pipe(
                Effect.map((info) =>
                  file.endsWith(".fab") ? { ...info, type: "SymbolicLink" as const } : info,
                ),
              ),
        },
      ])
        yield* Effect.flip(walk(bad));
      yield* Effect.flip(
        readPack(base, () =>
          Effect.succeed({
            inputs: new Map([
              [file, id],
              [helper, id],
            ]),
            version: id,
            load: Effect.succeed({ ...original, version: version(draw.id + 1) }),
          }),
        ).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
      );
    }).pipe(Effect.provide(services)),
  depth,
);
