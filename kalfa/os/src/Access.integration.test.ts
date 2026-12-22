// Ticket 4190 on an opened project: real SQLite, `setUp` and then `openWith`, as `kalfa project serve` joins them. F2, F6,
// F7 and F8. The expected access comes from the model in the test support.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Door } from "@kalfa/kernel";
import { EntryId, Ledger, LedgerMiddleware, type NewEntry, Revision } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { type Array as Arrays, Context, Effect, Result, Schema, Stream } from "effect";

import {
  actions,
  approve,
  type Caller,
  depth,
  lists,
  may,
  mayControl,
  planOf,
  rowsOf,
  textOf,
  worlds,
} from "./AccessFile.test-support.ts";
import type { Applied } from "./AccessSetup.ts";
import { approvals } from "./Control.test-support.ts";
import { Tree } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, openWith, type ProjectHost, setUp } from "./node.ts";
import { draws, fixture } from "./Tree.test-support.ts";

const draw = { id: draws.id, word: draws.word };
const job = Program.make("job").pipe(Program.inputs(Schema.Int, () => Effect.void));

/** A project on disk with its members, never set up. */
const lab = Effect.fnUntraced(function* (drawn: { id: number; word: number }) {
  const f = yield* fixture({ ...drawn, order: true });
  const helper = yield* f.summon;
  const people = { b: f.member, helper: helper.id };
  const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
  const file = yield* fileOf;
  const book = approvals();
  const open = Effect.fnUntraced(function* (
    senders: Arrays.NonEmptyReadonlyArray<Sender>,
    access?: Applied,
    look: (host: ProjectHost) => Effect.Effect<void> = () => Effect.void,
  ) {
    let host: ProjectHost | undefined;
    const runner = yield* openWith(
      {
        file,
        computer,
        senders,
        programs: [job],
        authority: book.authority,
        ...(access ? { access } : {}),
      },
      (opened) => {
        host = opened;
        return Effect.as(look(opened), Context.empty());
      },
    );
    if (!host) return yield* Effect.die("no host");
    const { ledger, agentLedger } = host;
    const tree = yield* Effect.all({ tree: Tree, door: Door }).pipe(
      Effect.provide(Tree.layer({ project: f.project, computer: f.computer, senders })),
      Effect.provideService(Ledger, ledger),
    );
    return { runner, host, ledger, agentLedger: agentLedger!, ...tree };
  });
  yield* Effect.scoped(open([f.host]));
  yield* seed(file, f.ledger);
  const set = (text: string, n = 1) =>
    setUp({ file, computer, sender: f.host, approved: approve(text, n), installed: [] });
  const chains: Record<Caller, Arrays.NonEmptyReadonlyArray<Sender>> = {
    a: [f.host],
    b: [f.guest],
    helper: [helper],
  };
  const held = Effect.flatMap(disk(file), (ledger) =>
    Effect.forEach(["os/tree", Permissions.STREAM, "os/access"], (stream) =>
      Stream.runCollect(ledger.read(stream, Revision.make(0))),
    ),
  ).pipe(Effect.scoped);
  return { ...f, helper, people, computer, file, book, open, set, chains, held };
});

it.effect.prop(
  "F2 property: on the opened project every person and agent has the access and the controls that the file gives",
  { world: worlds, ...draw },
  ({ world, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      // One room always has lists that name both, or a draw could show nobody who may.
      const plan = planOf({
        ...world,
        rooms: [
          { ...world.rooms[0]!, follows: false, read: ["b", "helper"], use: ["b", "helper"], on: "kill" },
          ...world.rooms.slice(1, 3),
        ],
      });
      const access = yield* f.set(textOf(rowsOf(plan, f.people)));
      const jobs = yield* Effect.gen(function* () {
        const { runner, door } = yield* f.open(f.chains.a, access);
        const found = [];
        for (const who of ["a", "b", "helper"] as const)
          for (const [at, { id: room }] of plan.rooms.entries())
            for (const part of ["held", "killed"]) {
              const name = Process.Name.make(`${who}-${at}-${part}`);
              const answer = yield* runner
                .start({ name, room, id: delivery(name) }, { name, program: job })
                .pipe(Effect.provideService(Door, door));
              const { id, pid } = started(answer);
              found.push({ who, at, part, to: { name, room, id, pid, computer: f.computer.place } });
            }
        return found;
      }).pipe(Effect.scoped);
      const answers = { yes: 0, no: 0 };
      for (const who of ["a", "b", "helper"] as const)
        yield* Effect.gen(function* () {
          const { runner, tree } = yield* f.open(f.chains[who], access);
          for (const [at, { id }] of plan.rooms.entries())
            for (const list of lists)
              expect(Result.isSuccess(yield* Effect.result(tree.check(id, list))), `${who} ${id} ${list}`).toBe(
                may(plan, who, at, list),
              );
          for (const { at, part, to } of jobs.filter((one) => one.who === who)) {
            // The process has another pid since this open.
            const { pid } = yield* Effect.flatMap(runner.whereis(to.name), Effect.fromOption);
            const target = { ...to, pid };
            for (const action of actions) {
              if ((action === "kill") !== (part === "killed")) continue;
              const local = delivery(to.name + "-" + action);
              const ending = { to: target, local, action: action as "stop" | "kill", confirmation: "c" + local };
              f.book.approve(ending, f.chains[who]);
              const outcome =
                action === "pause" || action === "resume"
                  ? yield* runner.control(`${action} @${to.name}`, "prompt", {
                      _tag: action,
                      name: to.name,
                      to: { name: to.name, room: to.room, id: to.id, computer: to.computer },
                      local,
                    })
                  : yield* runner.control(`${action} @${to.name} --yes`, "prompt", ending);
              const allowed = mayControl(plan, who, at, action);
              expect(outcome, `${who} ${action} ${to.room}`).toMatchObject(
                allowed ? { _tag: "accepted" } : { _tag: "refused", reason: "denied" },
              );
              answers[allowed ? "yes" : "no"]++;
            }
          }
        }).pipe(Effect.scoped);
      expect(answers.yes + answers.no).toBe(plan.rooms.length * 12);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "F6 property: on the opened project only the installer's own entry changes a room, a right or the approval",
  { world: worlds, ...draw },
  ({ world, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      const plan = planOf({ ...world, rooms: [{ ...world.rooms[0]!, follows: false }] });
      const text = textOf(rowsOf(plan, f.people));
      const access = yield* f.set(text);
      const before = yield* f.held;
      const { digest, revision } = approve(text, 7);
      const added = (id: string) => ({
        type: "changed",
        body: { _tag: "added", parent: "public", entry: { kind: "room", id, name: id }, access: "own" },
      });
      const entries: readonly (readonly [string, (id: string) => NewEntry])[] = [
        [Tree.stream, added],
        [
          Permissions.STREAM,
          () => ({ type: "Write", body: { object: "room:r-0", relation: "user", subject: "human:other" } }),
        ],
        ["os/access", () => ({ type: "approved", body: { revision, digest, repository: "acme/shop" } })],
      ];
      const tree = { project: f.project, sentAt: 1 };
      const stamped = Effect.fnUntraced(function* (
        senders: Arrays.NonEmptyReadonlyArray<Sender>,
        entry: NewEntry,
        more: Schema.JsonObject = {},
        scope: Schema.Json = tree,
      ) {
        const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
          Effect.provide(Identity.stamp),
          Effect.provideService(Identity.Senders, Effect.succeed(senders)),
        );
        return stamp({ ...entry, metadata: { ...more, tree: scope } });
      });
      yield* Effect.gen(function* () {
        const { ledger, agentLedger } = yield* f.open([f.host], access);
        for (const [stream, make] of entries) {
          const id = "x" + drawn.id;
          const entry = make(id);
          const own = yield* stamped([f.host], entry);
          const bad: Record<string, readonly [Ledger["Service"], NewEntry]> = {
            "the runner": [agentLedger, { ...entry, metadata: { tree } }],
            "the runner's stamp": [ledger, yield* stamped([f.host], entry, { writer: { _tag: "runner" } })],
            "a client's stamp": [ledger, yield* stamped([f.host], entry, { writer: { _tag: "client" } })],
            "another member": [ledger, yield* stamped([f.guest], entry)],
            "an agent": [ledger, yield* stamped([f.helper], entry)],
            "the installer with another behind it": [ledger, yield* stamped([f.host, f.guest], entry)],
            "no sender": [ledger, { ...entry, metadata: { tree } }],
            "no project": [ledger, yield* stamped([f.host], entry, {}, null)],
            "another project": [
              ledger,
              yield* stamped([f.host], entry, {}, { ...tree, project: ProjectId.make(f.project + "x") }),
            ],
            "another shape": [ledger, { ...own, type: "other" }],
          };
          for (const [who, [through, row]] of Object.entries(bad)) {
            const answer = yield* Effect.result(
              through.append(stream, EntryId.make(crypto.randomUUID()), row),
            );
            expect(Result.isFailure(answer) && answer.failure._tag, `${stream} ${who}`).toBe(
              "AdmissionRefused",
            );
          }
        }
      }).pipe(Effect.scoped);
      expect(yield* f.held).toEqual(before);
      // A host opened by an agent, or by two, has no installer: even the installer's own row is refused there.
      for (const senders of [f.chains.helper, [f.host, f.guest] as const])
        yield* Effect.gen(function* () {
          const { ledger } = yield* f.open(senders, access);
          for (const [stream, make] of [entries[0]!, entries[2]!]) {
            const row = yield* stamped([f.host], make("late"));
            const answer = yield* Effect.result(ledger.append(stream, EntryId.make("late"), row));
            expect(Result.isFailure(answer), stream).toBe(true);
          }
        }).pipe(Effect.scoped);
      expect(yield* f.held).toEqual(before);
      yield* Effect.gen(function* () {
        const { ledger } = yield* f.open([f.host], access);
        for (const [stream, make] of entries)
          yield* ledger.append(stream, EntryId.make("own"), yield* stamped([f.host], make("own")));
      }).pipe(Effect.scoped);
      const after = yield* f.held;
      expect(after.map((rows) => rows.length)).toEqual(before.map((rows) => rows.length + 1));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "F7 F8 property: a project opens with the setup it saved last and no other, and the setup is there before any installer runs",
  { first: worlds, next: worlds, ...draw },
  ({ first, next, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      const texts = [first, next].map((world) =>
        textOf(rowsOf(planOf({ ...world, rooms: [{ ...first.rooms[0]!, follows: false }] }), f.people)),
      );
      const refused = Effect.fnUntraced(function* (access?: Applied) {
        let ran = false;
        const look = () =>
          Effect.sync(() => {
            ran = true;
          });
        const failure = yield* Effect.flip(Effect.scoped(f.open([f.host], access, look)));
        expect(failure).toMatchObject({ _tag: "OpenFailed", reason: "access" });
        expect(ran).toBe(false);
      });
      const opens = Effect.fnUntraced(function* (access: Applied, count: number) {
        let rows: readonly unknown[] = [];
        yield* Effect.scoped(
          f.open([f.host], access, ({ ledger, access: rights }) =>
            Effect.gen(function* () {
              rows = yield* Stream.runCollect(ledger.read("os/access", Revision.make(0)));
              expect(rights).toEqual({
                repository: access.repository,
                relationships: access.relationships,
              });
            }).pipe(Effect.orDie),
          ),
        );
        expect(rows).toHaveLength(count);
      });
      // Without a file, a project opens as it did before there were files.
      yield* Effect.scoped(f.open([f.host]));
      const one = yield* f.set(texts[0]!, 1);
      yield* opens(one, 1);
      yield* refused();
      const two = yield* f.set(texts[1]!, 2);
      yield* refused(one);
      yield* opens(two, 2);
      // An older approval again is a new one.
      const back = yield* f.set(texts[0]!, 1);
      yield* refused(two);
      yield* opens(back, 3);
      const other = yield* lab({ ...drawn, id: drawn.id + 1 });
      const theirs = yield* other.set(texts[0]!, 1);
      yield* refused(theirs);
      // SAFETY: a copy is what a caller past the types would hand in. The host must tell it from the real one.
      yield* refused({ ...back } as Applied);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);
