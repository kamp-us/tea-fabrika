import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, inject, it } from "@effect/vitest";
import { source } from "@kalfa/fabrika";
import type * as ChangeRequest from "@kalfa/fabrika/changerequest";
import { Listing, Tree } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

import type * as Land from "./Land.test-support.ts";
import type * as PlanWork from "./PlanWork.test-support.ts";
import type * as PrepareChange from "./PrepareChange.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { assemble, loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");

let pack: Effect.Success<ReturnType<typeof loadPack>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    loadPack(inject("pack")).pipe(Effect.provide(Digest.layerWebCrypto)),
  );
});

/** A project tree that holds one pack and nothing else, for reading only. */
const treeOf = Effect.fnUntraced(function* (
  pack: Pick<Effect.Success<ReturnType<typeof loadPack>>, "changes">,
) {
  const rooms = new Map([["packs", "/packs"]]);
  const listings = new Map<string, typeof Listing.Type>();
  for (const change of pack.changes) {
    const { entry, parent } = change;
    const path = rooms.get(parent);
    if (!path) return yield* Effect.die("missing parent");
    if (entry.kind === "room") rooms.set(entry.id, path + "/" + entry.name);
    else expect(Schema.is(ProgramVersion)(entry.id)).toBe(true);
    listings.set(
      path,
      Schema.decodeUnknownSync(Listing)({
        read: {
          project: "example",
          computer: "project",
          room: parent,
          route: ["root", "packs", parent],
          readers: [{ _tag: "human", id: "a" }],
          since: 1,
        },
        entries: [...(listings.get(path)?.entries ?? []), entry],
        rooms: [],
      }),
    );
  }
  const open = (path: string) => Effect.succeed(listings.get(path)!);
  return Tree.of({
    open,
    resume: (read) => open(rooms.get(Schema.decodeUnknownSync(Listing.fields.read)(read).room)!),
    check: () => Effect.die("inspection attempted use"),
  });
});

it.effect(
  "P8 R1 V8 scenario: mounted pickup uses read_ticket and reserve, and settle verifies before it records",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tree = yield* treeOf(pack);
      const root = "/packs/fabrika";
      const inspect = (path: string, name: string) =>
        pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
      for (const room of ["", "/work"]) {
        const selected = yield* inspect(root + room, "plan");
        const text = yield* fs.readFileString(
          fileURLToPath(new URL(room.slice(1) + (room ? "/" : "") + "plan.fab", source)),
        );
        expect(selected).toMatchObject({ _tag: "script", reading: { source: text, faults: [] } });
      }
      const { Script }: typeof import("@kalfa/os") = load("@kalfa/os");
      const pickup = yield* Script.prepare(pack, root + "/work", "pickup").pipe(
        Effect.provideService(Tree, tree),
      );
      expect(pickup.children.map((child) => child.registration)).toEqual([
        root + "/tickets/read_ticket",
        root + "/work/reserve",
      ]);
      expect(Object.keys(pickup.declaration.events).sort()).toEqual(["blocked", "held"]);
      expect(pickup.source).toContain("reserve --work land");
      // B3. Plants: give `plan_work` a fifth event; make its `by` text.
      const inner = yield* Script.prepare(pack, root + "/work", "plan").pipe(
        Effect.provideService(Tree, tree),
      );
      expect(inner.children.map((child) => child.registration)).toEqual([root + "/work/plan_work"]);
      expect(Object.keys(inner.declaration.events).sort()).toEqual([
        "needs_plan",
        "ready",
        "stopped",
      ]);
      const plan = yield* Script.prepare(pack, root, "plan").pipe(
        Effect.provideService(Tree, tree),
      );
      expect(plan.children.map((child) => child.registration)).toEqual([
        root + "/work/pickup",
        root + "/work/plan",
      ]);
      expect(Object.keys(plan.declaration.args)).toEqual(["ticket", "by"]);
      expect(Object.keys(plan.declaration.inputs)).toEqual(["answer"]);
      expect(Object.keys(plan.declaration.events).sort()).toEqual(["ready", "stopped"]);
      const settle = yield* Script.prepare(pack, root + "/work", "settle").pipe(
        Effect.provideService(Tree, tree),
      );
      expect(settle.children.map((child) => child.registration)).toEqual([
        root + "/tickets/verify_landing",
        root + "/tickets/record_evidence",
      ]);
      expect(Object.keys(settle.declaration.events).sort()).toEqual([
        "closed",
        "rejected",
        "remaining",
      ]);
      const check = yield* inspect(root + "/work", "check_plan");
      expect(check).toMatchObject({
        _tag: "native",
        description: {
          name: "check_plan",
          inputs: { check: {} },
          events: { ready: {}, blocked: {} },
        },
      });
      const ci = yield* inspect(root, "ci");
      expect(ci).toMatchObject({
        _tag: "native",
        description: { name: "ci", inputs: { check: {}, observe: {} } },
      });
      const change = yield* inspect(root, "changerequest");
      const writer = yield* pack.resolve(change).pipe(Effect.provideService(Tree, tree));
      expect(writer.name).toBe(root + "/changerequest");
      expect(writer.declaration).toBe(
        load(fileURLToPath(new URL("changerequest.fab.ts", source))).declaration,
      );
      const deliver = yield* inspect(root, "deliver");
      expect(deliver).toMatchObject({
        _tag: "native",
        description: { name: "deliver", inputs: { ready: {}, observe: {} } },
      });
      const lander = yield* pack.resolve(deliver).pipe(Effect.provideService(Tree, tree));
      // The one name that may be given the queue.
      expect(lander.name).toBe(root + "/deliver");
      expect(lander.declaration).toBe(
        load(fileURLToPath(new URL("deliver.fab.ts", source))).declaration,
      );
      const reviewer = yield* inspect(root, "review");
      expect(reviewer).toMatchObject({
        _tag: "native",
        description: {
          name: "review",
          args: { by: { type: "ActorName" }, reviewMaxAge: { type: "Duration" } },
          inputs: { check: {} },
          events: { approved: {}, changes: {}, stuck: {} },
        },
      });
      const judge = yield* pack.resolve(reviewer).pipe(Effect.provideService(Tree, tree));
      expect(judge.name).toBe(root + "/review");
      expect(judge.declaration).toBe(
        load(fileURLToPath(new URL("review.fab.ts", source))).declaration,
      );
      const actual = yield* pack.resolve(ci).pipe(Effect.provideService(Tree, tree));
      expect(actual.name).toBe(root + "/ci");
      expect(actual.version).toBe(ci.version);
      expect(actual.declaration).toBe(
        load(fileURLToPath(new URL("ci.fab.ts", source))).declaration,
      );
    }).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

// Plants: drop the line of `withdrawn` or of `stuck`; drop either limit. The checker refuses each.
it.effect(
  "F0 scenario: the decided finish_change script has its three steps, two arguments, three inputs and five events, and an end to its rounds",
  () =>
    Effect.gen(function* () {
      const { Script }: typeof import("@kalfa/os") = load("@kalfa/os");
      const { children, declaration, summary } = yield* Script.prepare(
        pack,
        "/packs/fabrika/work",
        "finish_change",
      ).pipe(Effect.provideService(Tree, yield* treeOf(pack)));
      expect(children.map((child) => child.registration)).toEqual([
        "/packs/fabrika/ci",
        "/packs/fabrika/review",
        "/packs/fabrika/deliver",
      ]);
      expect(Object.keys(declaration.args)).toEqual(["by", "reviewMaxAge"]);
      expect(Object.keys(declaration.inputs)).toEqual(["check", "observe", "follow"]);
      expect(Object.keys(declaration.events).sort()).toEqual([
        "changes",
        "failed",
        "landed",
        "merge_failed",
        "stopped",
      ]);
      expect(summary.worstCase).toEqual({ _tag: "known", rounds: 7 });
    }).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

const { realDesk }: typeof Land = load("./Land.test-support.ts");
// By hand, the rounds that nobody is asked about. `land`: 1 stuck, 1 failed merge, 2 reviews, and 3 failed checks before, between and after those
// 2, so 9. `finish_change` brings its own 7, and `prepare_change` 1. Together 21.
// Plants: `max 2` on `stuck`; an input less; a limit of the start that `land` is over.
it.effect(
  "L0 scenario: the decided land script has its three steps, five arguments, two inputs, two endings and 21 rounds, and it starts",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const { script, open, start } = yield* realDesk(dir + "/project.db", inject("pack"), "land");
      const { children, declaration, summary } = script;
      expect(children.map((child) => child.registration)).toEqual([
        "/packs/fabrika/work/prepare_change",
        "/packs/fabrika/work/build_change",
        "/packs/fabrika/work/finish_change",
      ]);
      expect(Object.keys(declaration.args)).toEqual([
        "ticket",
        "planner",
        "builder",
        "reviewer",
        "reviewMaxAge",
      ]);
      expect(Object.keys(declaration.inputs)).toEqual(["answer", "fix"]);
      const fields = Object.entries(declaration.events).map(([name, data]) => [
        name,
        Object.keys((data as Schema.Struct<Schema.Struct.Fields>).fields),
      ]);
      expect(Object.fromEntries(fields)).toEqual({ done: ["commit"], stopped: [] });
      expect(summary.worstCase).toEqual({ _tag: "known", rounds: 21 });
      const life = yield* open;
      const job = yield* start(life);
      // Its third step runs, so the checks of the start let the whole of it through.
      yield* life.stepOf(job, 2);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
it.effect("L0 scenario: the project's own check_after_land starts over the same real pack", () =>
  Effect.gen(function* () {
    const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const desk = yield* realDesk(dir + "/project.db", inject("pack"), "check_after_land");
    const life = yield* desk.open;
    const job = yield* desk.start(life);
    yield* life.stepOf(yield* life.stepOf(job, 0), 2);
    yield* life.stepOf(job, 1);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

// Plants: in fabsh, compare a field that may be left out with its mark on; make `commits` a list with a check.
it.effect("P5 scenario: a script hands an edit's list of commits to propose", () =>
  Effect.gen(function* () {
    const { Script }: typeof import("@kalfa/os") = load("@kalfa/os");
    const { Program }: typeof import("@kalfa/program") = load("@kalfa/program");
    const changerequest: typeof ChangeRequest = load(
      fileURLToPath(new URL("changerequest.fab.ts", source)),
    );
    const { commits, ...rest } = changerequest.declaration.inputs.propose.fields;
    const commit = commits.schema.value;
    const prepared = Effect.fnUntraced(function* (list: Schema.Codec<unknown, unknown>) {
      const editor = Program.make("editor", {
        args: {},
        inputs: {},
        outputs: {},
        events: { edited: Program.Schema.Struct({ ...rest, commits: list }) },
        startup: { actions: [] },
        needs: [],
      });
      const real = {
        changerequest,
        editor: {
          declaration: editor,
          implementation: Program.implement(editor, { inputs: {} }),
        },
      };
      const made = yield* assemble("fabrika", [
        ...Object.entries(real).map(([name, module], n) => {
          const version = ProgramVersion.make((n + 1).toString(16).repeat(64));
          return { path: name + ".fab.ts", version, load: Effect.succeed({ ...module, version }) };
        }),
        {
          path: "land.fab",
          bytes: new TextEncoder().encode(`from . use changerequest, editor

outputs opened { change }

editor as editor
changerequest --repository example/app --branch help --target main as writer

@editor: edited -> @writer.propose
@writer: pushed -> opened!
@writer: refused -> refused
@writer: moved -> moved
`),
        },
      ]);
      return yield* Script.prepare(made, "/packs/fabrika", "land").pipe(
        Effect.provideService(Tree, yield* treeOf(made)),
        Effect.map((plan) => plan.children.map((child) => child.registration)),
        Effect.result,
      );
    });
    const steps = ["/packs/fabrika/editor", "/packs/fabrika/changerequest"];
    // The declaration's own list, one a program made of the same commits, and one that is never empty, as an edit's is.
    for (const list of [
      commits.schema,
      Program.Schema.Array(commit),
      Program.Schema.NonEmptyArray(commit),
    ])
      expect(yield* prepared(list)).toMatchObject({ _tag: "Success", success: steps });
    for (const list of [commit, Program.Schema.Array(Program.Schema.String)])
      expect(yield* prepared(list)).toMatchObject({
        _tag: "Failure",
        failure: { code: "contract" },
      });
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

// Plant: make the asker's `request` a `DeliveryId`, whose name only the very same schema carries.
it.effect(
  "O3 scenario: a script hands a pushed event, with or without an asker, to a step that writes the event's fields itself",
  () =>
    Effect.gen(function* () {
      const { Script }: typeof import("@kalfa/os") = load("@kalfa/os");
      const { Program }: typeof import("@kalfa/program") = load("@kalfa/program");
      const { Schema: S, NonBlankString: Words } = Program;
      const changerequest: typeof ChangeRequest = load(
        fileURLToPath(new URL("changerequest.fab.ts", source)),
      );
      const { asker, account, ...rest } = changerequest.declaration.events.pushed.fields;
      const written = S.Struct({ job: Words, turn: Words, request: Words });
      const prepared = Effect.fnUntraced(function* (receipt: Schema.Struct.Fields) {
        const push = Program.make("push", {
          args: {},
          inputs: { receipt: S.Struct({ ...rest, ...receipt }).annotate({ actions: ["receive"] }) },
          outputs: {},
          events: {},
          startup: { actions: [] },
          needs: [],
        });
        const real = {
          changerequest,
          push: {
            declaration: push,
            implementation: Program.implement(push, { inputs: { receipt: () => Effect.void } }),
          },
        };
        const made = yield* assemble("fabrika", [
          ...Object.entries(real).map(([name, module], n) => {
            const version = ProgramVersion.make((n + 1).toString(16).repeat(64));
            return {
              path: name + ".fab.ts",
              version,
              load: Effect.succeed({ ...module, version }),
            };
          }),
          {
            path: "land.fab",
            bytes: new TextEncoder().encode(`from . use changerequest, push

changerequest --repository example/app --branch help --target main as writer
push as push

@writer: pushed -> @push.receipt
@writer: refused -> refused
@writer: moved -> moved
`),
          },
        ]);
        return yield* Script.prepare(made, "/packs/fabrika", "land").pipe(
          Effect.provideService(Tree, yield* treeOf(made)),
          Effect.map((plan) => plan.children.map((child) => child.registration)),
          Effect.result,
        );
      });
      const steps = ["/packs/fabrika/changerequest", "/packs/fabrika/push"];
      const fits = [
        { asker: S.NullOr(written), account: S.NullOr(Words) },
        { asker, account },
      ];
      for (const receipt of fits)
        expect(yield* prepared(receipt)).toMatchObject({ _tag: "Success", success: steps });
      // A step that takes only our own pushes does not get those of others.
      expect(yield* prepared({ asker: written, account: S.NullOr(Words) })).toMatchObject({
        _tag: "Failure",
        failure: { code: "contract" },
      });
    }).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

const { scene }: typeof PlanWork = load("./PlanWork.test-support.ts");
// Plants: give `plan_work` a fifth event; make its `by` text.
it.effect(
  "B3 scenario: a typed plan takes @scribe, and a typed answer reaches the planner's question and ends in the plan",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const f = yield* scene(dir + "/project.db", pack);
      expect(yield* f.type("from /packs/fabrika use plan")).toMatchObject({ _tag: "local" });
      expect(yield* f.type("plan --ticket 7 --by scribe as p7", "text")).toMatchObject({
        _tag: "refused",
      });
      expect(yield* f.type("plan --ticket 7 --by @scribe as p7", "start")).toMatchObject({
        _tag: "accepted",
      });
      const [asks] = yield* f.published("asks");
      expect(f.asked).toMatchObject([
        { args: { ticket: 7, by: { name: "scribe" } }, brief: { ticket: 7 } },
      ]);
      expect(asks).toMatchObject({ id: f.asked[0]!.id, question: "Where does Help go?" });
      // The person first reads what the answer does. The planner was paid once already, so this pays nobody.
      const line = "@p7 answer --choice support";
      const question = yield* f.asks(line);
      expect(question.details.slice(3)).toEqual([
        "worker may publish the plan with this choice.",
        "After planner needs_plan: up to 0 more tries without asking.",
      ]);
      for (const _ of [1, 2])
        expect(yield* f.type(line, "answer", question.id)).toMatchObject({ _tag: "accepted" });
      // `plan_work`, the script around it and the typed script each say it once.
      const ready = yield* f.published("ready", 3);
      expect(f.chosen).toMatchObject([{ question: f.asked[0]!.id, choice: "support" }]);
      expect(ready).toHaveLength(3);
      for (const data of ready) expect(data).toMatchObject({ plan: f.plan });
      expect(ready.filter((data) => "answered" in Object(data))).toMatchObject([
        { answered: { question: f.asked[0]!.id, choice: "support" } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

const { desk }: typeof PrepareChange = load("./PrepareChange.test-support.ts");
// Plants: drop `inputs answer`; send `closed` to the planner. The build of the pack refuses both.
it.effect(
  "P0 scenario: the decided prepare_change script has its four steps, its four endings and its one input, and takes a name only as @scribe",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const f = yield* desk(dir + "/project.db", pack, {
        ticket: "missing",
        slot: "held",
        owner: "kept",
        change: "absent",
        plan: "none",
        turn: "ready",
      });
      const { children, declaration } = f.script;
      expect(children.map((child) => child.registration)).toEqual([
        "/packs/fabrika/work/pickup",
        "/packs/fabrika/tickets/assign_ticket",
        "/packs/fabrika/work/read_change_request",
        "/packs/fabrika/work/plan",
      ]);
      expect(Object.keys(declaration.args)).toEqual(["ticket", "by"]);
      expect(Object.keys(declaration.inputs)).toEqual(["answer"]);
      expect(Object.keys(declaration.events).sort()).toEqual([
        "delivering",
        "open",
        "ready",
        "stopped",
      ]);
      const life = yield* f.open;
      yield* f.start(life);
      expect(
        yield* life.type("prepare_change --ticket 12 --by scribe as other", "text"),
      ).toMatchObject({ _tag: "refused" });
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
