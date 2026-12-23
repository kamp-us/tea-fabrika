import { expect, it } from "@effect/vitest";
import { read } from "@kalfa/fabsh";
import { TreeRefused } from "@kalfa/kernel";
import { Program } from "@kalfa/program";
import { Arbitrary, Deferred, Effect, Fiber, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import { release, room, status } from "./Fabsh.test-support.ts";
import { type Fabsh } from "./Fabsh.ts";
import { bin, create, edit, leaf, personalHost, profile } from "./Files.test-support.ts";
import { Script, Tree } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { native, script, version } from "./Pack.test-support.ts";
import { history, inputs } from "./Posts.test-support.ts";
import { scriptStart } from "./Script.ts";
import { id } from "./Send.test-support.ts";
import { SendFailed } from "./Send.ts";
import { depth } from "./Tree.test-support.ts";

it.effect.prop(
  "F6 fresh lines refresh only reliable imports in each prompt and across login",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, files, save, run, prompt, exec, starts, open } = yield* personalHost(draw);
      const before = yield* prompt();
      const second = yield* prompt();
      const at = bin(f.name);
      const first = yield* save(create(at, ""));
      yield* save(create(bin("helper"), ""));
      const from = "from ~/bin use " + f.name + ", helper";
      const imported = yield* save(
        create(profile, from + "\n# private post\nsummon child\nbad // trailing"),
      );
      for (const p of [before, second])
        for (const name of [f.name, "helper"]) status(yield* p.line(name), "local");
      expect(starts.map((start) => start.file.name)).toEqual([
        at.name,
        "helper.fab",
        at.name,
        "helper.fab",
      ]);
      status(yield* exec(f.name), "local");
      let current = imported;
      for (const changes of [
        "from . use helper\nfrom ~/bin use",
        "from . use helper,",
        "from . use helper\nfrom ~/bin use   ",
        "from . use helper\nfrom ~/bin use helper",
        "from . use helper // bad",
      ]) {
        current = yield* save(edit(current, changes));
        const reopened = yield* prompt(yield* open());
        for (const name of [f.name, "helper"]) status(yield* reopened.line(name), "local");
        expect(yield* run(files.offers)).toEqual([]);
      }
      const broken = yield* save(edit(first, "bad // comment"));
      status(yield* before.line(f.name), "refused");
      yield* run(files.remove(delivery("delete"), broken));
      status(yield* exec(f.name), "refused");
      const recreated = yield* save(create(at, ""));
      for (const path of ["./bin", "/users/" + f.member + "/bin", "~/bin/../bin"]) {
        current = yield* save(edit(current, "from " + path + " use " + f.name + ", helper"));
        status(yield* second.line(f.name), "local");
        expect(starts.at(-1)?.file).toEqual(recreated);
      }
      status(yield* before.line("from ~/missing/../bin use " + f.name), "refused");
      status(yield* before.line(f.name), "refused");
      status(yield* second.line(f.name), "local");
      expect(f.calls).toEqual([]);
      expect(yield* f.mail()).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F7 a source switch needs its exact live answer and a refusal survives login",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, files, run, save, starts, open, prompt, exec } = yield* personalHost(draw);
      const original = "from ~/bin use " + f.name;
      yield* save(create(bin(f.name), ""));
      yield* save(create({ ...profile, name: f.name + ".fab" }, ""));
      let current = yield* save(create(profile, original));
      const p = yield* prompt();
      status(yield* p.line(f.name), "local");
      const replace = Effect.fnUntraced(function* (text: string) {
        current = yield* save(edit(current, text));
      });
      yield* replace("from . use " + f.name);
      const [offer] = yield* run(files.offers);
      const home = "/users/" + f.member;
      expect(offer).toMatchObject({
        previous: { room: home + "/bin", name: f.name },
        proposed: { room: home, name: f.name },
      });
      const waiting = yield* p.line(f.name);
      status(waiting, "refused");
      expect(JSON.stringify(waiting)).toContain(home + "/bin");
      expect(JSON.stringify(waiting)).toContain('"' + home + '"');
      for (const change of [
        { ...offer!, id: "wrong" },
        { ...offer!, previous: offer!.proposed },
        { ...offer!, proposed: { ...offer!.proposed, name: "other" } },
      ])
        expect(yield* Effect.result(run(files.choose(change, true)))).toMatchObject({
          _tag: "Failure",
          failure: { reason: "conflict" },
        });
      yield* replace(original);
      yield* replace("from . use " + f.name);
      yield* Effect.flip(run(files.choose(offer!, true)));
      const [currentOffer] = yield* run(files.offers);
      yield* run(files.choose(currentOffer!, true));
      expect(starts).toHaveLength(1);
      status(yield* p.line(f.name), "local");
      expect(starts.at(-1)?.file.room).toBe("home");
      yield* run(files.remove(delivery("drop"), current));
      const [implicit] = yield* run(files.offers);
      expect(implicit?.proposed.room).toBe("/bin");
      yield* run(files.choose(implicit!, false));
      current = yield* save(create(profile, "from ~/bin use other"));
      const fresh = yield* open();
      expect(yield* run(fresh.files.offers)).toEqual([]);
      const q = yield* prompt(fresh);
      for (const outcome of [yield* p.line(f.name), yield* q.line(f.name), yield* exec(f.name)]) {
        status(outcome, "refused");
        expect(JSON.stringify(outcome)).toContain("/bin");
        expect(JSON.stringify(outcome)).toContain(home);
      }
      expect(starts).toHaveLength(2);
      const sent: unknown[] = [];
      const override = yield* prompt(fresh, { remote: record(sent) });
      status(yield* override.line("from /bin use " + f.name), "local");
      status(yield* override.line(f.name), "local");
      expect(sent).toHaveLength(2);
      status(yield* q.line(f.name), "refused");
      yield* replace("from . use " + f.name);
      status(yield* q.line(f.name), "local");
      expect(starts.at(-1)?.file.room).toBe("home");
      yield* replace("from . use " + f.name + ", helper");
      yield* replace("from . use " + f.name);
      const [pack] = yield* run(files.offers);
      expect(pack?.proposed.room).toBe(room);
      const offline = yield* open({ tree: undefined });
      expect(yield* run(offline.files.offers)).toEqual([]);
      yield* Effect.flip(run(offline.files.choose(pack!, true)));
      yield* f.add("packs", "other", "other");
      yield* f.installEntry("/packs/other", "other", "helper");
      expect(yield* run(files.offers)).toEqual([]);
      yield* Effect.flip(run(files.choose(pack!, true)));
      status(yield* p.line("helper"), "refused");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 only checked current scripts reach a private receiver",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, files, run, prompt, save, starts, open, exec, runner, session } =
        yield* personalHost(draw);
      const sent: unknown[] = [];
      const remote = record(sent);
      const child = yield* save(create(bin("nested"), leaf));
      const source = "from ~/bin use nested\nargs --ticket\nnested --ticket $ticket as nested";
      const at = bin(f.name);
      const file = yield* save(create(at, source));
      const imported = yield* save(create(profile, "from ~/bin use " + f.name));
      const p = yield* prompt(session, { remote });
      const command = f.name + " --ticket " + draw.word + " as job";
      status(yield* p.line(command), "local");
      const first = starts[0]!;
      expect(first.file).toEqual(file);
      expect(first.script.source).toBe(source);
      expect(first.checked).toMatchObject({ alias: "job", start: { args: { ticket: draw.word } } });
      expect(first.steps.steps[0]).toMatchObject({
        args: { ticket: draw.word },
        program: { name: "nested" },
      });
      expect(first.children.get("nested")?.script.source).toBe(leaf);
      yield* run(first.fresh);
      const saved = f.direct.get("/bin/child")!;
      const declaration = Program.make("child", {
        args: { ticket: Schema.String },
        inputs: {},
        outputs: {},
        events: {},
        startup: { actions: [] },
        needs: [],
      });
      f.direct.set("/bin/child", { ...saved, declaration });
      expect(yield* Effect.result(run(first.fresh))).toMatchObject({ _tag: "Failure" });
      f.direct.set("/bin/child", saved);
      status(yield* p.line(f.name + " --ticket nonsense"), "refused");
      status(yield* p.line("from /users/" + f.member + "/bin use " + f.name), "local");
      const empty = yield* open({ receive: undefined });
      const waiting = yield* prompt(empty, { remote });
      const key = delivery("attempt");
      status(yield* waiting.line(command, key), "pending");
      const changed = yield* save(edit(child, leaf + "\n// " + draw.text));
      yield* Effect.flip(run(first.fresh));
      status(yield* waiting.line(command, key), "confirmationRequired");
      status(yield* exec(command), "local");
      expect(starts.at(-1)?.version).not.toBe(first.version);
      const again = yield* save(edit(changed, leaf));
      status(yield* exec(command), "local");
      expect(starts.at(-1)?.version).toBe(first.version);
      status(
        yield* p.line("schedule --step (" + f.name + " --ticket 1) --job child --note ok"),
        "pending",
      );
      status(
        yield* p.line("schedule --job " + f.name + " --step (child --ticket 1) --note ok"),
        "pending",
      );
      const cycle = yield* save(edit(again, "from . use " + f.name));
      status(yield* p.line(command), "refused");
      const bad = yield* save(edit(cycle, "broken // error"));
      status(yield* exec(command), "refused");
      yield* run(files.remove(delivery("delete"), bad));
      status(yield* exec(command), "refused");
      for (const line of [
        "schedule --step (" + f.name + " --ticket 1) --job child --note ok",
        "schedule --job " + f.name + " --step (child --ticket 1) --note ok",
      ])
        status(yield* p.line(line), "refused");
      expect(sent).toEqual([]);
      expect(starts).toHaveLength(3);
      expect(yield* f.mail()).toEqual([]);
      expect(JSON.stringify(yield* history(runner))).not.toContain("unique-sentinel");
      status(yield* p.line("from /bin use " + f.name), "local");
      status(yield* p.line(f.name), "local");
      expect(sent).toHaveLength(2);
      expect(JSON.stringify(sent)).not.toContain("/users/");
      status(yield* exec(command), "refused");
      yield* save(edit(imported, "from /bin use " + f.name));
      const [offer] = yield* run(files.offers);
      yield* run(files.choose(offer!, true));
      expect(sent).toHaveLength(2);
      status(yield* (yield* prompt(session, { remote })).line(f.name), "local");
      expect(sent).toHaveLength(3);
      const laptop = yield* open({ tree: undefined });
      const local = yield* prompt(laptop, { remote });
      status(yield* local.line("from /bin use child"), "local");
      status(yield* local.line("child --ticket " + draw.word), "local");
      expect(sent).toHaveLength(5);
      status(yield* local.line("from ~/bin use helper"), "refused");
      status(yield* local.line("helper"), "refused");
      yield* save(create(bin("helper"), "bad // broken"));
      status(yield* local.line("from ~/bin use helper"), "refused");
      status(yield* local.line("helper"), "refused");
      expect(sent).toHaveLength(5);
    }).pipe(Effect.scoped),
  depth,
);
function record(sent: unknown[]): NonNullable<Fabsh["remote"]> {
  return {
    posts: {
      issuer: id(),
      sync: Effect.void,
      lookup: () => Effect.die("post"),
      open: () => Effect.fail(new SendFailed({ reason: "unavailable" })),
      read: () => Effect.die("post"),
      submit: () => Effect.die("post"),
      remove: () => Effect.die("post"),
    },
    prepare: (issuer, path, line) =>
      Effect.sync(() => {
        sent.push({ issuer, path, line });
        return { _tag: "local" } as const;
      }),
    admit: () => Effect.die("unexpected dispatch"),
  };
}

it.effect.prop(
  "F8 a private file that several files import is read once in one check, and a change to it still stops the start",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, f, open, prompt, runner, run, starts } = yield* personalHost(draw);
      const name = (level: number, side: string) => "n" + level + side;
      const last = yield* save(create(bin(name(0, "a")), ""));
      yield* save(create(bin(name(0, "b")), ""));
      const calls = (level: number) => {
        const [a, b] = [name(level, "a"), name(level, "b")];
        return "from . use " + a + ", " + b + "\n" + a + "\n" + b;
      };
      const levels = 5;
      for (let level = 1; level <= levels; level++)
        for (const side of ["a", "b"])
          yield* save(create(bin(name(level, side)), calls(level - 1)));
      yield* save(create(profile, "from ~/bin use " + f.name));
      const top = yield* save(create(bin(f.name), calls(0)));
      let reads = 0;
      const ledger = {
        ...runner,
        transaction: ((step) => {
          reads++;
          return runner.transaction(step);
        }) as typeof runner.transaction,
      };
      const p = yield* prompt(yield* open({ ledger }));
      let current = top;
      const readsFor = Effect.fnUntraced(function* (level: number) {
        current = yield* save(edit(current, calls(level) + "\n// " + level));
        reads = 0;
        status(yield* p.line(f.name), "local");
        return reads;
      });
      const [two, three, four, five] = [
        yield* readsFor(2),
        yield* readsFor(3),
        yield* readsFor(4),
        yield* readsFor(5),
      ];
      // Each level has two files more, however many ways lead to them.
      expect(three - two).toBeGreaterThan(0);
      expect(four - three).toBe(three - two);
      expect(five - four).toBe(three - two);
      yield* run(starts.at(-1)!.fresh);
      yield* save(edit(last, "// changed"));
      yield* Effect.flip(run(starts.at(-1)!.fresh));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 pending public work cannot switch to a private start",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, f, prompt, starts, run, files, session } = yield* personalHost(draw);
      const remote = { ...record([]), prepare: () => Effect.succeed({ _tag: "pending" } as const) };
      const p = yield* prompt(session, { remote });
      const key = delivery("attempt");
      const prof = yield* save(create(profile, "from /bin use " + f.name));
      yield* save(create(bin(f.name), ""));
      expect(yield* p.line(f.name, key)).toEqual({ _tag: "pending" });
      yield* save(edit(prof, "from ~/bin use " + f.name));
      const [offer] = yield* run(files.offers);
      yield* run(files.choose(offer!, true));
      expect(yield* p.line(f.name, key)).toEqual({ _tag: "confirmationRequired" });
      expect(starts).toHaveLength(0);

      status(yield* p.line(f.name), "local");
      expect(starts).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 pending starts pin the actor identity",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, f, prompt, open } = yield* personalHost(draw);
      let actor = f.binding;
      let receives = 0;
      const session = yield* open({
        shell: { ...f.options, top: () => actor },
        receive: () =>
          Effect.sync(() => {
            receives++;
            return { _tag: "pending" } as const;
          }),
      });
      const p = yield* prompt(session);
      const key = delivery("attempt");
      yield* save(create(profile, "from ~/bin use " + f.name));
      yield* save(create(bin(f.name), "use @after"));
      expect(yield* p.line(f.name, key)).toEqual({ _tag: "pending" });
      actor = { ...f.binding, to: { ...f.binding.to, id: id() } };
      expect(yield* p.line(f.name, key)).toEqual({ _tag: "confirmationRequired" });
      expect(receives).toEqual(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 steps inside arguments contribute to the script version",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, f, exec, starts } = yield* personalHost(draw);
      yield* save(create(profile, "from ~/bin use " + f.name));
      const dep = yield* save(create(bin("nested"), leaf));
      yield* save(
        create(
          bin(f.name),
          "from /bin use schedule, child\nfrom . use nested\nschedule --step (nested --ticket " +
            draw.word +
            ") --job child --note ok",
        ),
      );
      expect(yield* exec(f.name)).toEqual({ _tag: "local" });
      yield* save(edit(dep, leaf + "\n// " + draw.word));
      expect(yield* exec(f.name)).toEqual({ _tag: "local" });
      expect(starts[0]!.children.get("nested")!.version).not.toEqual(
        starts[1]!.children.get("nested")!.version,
      );
      expect(starts[0]!.version).not.toEqual(starts[1]!.version);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 public preparation never carries a private import route",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, prompt, session } = yield* personalHost(draw);
      const sent: unknown[] = [];
      const p = yield* prompt(session, { remote: record(sent) });
      const origin = "/users/" + f.member + "/bin";
      status(yield* p.line("from " + origin + "/../../../bin use child"), "local");
      status(yield* p.line("child --ticket " + draw.word), "local");
      expect(sent.length).toBeGreaterThan(0);
      expect(JSON.stringify(sent)).not.toContain(origin);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 a handoff requires a readable calling room",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, save, run, shell, starts } = yield* personalHost(draw);
      yield* save(create(profile, "from ~/bin use " + f.name));
      yield* save(create(bin(f.name), ""));
      expect(yield* run(shell().exec("/public/missing" + draw.word, f.name))).not.toEqual({
        _tag: "local",
      });

      expect(starts).toHaveLength(0);
      status(yield* run(shell().exec("/public", f.name)), "local");
      expect(starts).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 a late fault cannot identify a repaired file",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, save, open, prompt } = yield* personalHost(draw);
      yield* save(create(profile, "from ~/bin use " + f.name));
      const current = yield* save(create(bin(f.name), "from /bin use child\nchild --ticket bad"));
      const ready = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const slow = yield* open({
        tree: {
          ...f.tree,
          open: (path) =>
            Effect.gen(function* () {
              if (path === "/bin") {
                yield* Deferred.succeed(ready, undefined);
                yield* Deferred.await(release);
              }
              return yield* f.tree.open(path);
            }),
        },
      });
      const p = yield* prompt(slow);
      const old = yield* Effect.forkChild(p.line(f.name));
      yield* Deferred.await(ready);
      yield* save(edit(current, ""));
      yield* Deferred.succeed(release, undefined);
      const result = yield* Fiber.join(old);
      expect(JSON.stringify(result)).not.toContain(current.revision);

      status(yield* p.line(f.name), "local");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 identical recreation preserves a pending selection",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, f, prompt, open, run, files } = yield* personalHost(draw);
      const session = yield* open({ receive: undefined });
      const p = yield* prompt(session);
      const key = delivery("attempt");
      yield* save(create(profile, "from ~/bin use " + f.name));
      const file = yield* save(create(bin(f.name), ""));
      expect(yield* p.line(f.name, key)).toEqual({ _tag: "pending" });
      yield* run(files.remove(delivery("delete"), file));
      yield* save(create(bin(f.name), ""));
      expect(yield* p.line(f.name, key)).toEqual({ _tag: "pending" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F8 the original room must still be readable after a wait",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, open, save, starts, run, prompt } = yield* personalHost(draw);
      let readable = true;
      const host = yield* open({
        tree: {
          ...f.tree,
          resume: (read) =>
            readable ? f.tree.resume(read) : Effect.fail(new TreeRefused({ reason: "ended" })),
        },
      });
      yield* save(create(profile, "from ~/bin use " + f.name));
      yield* save(create(bin(f.name), ""));
      status(yield* (yield* prompt(host)).line(f.name), "local");
      yield* run(starts[0]!.fresh);
      readable = false;
      expect(yield* Effect.result(run(starts[0]!.fresh))).toMatchObject({ _tag: "Failure" });
    }).pipe(Effect.scoped),
  depth,
);

const step = (name: string, inputs: Program.Declaration["inputs"], emits: string[] = []) => {
  const declaration = Program.make(name, {
    args: {},
    inputs,
    events: Object.fromEntries(
      emits.map((event) => [event, Schema.Struct({ commit: Schema.String })]),
    ),
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const calls = Object.fromEntries(Object.keys(inputs).map((name) => [name, () => Effect.void]));
  return { declaration, implementation: Program.implement(declaration, { inputs: calls }) };
};
const notes = { apply: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) };
const inner = (from: string, repeat = "") => `from ${from} use editor, archive
inputs change left.apply
       store right.apply
editor as left
archive as right
@left: pushed -> pushed
@left: failed -> ${repeat || "stuck"}`;
const outer = (from: string, input: string, repeat = "") => `from ${from} use inner
inputs fix child.${input}
inner as child
@child: pushed -> pushed
@child: stuck -> ${repeat || "stuck"}`;

it.effect.prop(
  "F1 a personal script checks the connections of the personal script it uses",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, files, save, run, prompt, starts, session } = yield* personalHost(draw);
      const sent: unknown[] = [];
      for (const { declaration } of [
        step("editor", notes, ["pushed", "failed"]),
        step("archive", notes),
      ]) {
        yield* f.installEntry("/bin", "bin", declaration.name);
        f.direct.set("/bin/" + declaration.name, { room: "bin", version: release, declaration });
      }
      const count = 1 + (draw.id % 4);
      const child = yield* save(create(bin("inner"), inner("/bin")));
      let file = yield* save(create(bin(f.name), outer("~/bin", "change")));
      yield* save(create(profile, "from ~/bin use " + f.name));
      const p = yield* prompt(session, { remote: record(sent) });
      const check = Effect.fnUntraced(function* (text: string, code?: string) {
        file = yield* save(edit(file, text));
        const advice = yield* run(files.diagnostics(file));
        expect(advice, JSON.stringify(advice)).toMatchObject(
          code ? { _tag: "broken", code } : { _tag: "clean" },
        );
        const before = starts.length;
        const reply = yield* p.line(f.name);
        status(reply, code ? "refused" : "local");
        if (code) expect(reply).toMatchObject({ fault: { code } });
        expect(starts).toHaveLength(before + (code ? 0 : 1));
        return advice;
      });
      yield* check(outer("~/bin", "change"));
      expect(yield* check(outer("~/bin", "store"), "fix")).toMatchObject({ line: 2 });
      const again = "@child.change { notes: commit }";
      yield* check(outer("~/bin", "change", again), "cycle");
      yield* check(outer("~/bin", "change", `${again} max ${count} then -> stuck`));
      const loop = "@left.apply { notes: commit }";
      const next = yield* save(edit(child, inner("/bin", `${loop} max ${count} then -> stuck`)));
      yield* check(outer("~/bin", "change"));
      yield* check(outer("~/bin", "store"), "fix");
      yield* save(edit(next, inner("/bin", loop)));
      yield* check(outer("~/bin", "change").replace("@child: stuck -> stuck", ""), "cycle");
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F1 a personal script checks the connections of an installed script or refuses it",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, save, run, open, prompt, starts } = yield* personalHost(draw);
      const from = "/packs/flow";
      const pack = yield* assemble("flow", [
        native("editor", step("editor", notes, ["pushed", "failed"])),
        native("archive", step("archive", notes), version(2)),
        script("inner", inner(".")),
      ]).pipe(Effect.provide(Digest.layerWebCrypto));
      for (const change of pack.changes) yield* f.change(change);
      const plan = yield* Script.prepare(pack, from, "inner").pipe(
        Effect.provideService(Tree, f.tree),
      );
      yield* save(create(profile, "from ~/bin use " + f.name));
      let file = yield* save(create(bin(f.name), outer(from, "change")));
      const copied = Result.getOrThrow(Program.derive("inner", plan.declaration));
      const packs = new Map([...f.options.packs!, ["flow", pack]]);
      const sent: unknown[] = [];
      for (const [selected, codes] of [
        [plan, [undefined, "fix"]],
        // Without its checked connections, the script must not pass as a native program.
        [plan.declaration, ["contract", "contract"]],
        [copied, ["contract", "contract"]],
      ] as const) {
        const shell: Fabsh = { ...f.options, packs, script: () => Effect.succeed(selected) };
        const session = yield* open({ shell });
        const connected = record(sent);
        for (const remote of selected === plan ? [undefined, connected] : [connected]) {
          const p = yield* prompt(session, { ...shell, ...(remote ? { remote } : {}) });
          for (const [index, input] of ["change", "store"].entries()) {
            const code = codes[index];
            file = yield* save(edit(file, outer(from, input)));
            expect(yield* run(session.files.diagnostics(file))).toMatchObject(
              code ? { _tag: "broken", code } : { _tag: "clean" },
            );
            const before = starts.length;
            status(yield* p.line(f.name), code ? "refused" : "local");
            expect(starts).toHaveLength(before + (code ? 0 : 1));
          }
        }
      }
      expect(sent).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

const word = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,8}$/u)));
it.effect.prop(
  "S12 an import goes to the project from an agent's own room, and never from this person's own files",
  { ...inputs, name: word, program: word },
  (draw) =>
    Effect.gen(function* () {
      const { f, session, run } = yield* personalHost(draw);
      const home = "/users/" + f.member;
      const agents = home + "/agents/";
      const source = "from /bin use " + draw.program;
      const node = read(source, "prompt").nodes[0]!;
      const ask = (path: string) =>
        run(
          session.select().prepare(
            id(),
            path,
            {
              id: delivery("sent"),
              entry: "prompt",
              source,
              choices: [{ room: "/bin", name: draw.program, origin: node.range }],
            },
            node,
          ),
          session.door,
        );
      for (const path of ["/public", agents + draw.name, agents + draw.name + "/below"])
        expect(yield* ask(path), path).toMatchObject({
          line: { source, choices: [{ room: "/bin", name: draw.program }] },
        });
      for (const path of [
        home,
        home + "/bin",
        home + "/computers/" + draw.name,
        home + "/agents",
        home + "/agentsx/" + draw.name,
        agents + "../bin",
        agents + draw.name + "/../../bin",
      ])
        expect(yield* ask(path), path).toEqual({ _tag: "pending" });
    }).pipe(Effect.scoped),
  depth,
);

// P1. Plant: refuse a script with a line on a process it borrows, as the check of a started script did before it could deliver one.
it.effect.prop(
  "P1 property: a personal script with a line on a process it borrows starts as an installed one does, with the line in it or in a script it calls, and so does one that only names the process",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, save, run, open, prompt, starts } = yield* personalHost(draw);
      const from = "/packs/flow";
      const line = `from ${from} use teller
use @provider
teller as t
@provider: pushed -> @provider.apply { notes: commit } max 1 then -> @t.apply { notes: commit }
@t: done -> done`;
      const pass = `from ${from} use archive\nuse @provider\narchive as left`;
      const provider = step("provider", notes, ["pushed"]);
      const pack = yield* assemble("flow", [
        native("archive", step("archive", notes)),
        native("teller", step("teller", notes, ["done"])),
        script("lined", line),
        script(
          "caller",
          "from . use lined\nuse @provider\nlined with { provider: @provider } as it\n@it: done -> done",
        ),
      ]).pipe(Effect.provide(Digest.layerWebCrypto));
      for (const change of pack.changes) yield* f.change(change);
      const actor = { ...f.binding, declaration: provider.declaration };
      const named = new Map([["provider", { ...actor, room: actor.to.room }]]);
      const plans = new Map<string, Effect.Success<ReturnType<typeof Script.prepare>>>();
      for (const name of ["lined", "caller"]) {
        const plan = yield* Script.prepare(pack, from, name, named).pipe(
          Effect.provideService(Tree, f.tree),
        );
        // The installed one, by the check its own start asks.
        expect(
          Result.isSuccess(
            scriptStart(plan.program)!.check({}, [{ role: "provider", ...actor.to }]),
          ),
        ).toBe(true);
        plans.set(name, plan);
      }
      const shell: Fabsh = {
        ...f.options,
        top: (name) => (name === "provider" ? actor : f.options.top?.(name)),
        packs: new Map([...f.options.packs!, ["flow", pack]]),
        script: ({ name }) => Effect.succeed(plans.get(name)!),
      };
      const session = yield* open({ shell });
      const p = yield* prompt(session, shell);
      yield* save(create(profile, "from ~/bin use " + f.name));
      yield* save(create(bin("inner"), line));
      let file = yield* save(create(bin(f.name), pass));
      const calls = (name: string, where = from) =>
        `from ${where} use ${name}\nuse @provider\n${name} as it\n@it: done -> done`;
      for (const text of [pass, line, calls("inner", "~/bin"), calls("lined"), calls("caller")]) {
        file = yield* save(edit(file, text + "\n// " + draw.word));
        expect(yield* run(session.files.diagnostics(file)), text).toMatchObject({ _tag: "clean" });
        const before = starts.length;
        status(yield* p.line(f.name), "local");
        expect(starts, text).toHaveLength(before + 1);
      }
    }).pipe(Effect.scoped),
  depth,
);
