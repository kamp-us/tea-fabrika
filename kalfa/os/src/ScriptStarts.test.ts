import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { JournalLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Deferred, Effect, Fiber, Layer } from "effect";

import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { Tree } from "./index.ts";
import { projectPosts } from "./Posts.ts";
import { interrupt } from "./Posts.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { startsPack } from "./ScriptStarts.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { enter, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const memory = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0], hold = false) {
  const sample = yield* startsPack(draw);
  const { plan, pack } = sample;
  const f = yield* lab(draw, [...plan.programs, shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  const pending = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const ledger = Ledger.of({
    ...f.ledger,
    append: (name, id, row, options) => {
      const save = f.ledger.append(name, id, row, options);
      return hold && name === "os/steps"
        ? Deferred.succeed(pending, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.andThen(save))
        : save;
    },
  });
  const raw = Context.make(Ledger, ledger);
  const computer = { project: f.project, place: f.computer };
  const rooms = roomHost({ ...plan, computer }, f.runner, f.root, raw);
  const p = commands(f.runner, computer, [f.guest], rooms.programs, f.root, raw, rooms, rooms.executable,
    (options) => projectPosts(f.runner, f.computer, { _tag: "project", project: f.project, root: f.root }, [f.guest], f.postContent, options, rooms).client);
  yield* rooms.recover(p.sendFrom, p.scripts).pipe(
    Effect.provideService(ScriptHost, p.scripts),
    Effect.provideService(Tree, yield* f.browser()),
    Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
    Effect.provideService(RemoteLedger, f.runner),
  );
  return { ...f, ...sample, rooms, p, pending: Deferred.await(pending), release: Deferred.succeed(release, undefined) };
});
it.effect.prop("F9 prompt reports the original round bound for each actual start", draws, (draw) =>
  Effect.gen(function* () {
    const f = yield* memory(draw);
    const tab = yield* screen(f, f.p.fabsh(f.options), "/public", draw.order);
    const name = "a" + draw.id;
    for (const line of [f.use, "plain as empty", "once", "task as " + name, "repeat as twice", "unlimited as next"]) yield* tab.send(type(line), enter);
    const rows = yield* decisions(f.ledger, 5);
    expect(rows).toMatchObject(Array(5).fill({ result: { _tag: "started" } }));
    yield* tab.wake();
    yield* tab.end;
    yield* Fiber.join(tab.fiber);
    expect(tab.log.filter(r=>r.includes("worst case")).map(r=>r.replace(/\s+/gu, " ").slice(6))).toEqual([
      "empty · worst case 0 automatic rounds",
      "once · worst case 1 automatic round",
      name + " · worst case " + f.count + " automatic rounds",
      "twice · worst case " + 2*f.count + " automatic rounds",
      "next · worst case unknown",
    ]);
    expect(f.calls).toEqual([]);
  }).pipe(Effect.scoped), depth);
it.effect.prop("F10 delay a decision, then keep the draft and skip occupied names", draws, (draw) =>
  Effect.gen(function* () {
    const f = yield* memory(draw, true);
    const tab = yield* screen(f, f.p.fabsh(f.options));
    yield* tab.send(type(f.use), enter, type("once as job"), enter, type("task as job"), enter, type("draft"));
    yield* f.pending;
    yield* tab.see("> draft");
    expect(tab.log.join("")).not.toContain("worst case");
    yield* f.release;
    expect(yield* decisions(f.ledger, 2)).toMatchObject([
      {result:{_tag:"started"}}, {result:{_tag:"refused", reason:"occupied"}},
    ]);
    yield* tab.wake();
    yield* tab.wake();
    yield* tab.end;
    yield* Fiber.join(tab.fiber);
    expect(tab.log.filter(r=>r.includes("worst case"))).toEqual([expect.stringMatching(/job\s+·  worst case 1 automatic round$/u)]);
    expect(yield* read(f.ledger, "os/steps")).toHaveLength(2);
  }).pipe(Effect.scoped), depth);
it.effect.prop("F11 routed script keeps the accepting issuer after a lost reply", draws, (draw) =>
  Effect.gen(function* () {
    const f = yield* memory(draw);
    const host = yield* projectHost(f.ledger, {project:f.project, place:f.computer}, f.root, f.plan.programs, f);
    const a = yield* laptop(f.member);
    const prepared = yield* a.home.prepare(f.project, f.member, f.other);
    const binding = yield* host.register(prepared);
    const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
    const calls = routing({
      ledger: a.ledger,
      computer: { project: f.project, place },
      root: prepared.issuer,
      binding,
      programs: [],
      senders: [binding.sender],
    });
    const lost = interrupt(link, "commit", true);
    const remote = calls.remote(lost.link);
    const { issuer, lookup, open, read: snapshot, submit, remove, sync } = remote.posts;
    const tab = yield* screen(f, f.p.fabsh({remote: { ...remote, posts: {issuer, lookup, open, read:snapshot, submit, remove, sync}}}));
    yield* tab.send(type(f.use), enter, type("task as routed"), enter);
    expect(yield* decisions(f.ledger, 1)).toMatchObject([{result:{_tag:"started"}}]);
    yield* tab.end;
    yield* Fiber.join(tab.fiber);
    expect(tab.log.filter(r=>r.includes("worst case"))).toEqual([expect.stringContaining("worst case " + f.count + " automatic rounds")]);
    expect(lost.sent.filter(op=>op._tag==="commit")).toHaveLength(1);
  }).pipe(Effect.scoped), depth);
