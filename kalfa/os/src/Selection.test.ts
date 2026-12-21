import { expect, it } from "@effect/vitest";
import { ProgramSelection } from "@kalfa/fabsh";
import { Effect, Schema } from "effect";

import { release, room, setup, status } from "./Fabsh.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "L1 only this prompt changes choices, and exec reads its own profile and room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { name, prompt, mail, cli } = f;
      const line = name + " as after";
      const first = yield* prompt(room);
      const other = yield* prompt();
      status(yield* first.line("from . use " + name + ", helper"), "local");
      for (const bad of [
        "from /bin use " + name + ",",
        "from /bin use " + name + ", " + name,
        "args --ticket",
        "from /bin use " + name + "\n" + line,
      ])
        status(yield* first.line(bad), "refused");
      for (const source of ["", "//" + line]) status(yield* first.line(source), "local");
      status(yield* first.line(line), "accepted");
      status(yield* other.line(line), "accepted");
      const profile = [{ base: room, room: ".", name }];
      yield* cli(line, "/public", { profile });
      yield* cli(line, room);
      const host = yield* f.install([f.host]);
      status(yield* host.run(host.p.fabsh(f.options).exec("/public", line)), "accepted");
      yield* Effect.scoped(Effect.flatMap(prompt(room), (p) => p.line("from . use " + name)));
      status(yield* (yield* prompt(room)).line(line), "accepted");
      const expected = [room, "/bin", room, "/bin", "/bin", "/bin"];
      expect((yield* mail()).map((e) => e.body)).toMatchObject(
        expected.map((path) => ({
          message: { selections: [{ registration: path + "/" + name }] },
        })),
      );
      expect(f.routeCalls).toEqual([
        f.selected + "/flow",
        "public/flow",
        "public/flow",
        f.selected + "/flow",
        "public/flow",
        f.selected + "/flow",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L2 a broken explicit choice blocks fallback and repairs without starting work",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { name, prompt, mail, cli, direct } = f;
      yield* f.add("public", f.room, f.child, "own");
      yield* f.setup(f.room);
      yield* f.installEntry(f.path, f.room, name);
      const p = yield* prompt("/public");
      const source = "from ./" + f.child + " use " + name;
      status(yield* p.line(source), "refused");
      status(yield* p.line(name), "refused");
      yield* f.grant(f.room, "reader");
      const path = f.path + "/" + name;
      const saved = direct.get(path)!;
      const profile = [{ base: f.path, room: ".", name }];
      for (const broken of [
        { ...saved, version: release + "a" },
        { ...saved, room: "bin" },
        { ...saved, declaration: direct.get("/bin/child")!.declaration },
      ]) {
        direct.set(path, broken);
        status(yield* p.line(name), "refused");
        yield* Effect.flip(cli(name, "/public", { profile }));
      }
      expect(f.routeCalls).toEqual([]);
      expect(yield* read(f.ledger)).toEqual([]);
      direct.set(path, saved);
      status(yield* p.line(name), "accepted");
      yield* cli(name, "/public", { profile });
      expect((yield* mail()).map((e) => e.body)).toMatchObject(
        [0, 1].map(() => ({
          message: { selections: [{ room: f.room, registration: path, version: release }] },
        })),
      );
      for (const from of [
        "../../bin",
        "./missing",
        "/packs/sample/child",
        "/public/\\bad",
        "/packs/sample/unknown/..",
      ]) {
        status(yield* p.line("from " + from + " use " + name), "refused");
        status(yield* p.line(name), "refused");
      }
      status(yield* p.line("from /bin use " + name), "local");
      status(yield* p.line(name), "accepted");
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L3 lookup is direct, ordered and names only readable alternatives",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { name, prompt, mail } = f;
      const first = draw.order ? "peer" : "second";
      const second = draw.order ? "second" : "peer";
      yield* f.add("packs", first, first);
      yield* f.add("packs", second, second);
      yield* f.add("packs", "hidden", "private" + draw.word, "own");
      yield* f.installEntry("/packs/" + first, first, "job");
      yield* f.installEntry("/packs/" + first, first, name);
      yield* f.installEntry("/packs/private" + draw.word, "hidden", "job");
      yield* f.addEntry(first, "file", "file", "data");
      const p = yield* prompt(room + "/child", { home: room });
      for (const bad of ["missing", "deeper", "file", "script"])
        status(yield* p.line(bad), "refused");
      status(yield* p.line(name), "accepted");
      status(yield* p.line("job"), "accepted");
      yield* f.installEntry("/packs/" + second, second, "job");
      const ambiguous = yield* p.line("job");
      status(ambiguous, "refused");
      for (const permitted of [first, second])
        expect(JSON.stringify(ambiguous)).toContain("/packs/" + permitted);
      expect(JSON.stringify(ambiguous)).not.toContain("private" + draw.word);
      status(yield* p.line("from .. use " + name), "local");
      status(yield* p.line(name), "accepted");
      for (const home of ["/packs/" + first, "/packs/" + second]) {
        const q = yield* prompt("/public", { home });
        status(yield* q.line("from ~/. use job"), "local");
        status(yield* q.line("job"), "accepted");
      }
      expect((yield* mail()).map((e) => e.body)).toMatchObject(
        [
          "/bin/" + name,
          "/packs/" + first + "/job",
          room + "/" + name,
          "/packs/" + first + "/job",
          "/packs/" + second + "/job",
        ].map((registration) => ({ message: { selections: [{ registration }] } })),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 check every argument and keep each selected origin and JSON value",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { name, mail } = f;
      const p = yield* f.prompt();
      status(yield* p.line("from " + room + " use " + name), "local");
      const line =
        "schedule --job " +
        name +
        " --note missing --step (child --ticket " +
        draw.word +
        " with { changes: @review }) as nightly";
      const range = "@after range --end " + (draw.id + 1) + " --start " + draw.id;
      for (const source of [
        line.replace("child", "unknown"),
        line.replace("--ticket", "--other"),
        line.replace(name, "unknown"),
        range.replace("--end", "--other"),
        range + " --start 1",
        "@after range --start 1",
        "@after range --start 2 --end 1",
        "@after range --start 0 --end 0",
        "@after range --start no --end 1",
        '@after check --commit ""',
      ])
        status(yield* p.line(source), "refused");
      expect(yield* read(f.ledger)).toEqual([]);
      status(yield* p.line(line), "accepted");
      status(yield* p.line(range), "accepted");
      const selected = (name: string) => ({ name, version: release });
      expect((yield* mail())[0]?.body).toMatchObject({
        message: {
          _tag: "start",
          alias: "nightly",
          start: {
            program: selected("schedule"),
            bindings: [],
            args: {
              job: selected(name),
              note: "missing",
              step: {
                program: selected("child"),
                args: { ticket: draw.word },
                bindings: [{ role: "changes", actor: "review" }],
              },
            },
          },
          selections: expect.arrayContaining([
            { ...selected(name), registration: room + "/" + name, room: f.selected },
            { ...selected("child"), registration: "/bin/child", room: "bin" },
            { ...selected("schedule"), registration: "/bin/schedule", room: "bin" },
          ]),
        },
      });
      expect((yield* mail(f.actor.to.name))[0]?.body).toMatchObject({
        message: { _tag: "range", data: { start: String(draw.id), end: draw.id + 1 } },
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 typed mail keeps the room of each equal-name equal-version program",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const p = yield* f.prompt();
      for (const path of ["/bin", room]) {
        status(yield* p.line("from " + path + " use " + f.name), "local");
        status(yield* p.line("@after choose --job " + f.name), "accepted");
      }
      expect((yield* f.mail(f.actor.to.name)).map((e) => e.body)).toMatchObject(
        ["/bin", room].map((path) => ({
          message: {
            _tag: "choose",
            data: {
              job: {
                name: f.name,
                version: release,
                source: {
                  room: path === room ? f.selected : "bin",
                  registration: path + "/" + f.name,
                },
              },
            },
          },
        })),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 a typed step encodes its child fields with their declared codecs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.installEntry("/bin", "bin", "encoded", { ticket: Schema.NumberFromString });
      const p = yield* f.prompt();
      status(
        yield* p.line("@after runstep --step (encoded --ticket " + draw.word + ")"),
        "accepted",
      );
      expect((yield* f.mail(f.actor.to.name))[0]?.body).toMatchObject({
        message: {
          data: {
            step: {
              args: { ticket: String(draw.word) },
              program: { source: { room: "bin", registration: "/bin/encoded" } },
            },
          },
        },
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 a selected program precedes plain text while quoted names stay text",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      yield* f.installEntry("/bin", "bin", "pick", {
        item: Schema.Union([ProgramSelection, Schema.String]),
      });
      const p = yield* f.prompt();
      status(yield* p.line("from " + room + " use " + f.name), "local");
      for (const value of [f.name, JSON.stringify(f.name), "unknown"])
        status(yield* p.line("pick --item " + value), "accepted");
      expect((yield* f.mail()).map((e) => e.body)).toMatchObject(
        [{ name: f.name, version: release }, f.name, "unknown"].map((item) => ({
          message: { start: { args: { item } } },
        })),
      );
    }).pipe(Effect.scoped),
  depth,
);
