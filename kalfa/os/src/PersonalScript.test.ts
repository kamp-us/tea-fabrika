import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { room, status } from "./Fabsh.test-support.ts";
import { type Fabsh } from "./Fabsh.ts";
import { bin, create, edit, leaf, personalHost, profile } from "./Files.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs } from "./Posts.test-support.ts";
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
      sync: Effect.void,
      lookup: () => Effect.die("post"),
      open: () => Effect.fail(new SendFailed({ reason: "unavailable" })),
      read: () => Effect.die("post"),
      submit: () => Effect.die("post"),
      remove: () => Effect.die("post"),
    },
    prepare: (_issuer, _path, line) =>
      Effect.sync(() => {
        sent.push(line);
        return { _tag: "local" } as const;
      }),
    admit: () => Effect.die("unexpected dispatch"),
  };
}
