import { expect, it } from "@effect/vitest";
import { HumanId, ProjectId } from "@kalfa/identity";
import { TreeRefused } from "@kalfa/kernel";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Deferred, Effect, Fiber, Result } from "effect";

import { bin, create, edit, leaf, personalHost, profile } from "./Files.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { history, inputs, reject } from "./Posts.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { depth } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

it.effect.prop(
  "F2 only the verified owner can see and change local files",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, run, open, save, computer, prepared, senders, files, session } =
        yield* personalHost(draw);
      const at = bin(f.name);
      const request = create(at, draw.text);
      const saved = yield* save(request);
      const before = yield* save(create(profile, "from ~/bin use " + f.name));
      yield* save(edit(before, "from . use " + f.name));
      const [offer] = yield* run(files.offers);
      expect(offer).toBeDefined();
      const other = yield* personalHost(draw);
      expect(yield* other.run(other.files.read(at))).toBeUndefined();
      yield* other.save(create(at, "different"));
      expect(yield* run(files.read(at))).toEqual({ ...saved, text: draw.text });
      const agent = yield* f.summon;
      const forwarded = yield* open({ senders: [agent, ...senders] });
      expect((yield* Effect.flip(run(forwarded.files.read(at), forwarded.door))).reason).toBe(
        "denied",
      );
      yield* Effect.flip(run(forwarded.files.save(request), forwarded.door));
      yield* Effect.flip(run(forwarded.files.choose(offer!, true), forwarded.door));
      for (const config of [
        { issuer: id() },
        { computer: { ...computer, owner: HumanId.make("another") } },
        { prepared: { ...prepared, key: f.host.key } },
        { computer: { ...computer, project: ProjectId.make("another") } },
        { computer: { ...computer, place: Process.Place.make("another") } },
      ])
        yield* Effect.flip(open(config));
      const proof = {
        project: f.project,
        computer: computer.place,
        senders,
        gate: { check: () => Result.void },
      };
      const unavailable = SendDoor.of(() =>
        Result.fail(new TreeRefused({ reason: "unavailable" })),
      );
      expect((yield* Effect.flip(run(files.read(at), unavailable))).reason).toBe("unavailable");
      for (const bad of [
        { ...proof, computer: f.computer },
        { ...proof, project: ProjectId.make("other") },
        { ...proof, senders: [agent, ...senders] as const },
        { ...proof, senders: [...senders, agent] as const },
        { ...proof, senders: [f.guest] as const },
      ]) {
        const door = SendDoor.of(() => Result.succeed(bad));
        yield* Effect.flip(run(files.read(at), door));
        yield* Effect.flip(run(files.save(request), door));
        yield* Effect.flip(run(files.diagnostics(saved), door));
        yield* Effect.flip(run(files.offers, door));
        yield* Effect.flip(run(files.choose(offer!, true), door));
      }
      for (const deny of ["read", "write"]) {
        const restricted = SendDoor.of((tx) =>
          Result.map(session.door(tx), (verified) => ({
            ...verified,
            gate: {
              check: (room, action) =>
                action === deny
                  ? Result.fail(new TreeRefused({ reason: "denied" }))
                  : verified.gate.check(room, action),
            },
          })),
        );
        if (deny === "read") {
          expect(yield* Effect.result(run(files.save(request), restricted))).toMatchObject({
            _tag: "Failure",
            failure: { reason: "denied" },
          });
          yield* Effect.flip(run(files.diagnostics(saved), restricted));
          yield* Effect.flip(run(files.read(at), restricted));
          yield* Effect.flip(run(files.offers, restricted));
        } else
          expect(yield* run(files.read(at), restricted)).toEqual({ ...saved, text: draw.text });
        yield* Effect.flip(run(files.choose(offer!, false), restricted));
        yield* Effect.flip(run(files.save(edit(saved, "overwrite")), restricted));
        yield* Effect.flip(run(files.remove(delivery("erase"), saved), restricted));
      }
      expect(yield* run(files.offers)).toEqual([offer]);
      expect(yield* run(files.read(at))).toEqual({ ...saved, text: draw.text });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 only a deliberate save of the current entry advances it",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, run, files } = yield* personalHost(draw);
      const at = draw.order ? profile : bin("task" + draw.word);
      const request = create(at, draw.text);
      const a = yield* save(request);
      const b = yield* save(edit(a, request.text));
      expect(b.id).toBe(a.id);
      expect(b.revision).not.toBe(a.revision);
      expect(yield* save(request)).toEqual(a);
      for (const change of [
        { ...request, at: bin("other") },
        { ...request, text: "" },
        { ...edit(b, ""), request: request.request },
        create(at, ""),
        edit(a, ""),
        edit({ ...b, id: (yield* save(create(bin("peer"), ""))).id }, ""),
        ...["", ".", "..", "a b", "../profile.fab", "/a", "a\\b", "a\u0000b"].map((name) =>
          create({ ...at, name }, ""),
        ),
        create({ room: "public", name: at.name }, ""),
        create({ room: "home", name: "bin" }, ""),
      ])
        expect(yield* Effect.result(save(change))).toMatchObject({ _tag: "Failure" });
      yield* Effect.flip(run(files.remove(request.request, b)));
      yield* Effect.flip(run(files.remove(delivery("old"), a)));
      expect(yield* run(files.read(at))).toEqual({ ...b, text: draw.text });
      const race = yield* Effect.forEach(
        ["left", "right"],
        (text) => Effect.result(save(edit(b, text))),
        { concurrency: 2 },
      );
      expect(race.filter(Result.isSuccess)).toHaveLength(1);
      const winner = race.find(Result.isSuccess)!.success;
      const key = delivery("delete");
      yield* run(files.remove(key, winner));
      expect(yield* run(files.read(at))).toBeUndefined();
      const recreated = yield* save(create(at, draw.text));
      expect(recreated.id).not.toBe(a.id);
      expect(recreated.revision).not.toBe(a.revision);
      yield* run(files.remove(key, winner));
      expect(yield* save(request)).toEqual(a);
      expect(yield* run(files.read(at))).toEqual({ ...recreated, text: draw.text });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F4 broken text saves exactly and faults point into the original file",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, run, files, f, open, starts } = yield* personalHost(draw);
      const at = bin(f.name);
      let file = yield* save(create(at, ""));
      for (const text of [
        "",
        draw.text + "\0é🎯\ud800\r\n",
        "ci as ci",
        "from /bin use child\nchild --ticket bad",
        "from /bin use child\nargs --unbound",
      ]) {
        file = yield* save(edit(file, text));
        expect(yield* run(files.read(at))).toEqual({ ...file, text });
        if (text) expect(yield* run(files.diagnostics(file))).toMatchObject({ _tag: "broken" });
      }
      for (const br of ["\n", "\r\n", "\r"]) {
        const text = "// ci as ci //" + draw.text + br + "ci as ci // explain";
        file = yield* save(edit(file, text));
        expect(yield* run(files.diagnostics(file))).toMatchObject({
          _tag: "broken",
          line: 2,
          column: 10,
          code: "trailing-comment",
          explanation: expect.any(String),
          range: {
            source: { path: "/users/" + f.member + "/bin/" + at.name, revision: file.revision },
          },
        });
      }
      file = yield* save(edit(file, "from wrong use child"));
      expect(yield* run(files.diagnostics(file))).toMatchObject({
        _tag: "broken",
        hint: expect.any(String),
      });
      file = yield* save(edit(file, leaf));
      expect(yield* run(files.diagnostics(file))).toMatchObject({ _tag: "clean" });
      const offline = yield* open({ tree: undefined });
      expect(yield* run(offline.files.diagnostics(file))).toMatchObject({ _tag: "unavailable" });
      expect(starts).toEqual([]);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F5 a late check cannot replace current advice or outlive access",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, run, files, f, open, session } = yield* personalHost(draw);
      const at = bin(f.name);
      const dep = yield* save(create(bin("nested"), leaf));
      const source = "from . use nested\nnested --ticket " + draw.word;
      let now = yield* save(create(at, source));
      for (const mode of ["recheck", "identical", "child", "access", "remove"]) {
        const ready = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let blocked = true;
        const slow = yield* open({
          tree: {
            ...f.tree,
            open: (path) =>
              Effect.gen(function* () {
                if (blocked) {
                  blocked = false;
                  yield* Deferred.succeed(ready, undefined);
                  yield* Deferred.await(release);
                }
                return yield* f.tree.open(path);
              }),
          },
        });
        let allowed = true;
        const door = SendDoor.of((tx) =>
          allowed ? session.door(tx) : Result.fail(new TreeRefused({ reason: "unauthenticated" })),
        );
        const old = yield* Effect.forkChild(Effect.result(run(slow.files.diagnostics(now), door)));
        yield* Deferred.await(ready);
        if (mode === "recheck")
          expect(yield* run(slow.files.diagnostics(now))).toMatchObject({ _tag: "clean" });
        if (mode === "identical") now = yield* save(edit(now, source));
        if (mode === "child") yield* save(edit(dep, leaf));
        if (mode === "access") allowed = false;
        if (mode === "remove") {
          yield* run(files.remove(delivery("remove"), now));
          expect(yield* run(files.diagnostics(now))).toMatchObject({ _tag: "stale" });
          now = yield* save(create(at, source));
        }
        yield* Deferred.succeed(release, undefined);
        const result = yield* Fiber.join(old);
        if (mode === "access") expect(Result.isFailure(result)).toBe(true);
        else expect(Result.getOrThrow(result)).toMatchObject({ _tag: "stale" });
      }
      const broken = yield* save(edit(now, "bad // comment"));
      expect(yield* run(files.diagnostics(broken))).toMatchObject({ _tag: "broken" });
      const repaired = yield* save(edit(broken, source));
      expect(yield* run((yield* open()).files.diagnostics(repaired))).toMatchObject({
        _tag: "clean",
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 raw facts and retained results cannot restore retired text",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, run, files, runner, content } = yield* personalHost(draw);
      const at = bin("private" + draw.word);
      const request = create(at, draw.text, "secret-request" + draw.word);
      const first = yield* save(request);
      const text = "replacement" + draw.text;
      const next = yield* save(edit(first, text));
      expect(yield* run(files.diagnostics(first))).toEqual({ _tag: "stale" });
      expect(content.keys().map((k) => content.get(k))).not.toContain(draw.text);
      yield* run(files.remove(delivery("delete"), next));
      expect(yield* save(request)).toEqual(first);
      expect(yield* run(files.read(at))).toBeUndefined();
      const raw = JSON.stringify(yield* history(runner));
      const facts = yield* read(runner, "os/files");
      expect(facts.map((row) => row.type)).toEqual(["created", "saved", "removed"]);
      for (const word of [
        at.name,
        "unique-sentinel",
        "replacement",
        "secret-request",
        "trailing-comment",
      ])
        expect(raw).not.toContain(word);
      const live = JSON.stringify(content.keys().map((k) => content.get(k)));
      expect(live).not.toContain("unique-sentinel");
      expect(live).not.toContain("replacement");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 every failed phase rolls back and damaged history stays closed",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, run, files, runner, client, content, open } = yield* personalHost(draw);
      const request = create(profile, "from ~/bin use helper");
      const prior = yield* save(request);
      const after = edit(prior, "from . use helper");
      const before = yield* history(runner);
      const snapshot = () => content.keys().map((key) => [key, content.get(key)]);
      const initial = snapshot();
      for (const phase of ["insert", "retire", "replace", "append"]) {
        const bad = yield* open({
          ledger: phase === "append" ? reject(runner, "os/files") : runner,
          content: {
            ...content,
            stage: (step) =>
              content.stage((rows) =>
                step({
                  ...rows,
                  put: (key, value) => {
                    rows.put(key, value);
                    if (phase === (key === "state" ? "replace" : "insert"))
                      throw new Error("insert");
                  },
                  remove: (key) => {
                    rows.remove(key);
                    if (phase === "retire") throw new Error("retire");
                  },
                }),
              ),
          },
        });
        yield* Effect.flip(run(bad.files.save(after)));
        if (phase !== "insert")
          yield* Effect.flip(run(bad.files.remove(delivery("remove"), prior)));
        expect(snapshot()).toEqual(initial);
        expect(yield* history(runner)).toEqual(before);
        expect(yield* run(files.offers)).toEqual([]);
        expect(yield* run(files.read(profile))).toEqual({ ...prior, text: request.text });
      }
      yield* Effect.flip(
        client.append("os/files", EntryId.make("bad"), { type: "saved", body: {} }),
      );
      const old = content.get("state")!;
      const saved = yield* save(after);
      const state = content.get("state")!;
      const key = content.keys().find((k) => k !== "state")!;
      for (const [target, values] of [
        [key, [undefined, "not the file"]],
        ["state", [undefined, "{}", old]],
      ] as const) {
        const original = content.get(target)!;
        for (const value of values) {
          content.remove(target);
          if (value !== undefined) content.put(target, value);
          yield* Effect.flip(open());
          yield* Effect.flip(run(files.read(profile)));
          if (value !== undefined) content.remove(target);
          content.put(target, original);
        }
      }
      content.put("orphan", state);
      expect(yield* Effect.result(open())).toMatchObject({
        _tag: "Failure",
        failure: { reason: "unavailable" },
      });
      content.remove("orphan");
      expect(yield* run(files.read(profile))).toEqual({ ...saved, text: after.text });
      yield* runner.append("os/files", EntryId.make("bad"), { type: "saved", body: {} });
      yield* Effect.flip(open());
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a final refusal survives removal and login",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { save, f, run, files, open } = yield* personalHost(draw);
      const current = yield* save(create(bin(f.name), ""));
      const req = create(bin(f.name), draw.text);
      expect((yield* Effect.flip(save(req))).reason).toBe("conflict");
      yield* run(files.remove(delivery("remove"), current));
      const reopened = yield* open();
      expect(yield* Effect.result(run(reopened.files.save(req)))).toMatchObject({
        _tag: "Failure",
        failure: { reason: "conflict" },
      });
      expect(yield* run(files.read(req.at))).toBeUndefined();
      yield* save(create(req.at, req.text));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F5 a missing program installed during a check makes the error stale",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, save, run, open } = yield* personalHost(draw);
      const current = yield* save(
        create(bin(f.name), "from /bin use added" + draw.word + "\nadded" + draw.word),
      );
      const ready = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let blocked = true;
      const slow = yield* open({
        tree: {
          ...f.tree,
          open: (path) =>
            Effect.gen(function* () {
              const listing = yield* f.tree.open(path);
              if (path === "/bin" && blocked) {
                blocked = false;
                yield* Deferred.succeed(ready, undefined);
                yield* Deferred.await(release);
              }
              return listing;
            }),
        },
      });
      const old = yield* Effect.forkChild(run(slow.files.diagnostics(current)));
      yield* Deferred.await(ready);
      yield* f.installEntry("/bin", "bin", "added" + draw.word);
      yield* Deferred.succeed(release, undefined);
      const result = yield* Fiber.join(old);
      expect(yield* run(slow.files.diagnostics(current))).toEqual({ _tag: "clean" });
      expect(result).toEqual({ _tag: "stale" });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 final access denials remain refused after access returns",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { session, files, run, save } = yield* personalHost(draw);
      for (const denied of ["read", "write"]) {
        const req = create(bin(denied), draw.text);
        const limited = SendDoor.of((tx) =>
          Result.map(session.door(tx), (verified) => ({
            ...verified,
            gate: {
              check: (room, action) =>
                action === denied
                  ? Result.fail(new TreeRefused({ reason: "denied" }))
                  : verified.gate.check(room, action),
            },
          })),
        );
        expect((yield* Effect.flip(run(files.save(req), limited))).reason).toBe("denied");
        expect(yield* Effect.result(save(req))).toMatchObject({
          _tag: "Failure",
          failure: { reason: "denied" },
        });
        expect((yield* Effect.flip(save({ ...req, text: "different" }))).reason).toBe("conflict");
        const next = create(req.at, draw.text);
        const wait = SendDoor.of(() => Result.fail(new TreeRefused({ reason: "unavailable" })));
        expect((yield* Effect.flip(run(files.save(next), wait))).reason).toBe("unavailable");
        yield* save(next);
      }
    }).pipe(Effect.scoped),
  depth,
);
