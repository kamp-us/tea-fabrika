// Ticket 4190 on an opened project: real SQLite, `setUp` and then `openWith`, as `kalfa project serve` joins them. F2, F6,
// F7 and F8, and H3 of ticket 4206. F6 and H3 open the project with the host that `serve` itself uses. The expected access comes from the model in the test support.
import { statfs } from "node:fs/promises";
import { dirname, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Door } from "@kalfa/kernel";
import {
  EntryId,
  Ledger,
  type LedgerAdmission,
  LedgerMiddleware,
  type NewEntry,
  Revision,
} from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ConnectWait } from "@kalfa/transport";
import {
  Arbitrary,
  type Array as Arrays,
  Context,
  Effect,
  FileSystem,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";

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
import { settings } from "./HostSettings.ts";
import { SendDoor, Tree } from "./index.ts";
import { host } from "./MiniReceiver.ts";
import { delivery, disk, fileOf, loopback, scratch, seed, started } from "./node.test-support.ts";
import { Computer, openWith, prepare as personal, type ProjectHost, setUp } from "./node.ts";
import { limits, native, source, version } from "./Pack.test-support.ts";
import { openPersonal } from "./Personal.ts";
import { prepare, type ProjectPrograms, withoutActions } from "./Project.ts";
import type { ProjectPlace } from "./ProjectSetup.ts";
import { dial } from "./ProjectTLS.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { ScriptHost } from "./Send.ts";
import { StartupHost } from "./Start.ts";
import { draws, fixture } from "./Tree.test-support.ts";
import { once } from "./Up.ts";

const draw = { id: draws.id, word: draws.word };
const job = Program.make("job").pipe(Program.inputs(Schema.Int, () => Effect.void));

/**
 * A new file in memory, for a law that asks nothing of the disk: it saves the disk's time. Where a machine has no such folder, may not write
 * there or has little room there, the file goes to the usual folder. One project needs less than half a megabyte.
 */
const inMemory = Effect.gen(function* () {
  const directory = "/dev/shm";
  const { bavail, bsize } = yield* Effect.tryPromise(() => statfs(directory));
  if (bavail * bsize < 16 * 1024 * 1024) return yield* Effect.fail("no room");
  const fs = yield* FileSystem.FileSystem;
  return join(yield* fs.makeTempDirectoryScoped({ directory }), "history.db");
}).pipe(Effect.catch(() => fileOf));

/** A project on disk with its members, never set up. */
const lab = Effect.fnUntraced(function* (
  drawn: { id: number; word: number },
  place: typeof fileOf = fileOf,
) {
  const f = yield* fixture({ ...drawn, order: true });
  const helper = yield* f.summon;
  const people = { b: f.member, helper: helper.id };
  const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
  const file = yield* place;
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
  /** The project as `kalfa project serve` opens it, with a pack and a start file. */
  const serve = Effect.fnUntraced(function* (
    access: Applied,
    sender: Sender = f.host,
    beside: ProjectPrograms<ProjectPlace>["hosts"] = [],
  ) {
    let opened: ProjectHost | undefined;
    const files = [native("worker", source("worker", "v1", []), version(1))];
    const prepared = yield* prepare<ProjectPlace>(
      {
        packs: [{ name: "sample", files, documents: [] }],
        hosts: [
          {
            admissions: [],
            install: (_place, host) => {
              opened = host;
              return Effect.succeed(Context.empty());
            },
          },
          ...beside,
        ],
      },
      limits(),
    );
    const folder = dirname(file);
    const place = {
      project: f.project,
      computer: computer.place,
      repository: access.repository,
      settings: folder,
      git: join(folder, "repository.git"),
    };
    const { ledger, startup } = yield* host(computer, sender, folder, { prepared, place, access });
    const start = "from /packs/sample use worker\nsummon worker as one\n";
    const reports = yield* startup!.deploySource(start);
    expect(reports.map(({ status }) => status)).not.toContain("refused");
    if (!opened?.agentLedger) return yield* Effect.die("no host");
    return { ledger, agentLedger: opened.agentLedger };
  });
  const set = (text: string, n = 1, installed: Parameters<typeof setUp>[0]["installed"] = []) =>
    setUp({ file, computer, sender: f.host, approved: approve(text, n), installed });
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
  return { ...f, helper, people, computer, file, book, open, serve, set, chains, held };
});

it.effect.prop(
  "F2 property: on the opened project every person and agent has the access and the controls that the file gives",
  { world: worlds, ...draw },
  ({ world, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn, inMemory);
      // Two rooms always show an allow and a deny that count, by name and through a role. The rest is drawn.
      const [first] = world.rooms;
      const both = ["b", "helper"] as const;
      const open = { ...first!, follows: false, read: both, use: both };
      const plan = planOf({
        ...world,
        roles: [["b"], world.roles[1]],
        rooms: [
          { ...open, on: "kill", rule: { everyone: "deny", allow: ["b"], deny: ["r0"] } },
          { ...open, on: "pause", rule: { everyone: "allow", allow: [], deny: ["r0"] } },
          ...world.rooms.slice(1, 2),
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
              found.push({
                who,
                at,
                part,
                to: { name, room, id, pid, computer: f.computer.place },
              });
            }
        return found;
      }).pipe(Effect.scoped);
      const answers = { yes: 0, no: 0 };
      for (const who of ["a", "b", "helper"] as const)
        yield* Effect.gen(function* () {
          const { runner, tree } = yield* f.open(f.chains[who], access);
          for (const [at, { id }] of plan.rooms.entries())
            for (const list of lists)
              expect(
                Result.isSuccess(yield* Effect.result(tree.check(id, list))),
                `${who} ${id} ${list}`,
              ).toBe(may(plan, who, at, list));
          for (const { at, part, to } of jobs.filter((one) => one.who === who)) {
            // The process has another pid since this open.
            const { pid } = yield* Effect.flatMap(runner.whereis(to.name), Effect.fromOption);
            const target = { ...to, pid };
            for (const action of actions) {
              if ((action === "kill") !== (part === "killed")) continue;
              const local = delivery(to.name + "-" + action);
              const ending = {
                to: target,
                local,
                action: action as "stop" | "kill",
                confirmation: "c" + local,
              };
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
        body: {
          _tag: "added",
          parent: "public",
          entry: { kind: "room", id, name: id },
          access: "own",
        },
      });
      const entries: readonly (readonly [string, (id: string) => NewEntry])[] = [
        [Tree.stream, added],
        [
          Permissions.STREAM,
          () => ({
            type: "Write",
            body: { object: "room:r-0", relation: "user", subject: "human:other" },
          }),
        ],
        [
          "os/access",
          () => ({ type: "approved", body: { revision, digest, repository: "acme/shop" } }),
        ],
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
        const { ledger, agentLedger } = yield* f.serve(access);
        for (const [stream, make] of entries) {
          const id = "x" + drawn.id;
          const entry = make(id);
          const own = yield* stamped([f.host], entry);
          const bad: Record<string, readonly [Ledger["Service"], NewEntry]> = {
            "the runner": [agentLedger, { ...entry, metadata: { tree } }],
            "the runner's stamp": [
              ledger,
              yield* stamped([f.host], entry, { writer: { _tag: "runner" } }),
            ],
            "a client's stamp": [
              ledger,
              yield* stamped([f.host], entry, { writer: { _tag: "client" } }),
            ],
            "another member": [ledger, yield* stamped([f.guest], entry)],
            "an agent": [ledger, yield* stamped([f.helper], entry)],
            "the installer with another behind it": [
              ledger,
              yield* stamped([f.host, f.guest], entry),
            ],
            "no sender": [ledger, { ...entry, metadata: { tree } }],
            "no project": [ledger, yield* stamped([f.host], entry, {}, null)],
            "another project": [
              ledger,
              yield* stamped(
                [f.host],
                entry,
                {},
                { ...tree, project: ProjectId.make(f.project + "x") },
              ),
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
        // No row of the members' own stream comes from here, whoever stamps it.
        const members = Stream.runCollect(ledger.read(Identity.STREAM, Revision.make(0)));
        const joined = yield* members;
        const row = { type: "other", body: {} };
        for (const [through, entry] of [
          [agentLedger, { ...row, metadata: { tree } }],
          [ledger, yield* stamped([f.guest], row)],
          [ledger, yield* stamped([f.host], row)],
        ] as const) {
          const answer = yield* Effect.result(
            through.append(Identity.STREAM, EntryId.make(crypto.randomUUID()), entry),
          );
          expect(Result.isFailure(answer) && answer.failure._tag).toBe("AdmissionRefused");
        }
        expect(yield* members).toEqual(joined);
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
        const { ledger } = yield* f.serve(access);
        for (const [stream, make] of entries)
          yield* ledger.append(stream, EntryId.make("own"), yield* stamped([f.host], make("own")));
      }).pipe(Effect.scoped);
      const after = yield* f.held;
      expect(after.map((rows) => rows.length)).toEqual(before.map((rows) => rows.length + 1));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

// Expected: the rows of the file, read again once the project is closed.
it.effect.prop(
  "H3 property: the project that serve opens keeps every rule of its hosts, and its own ones stay",
  {
    world: worlds,
    ...draw,
    refused: Arbitrary.schema(
      Schema.Array(Schema.Array(Schema.Literals(["x", "y", "z"]))).check(Schema.isMaxLength(3)),
    ),
  },
  ({ world, refused, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      const access = yield* f.set(textOf(rowsOf(planOf(world), f.people)));
      const before = yield* f.held;
      const hosts = refused.map((streams, at) => ({
        admissions: [
          {
            tag: Context.Service<"rule", LedgerAdmission.LedgerAdmission>("rule-" + at),
            admission: {
              admit: ({ stream }: LedgerAdmission.Incoming) =>
                streams.some((name) => stream === "own/" + name)
                  ? Result.fail("not mine")
                  : Result.void,
            },
          },
        ],
        install: () => Effect.succeed(Context.empty()),
      }));
      const streams = ["own/x", "own/y", "own/z"];
      const row = { type: "said", body: drawn.id };
      yield* Effect.gen(function* () {
        const { ledger, agentLedger } = yield* f.serve(access, f.host, hosts);
        for (const stream of streams)
          for (const through of [ledger, agentLedger])
            yield* Effect.exit(through.append(stream, EntryId.make(crypto.randomUUID()), row));
        const own = yield* Effect.result(ledger.append(Tree.stream, EntryId.make("own"), row));
        expect(Result.isFailure(own) && own.failure._tag).toBe("AdmissionRefused");
      }).pipe(Effect.scoped);
      const counts = yield* Effect.flatMap(disk(f.file), (ledger) =>
        Effect.forEach(streams, (stream) =>
          Effect.map(
            Stream.runCollect(ledger.read(stream, Revision.make(0))),
            (rows) => rows.length,
          ),
        ),
      ).pipe(Effect.scoped);
      const no = new Set(refused.flat().map((name) => "own/" + name));
      expect(counts).toEqual(streams.map((stream) => (no.has(stream) ? 0 : 2)));
      expect(yield* f.held).toEqual(before);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

/** What a control that is allowed answers. A pause and a resume end nothing, so they take no `--yes`. */
const allowed = { pause: "accepted", resume: "accepted", stop: "ending", kill: "ending" } as const;
// F2 draws the same four controls on the host itself.
it.live.prop(
  "F9 property: a member at a laptop may control a job only where the file lets them",
  {
    given: Arbitrary.schema(Schema.Record(Schema.Literals(actions), Schema.Boolean)),
    ...draw,
  },
  ({ given, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      const rule = (yes: boolean) => (yes ? "allow" : "deny");
      const b = "human:" + f.people.b;
      const people = ["read", "write", "use"].map((list) => `${list} = ["${b}"]`);
      // In one room the project's rule counts, and in the other the room's own rule says the opposite.
      const text = [
        "[access]",
        'repository = "acme/shop"',
        "roles = []",
        "relationships = []",
        `controls = { ${actions.map((action) => `${action} = "${rule(given[action])}"`).join(", ")} }`,
        "[[access.rooms]]",
        'id = "plain"',
        'path = "/public/plain"',
        ...people,
        "[[access.rooms]]",
        'id = "own"',
        'path = "/public/own"',
        ...people,
        ...actions.map((action) => `${action} = { ${rule(!given[action])} = ["${b}"] }`),
      ].join("\n");
      const access = yield* f.set(text);
      const { runner, door } = yield* f.open(f.chains.a, access);
      yield* loopback;
      const home = yield* scratch;
      const laptop = yield* personal(f.project, f.member, f.other, home);
      const { gateway } = runner;
      if (!gateway) return yield* Effect.die("no gateway");
      yield* gateway.register(laptop);
      const at = { name: "laws", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const input = JSON.stringify(yield* gateway.setup(at));
      const config = yield* settings;
      const link = yield* once(yield* openPersonal(home), input, dial(config.connectWait)).pipe(
        Effect.provide(ConnectWait.layer(config.connectWait)),
      );
      for (const [room, turned] of [
        ["plain", false],
        ["own", true],
      ] as const)
        for (const action of actions) {
          const name = Process.Name.make(room + "-" + action);
          const target = { name, room, id: delivery(name) };
          const answer = yield* runner
            .start(target, { name, program: job })
            .pipe(Effect.provideService(Door, door));
          started(answer);
          const path = "/public/" + room;
          const opened = yield* link.exchange({ _tag: "openRoom", path });
          if (opened._tag !== "openedRoom") return yield* Effect.die(opened);
          const reply = yield* link.exchange({
            _tag: "prepareControl",
            pin: opened.read,
            path,
            prompt: Process.Id.make(crypto.randomUUID()),
            local: delivery("c-" + name),
            source: `${action} @${name}${allowed[action] === "ending" ? " --yes" : ""}`,
            entry: "prompt",
          });
          const last =
            reply._tag === "controlPrepared"
              ? yield* link.exchange({ _tag: "decideControl", reference: reply.reference })
              : reply;
          expect(last, `${path} ${action}`).toMatchObject({
            _tag: "controlReply",
            reply:
              given[action] === turned
                ? { _tag: "refused", reason: "denied" }
                : { _tag: allowed[action] },
          });
        }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "F7 F8 property: a project opens with the setup it saved last and no other, and the setup is there before any installer runs",
  { first: worlds, next: worlds, ...draw },
  ({ first, next, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      const files = [native("worker", source("worker", "v1", []), version(1))];
      const { changes } = yield* prepare(
        { packs: [{ name: "sample", files, documents: [] }], hosts: [] },
        limits(),
      );
      const set = (text: string, n: number) => f.set(text, n, changes);
      // Each file gives the pack's program a right of its own, which the host must hand to its installer.
      const rights = ["one", "two"].map((branch) => ({
        subject: "program:sample/worker",
        relation: "pusher",
        object: `branches:acme/shop/${branch}/**`,
      }));
      const texts = [first, next].map((world, at) => {
        const { subject, relation, object } = rights[at]!;
        return textOf(
          rowsOf(planOf({ ...world, rooms: [{ ...first.rooms[0]!, follows: false }] }), f.people),
        ).replace(
          "relationships = []",
          `relationships = [{ subject = "${subject}", relation = "${relation}", object = "${object}" }]`,
        );
      });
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
      const opens = Effect.fnUntraced(function* (access: Applied, count: number, at = 0) {
        let rows: readonly unknown[] = [];
        yield* Effect.scoped(
          f.open([f.host], access, ({ ledger, access: given }) =>
            Effect.gen(function* () {
              rows = yield* Stream.runCollect(ledger.read("os/access", Revision.make(0)));
              expect(given).toEqual({ repository: "acme/shop", relationships: [rights[at]] });
            }).pipe(Effect.orDie),
          ),
        );
        expect(rows).toHaveLength(count);
      });
      // Without a file, a project opens as it did before there were files.
      yield* Effect.scoped(f.open([f.host]));
      const one = yield* set(texts[0]!, 1);
      yield* opens(one, 1);
      yield* refused();
      const two = yield* set(texts[1]!, 2);
      yield* refused(one);
      yield* opens(two, 2, 1);
      // An older approval again is a new one.
      const back = yield* set(texts[0]!, 1);
      yield* refused(two);
      yield* opens(back, 3);
      // Other bytes under the same commit are another approval too.
      const same = yield* set(texts[0]! + "# more\n", 1);
      yield* refused(back);
      yield* opens(same, 4);
      // The same bytes under another commit are one as well.
      const again = yield* set(texts[0]! + "# more\n", 2);
      yield* refused(same);
      yield* opens(again, 5);
      const other = yield* lab({ ...drawn, id: drawn.id + 1 });
      const theirs = yield* other.set(texts[0]!, 1, changes);
      yield* refused(theirs);
      // SAFETY: a copy is what a caller past the types would hand in. The host must tell it from the real one.
      yield* refused({ ...again } as Applied);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "F8 property: after an update the project opens, nobody starts a name that holds the older version, and its job waits for it",
  { world: worlds, ...draw },
  ({ world, ...drawn }) =>
    Effect.gen(function* () {
      const f = yield* lab(drawn);
      const text = textOf(rowsOf(planOf(world), f.people));
      const calls: unknown[] = [];
      const door = SendDoor.bound(f.project, f.computer.place, [f.host]);
      /** A kalfa that holds this version of the pack: its setup, and the host it opens. */
      const build = Effect.fnUntraced(function* (n: number) {
        const files = [native("worker", source("worker", "v" + n, calls), version(n))];
        const ready = yield* prepare(
          { packs: [{ name: "sample", files, documents: [] }], hosts: [] },
          limits(),
        );
        const access = yield* f.set(text, 1, ready.changes);
        const open = Effect.gen(function* () {
          let ledger: Ledger["Service"] | undefined;
          const { installation } = ready;
          const runner = yield* openWith(
            {
              file: f.file,
              computer: f.computer,
              access,
              programs: [],
              senders: [f.host],
              startup: { installation, grants: withoutActions },
            },
            (host) => {
              ledger = host.ledger;
              return Effect.succeed(Context.empty());
            },
          );
          const prompt = yield* runner.fabsh({}).prompt("/public");
          return { runner, prompt, ledger: ledger! };
        });
        return { outdated: access.outdated, open };
      });
      const line = "from /packs/sample use worker";
      const rowsOfJob = (ledger: Ledger["Service"], name: string) =>
        Stream.runCollect(ledger.read("processes/" + name, Revision.make(0)));

      const old = yield* build(1);
      expect(old.outdated).toEqual([]);
      const { job: made, rows } = yield* Effect.gen(function* () {
        const { runner, prompt, ledger } = yield* old.open;
        expect((yield* prompt.line(line))._tag).toBe("local");
        expect((yield* prompt.line("worker as one"))._tag).toBe("accepted");
        const [sent] = yield* runner.find();
        const step = yield* Effect.repeat(runner.step(sent!.send), { until: (value) => !!value });
        if (step?.result._tag !== "started") return yield* Effect.die("not started");
        const { to } = step.result;
        yield* Effect.repeat(runner.whereis(to.name), { until: Option.isSome });
        return { job: to, rows: yield* rowsOfJob(ledger, to.name) };
      }).pipe(Effect.provideService(SendDoor, door), Effect.scoped);
      expect(calls).toContainEqual(["init", "v1"]);
      calls.length = 0;

      const next = yield* build(2);
      expect(next.outdated).toEqual(["/packs/sample/worker"]);
      yield* Effect.gen(function* () {
        const { runner, prompt, ledger } = yield* next.open;
        const before = yield* runner.find();
        const refused = {
          _tag: "refused",
          fault: { code: "unknown-program", explanation: "This program is unavailable." },
        };
        expect(yield* prompt.line(line)).toMatchObject(refused);
        expect(yield* prompt.line("worker as two")).toMatchObject(refused);
        expect(yield* runner.find()).toEqual(before);
        // The job keeps every saved row and gets none. It is not live, since this build has another version.
        expect(yield* runner.whereis(made.name)).toEqual(Option.none());
        expect(yield* rowsOfJob(ledger, made.name)).toEqual(rows);
        expect(calls).toEqual([]);
        // The start file does not read the tree, so it starts the version this build has.
        const [report] = yield* runner.startup!.deploySource(line + "\nsummon worker as three\n");
        expect(report).toMatchObject({
          name: "three",
          status: "started",
          actual: { version: version(2) },
        });
      }).pipe(Effect.provideService(SendDoor, door), Effect.scoped);
      calls.length = 0;

      // Back to the older build: the same job is there again.
      const back = yield* build(1);
      expect(back.outdated).toEqual([]);
      yield* Effect.gen(function* () {
        const { runner } = yield* back.open;
        const found = yield* runner.whereis(made.name);
        expect(Option.map(found, ({ id }) => id)).toEqual(Option.some(made.id));
      }).pipe(Effect.provideService(SendDoor, door), Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

/** The smallest approved file: no room, role or right of its own. */
const smallest = [
  "[access]",
  'repository = "acme/shop"',
  "roles = []",
  "rooms = []",
  "relationships = []",
  'controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }',
].join("\n");
/** Whether a service holds a Ledger that a program could write to. */
const holdsLedger = (service: unknown) =>
  [service, Predicate.hasProperty(service, "ledger") ? service.ledger : undefined].some(
    (value) => Predicate.hasProperty(value, "append") && Predicate.isFunction(value.append),
  );
// Fixed: each way that a program starts, once.
it.live(
  "F10 scenario: a program finds no Ledger and no part of the host's own services, whichever way it starts",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 1, word: 1 });
      const found: {
        readonly host: boolean;
        readonly scripts: boolean;
        readonly ledgers: readonly string[];
      }[] = [];
      const one = source("worker", "v1", []);
      const look = Effect.contextWith(({ mapUnsafe }: Context.Context<never>) =>
        Effect.sync(() => {
          const ledgers = [...mapUnsafe].flatMap(([key, value]) =>
            holdsLedger(value) ? [key] : [],
          );
          found.push({
            host: mapUnsafe.has(StartupHost.key),
            scripts: mapUnsafe.has(ScriptHost.key),
            ledgers,
          });
        }),
      );
      const setup = {
        ...one.setup,
        init: () => look,
        // A program that falls takes the same message again after its restart, without another init.
        inputs: {
          accept: (value: number) =>
            Effect.andThen(look, value === 1 ? Effect.die("fall") : Effect.void),
        },
      };
      const pair = { ...one, setup, implementation: Program.implement(one.declaration, setup) };
      const { changes, installation } = yield* prepare(
        {
          packs: [{ name: "sample", files: [native("worker", pair, version(1))], documents: [] }],
          hosts: [],
        },
        limits(),
      );
      const access = yield* f.set(smallest, 1, changes);
      const open = openWith(
        {
          file: f.file,
          computer: f.computer,
          access,
          programs: [],
          senders: [f.host],
          startup: { installation, grants: withoutActions },
        },
        () => Effect.succeed(Context.empty()),
      );
      /** Waits until a program looked this many times since the project was made. */
      const looked = (count: number, way: string) =>
        Effect.repeat(Effect.sleep("5 millis"), { until: () => found.length >= count }).pipe(
          Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.die(way) }),
        );
      const line = "from /packs/sample use worker";
      const door = SendDoor.bound(f.project, f.computer.place, [f.host]);
      const to = yield* Effect.gen(function* () {
        const runner = yield* open;
        yield* runner.startup!.deploySource(line + "\nsummon worker as one\n");
        yield* looked(1, "start file");
        const prompt = yield* runner.fabsh({}).prompt("/public");
        yield* prompt.line(line);
        const typed = Effect.fnUntraced(function* (name: string) {
          const answer = yield* prompt.line("worker as " + name);
          if (answer._tag !== "accepted") return yield* Effect.die(answer);
          const sent = (yield* runner.find()).find(
            ({ decision }) => decision._tag === "accepted" && decision.entry === answer.entry,
          );
          const step = yield* Effect.repeat(runner.step(sent!.send), { until: (one) => !!one });
          return step?.result._tag === "started" ? step.result.to : yield* Effect.die("no start");
        });
        const falls = yield* typed("two");
        const stays = yield* typed("three");
        yield* looked(3, "prompt");
        yield* runner.submit(falls, delivery("fall"), { _tag: "accept", data: 1 });
        yield* looked(5, "restart");
        return stays;
      }).pipe(Effect.provideService(SendDoor, door), Effect.scoped);
      yield* Effect.gen(function* () {
        const runner = yield* open;
        yield* runner.submit(to, delivery("again"), { _tag: "accept", data: 2 });
        yield* looked(6, "reopen");
      }).pipe(Effect.provideService(SendDoor, door), Effect.scoped);
      for (const one of found) expect(one).toEqual({ host: false, scripts: false, ledgers: [] });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

// Fixed: one start at the project's own prompt and one over its gateway. Plants: leave the packs out of `shell`; give out the packs as they
// were read, whose programs are not the ones the registry runs.
it.live(
  "N5 scenario: an open project gives its packs to its own prompt and to its gateway, with nothing handed over, and runs the program its registry holds",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 1, word: 1 });
      const one = source("worker", "v1", []);
      let inits = 0;
      const init = () =>
        Effect.sync(() => {
          inits++;
        });
      const pair = {
        ...one,
        implementation: Program.implement(one.declaration, { ...one.setup, init }),
      };
      const files = [native("worker", pair, version(1))];
      const { changes, installation } = yield* prepare(
        { packs: [{ name: "sample", files, documents: [] }], hosts: [] },
        limits(),
      );
      const access = yield* f.set(smallest, 1, changes);
      const runner = yield* openWith(
        {
          file: f.file,
          computer: f.computer,
          access,
          programs: [],
          senders: [f.host],
          startup: { installation, grants: withoutActions },
        },
        () => Effect.succeed(Context.empty()),
      );
      const began = (count: number) =>
        Effect.repeat(Effect.sleep("5 millis"), { until: () => inits >= count }).pipe(
          Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.die(count) }),
        );
      const door = SendDoor.bound(f.project, f.computer.place, [f.host]);
      const line = "from /packs/sample use worker";
      const prompt = yield* runner
        .fabsh({})
        .prompt("/public")
        .pipe(Effect.provideService(SendDoor, door));
      for (const [typed, answer] of [
        [line, "local"],
        ["worker as one", "accepted"],
      ] as const)
        expect(
          yield* prompt.line(typed).pipe(Effect.provideService(SendDoor, door)),
          typed,
        ).toMatchObject({ _tag: answer });
      yield* began(1);

      yield* loopback;
      const home = yield* scratch;
      const laptop = yield* personal(f.project, f.member, f.other, home);
      const { gateway } = runner;
      if (!gateway) return yield* Effect.die("no gateway");
      yield* gateway.register(laptop);
      const at = { name: "laws", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const input = JSON.stringify(yield* gateway.setup(at));
      const config = yield* settings;
      const link = yield* once(yield* openPersonal(home), input, dial(config.connectWait)).pipe(
        Effect.provide(ConnectWait.layer(config.connectWait)),
      );
      const opened = yield* link.exchange({ _tag: "openRoom", path: "/public" });
      if (opened._tag !== "openedRoom") return yield* Effect.die(opened);
      const choices = [{ room: "/packs/sample", name: "worker", origin: { start: 0, end: 6 } }];
      const ask = (typed: string) =>
        link.exchange({
          _tag: "prepare",
          pin: opened.read,
          prompt: Process.Id.make(crypto.randomUUID()),
          path: "/public",
          line: {
            id: delivery(typed.replaceAll(/\W/g, "-")),
            entry: "prompt",
            source: typed,
            choices,
          },
        });
      expect(yield* ask(line)).toMatchObject({ _tag: "local" });
      const ready = yield* ask("worker as two");
      expect(ready).toMatchObject({ _tag: "prepared" });
      if (ready._tag !== "prepared") return;
      const { call } = ready;
      expect(
        yield* link.exchange({ _tag: "commit", send: call.send, fingerprint: fingerprint(call) }),
      ).toMatchObject({ _tag: "accepted" });
      yield* began(2);
      expect(inits).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);

interface Offered {
  readonly Offered: unique symbol;
}
const offer = {
  role: "named",
  operation: "ask",
  path: [],
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
};
const Named = Context.Service<Offered, Program.Provider<typeof offer>>("test/access/named");
const Other = Context.Service<Offered, string>("test/access/other");
// Fixed: a program with a declaration and one without, each once on every open. Plant: give the first what the second gets.
it.live(
  "F10 scenario: of the programs that a host opens with, one with a declaration finds the service it names, and one without finds all its installer gave",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ id: 1, word: 1, order: true });
      const file = yield* fileOf;
      const looks: Record<string, (readonly string[])[]> = { declared: [], plain: [] };
      const own = [Named, Other, ScriptHost, Program.Follow].map(({ key }) => key);
      const look = (who: string) =>
        Effect.contextWith(({ mapUnsafe }: Context.Context<never>) =>
          Effect.sync(() => {
            looks[who]!.push(own.filter((key) => mapUnsafe.has(key)));
          }),
        );
      const declaration = Program.make("declared", {
        args: {},
        inputs: { accept: Schema.Int.annotate({ actions: [] }) },
        outputs: {},
        events: {},
        startup: { actions: [] },
        needs: [{ service: Named, contract: offer }],
      });
      const declared = Result.getOrThrow(
        Program.bind({
          declaration,
          implementation: Program.implement(declaration, {
            init: () => look("declared"),
            inputs: { accept: () => look("declared") },
          }),
        }),
      );
      const plain = Program.make("plain").pipe(
        Program.init(() => look("plain")),
        Program.inputs(Schema.Int, () => look("plain")),
      );
      const services = Context.make(Named, {
        contract: offer,
        call: (input) => Effect.succeed(input),
      }).pipe(Context.add(Other, "other"));
      const open = openWith(
        {
          file,
          computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
          programs: [declared, plain],
          senders: [f.host],
        },
        () => Effect.succeed(services),
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind([f.host]);
      const messages = { declared: { _tag: "accept", data: 1 }, plain: 1 };
      const room = "public";
      const ids = yield* Effect.gen(function* () {
        const runner = yield* open;
        const at = (key: keyof typeof messages) => {
          const name = Process.Name.make(key);
          return { key, name, target: { name, room, id: delivery(key) } };
        };
        const [one, two] = [at("declared"), at("plain")];
        const answers = [
          yield* runner.start(one.target, { name: one.name, program: declared }),
          yield* runner.start(two.target, { name: two.name, program: plain }),
        ];
        return [one, two].map((each, i) => ({ ...each, id: started(answers[i]).id }));
      }).pipe(Effect.provideService(Door, door), Effect.scoped);
      yield* Effect.gen(function* () {
        const runner = yield* open;
        for (const { key, name, id } of ids) {
          const to = { name, id, room, computer: f.computer };
          const answer = yield* runner
            .submit(to, delivery("again-" + key), messages[key])
            .pipe(Effect.provideService(SendDoor, sendDoor));
          expect(answer._tag).toBe("accepted");
          yield* Effect.repeat(Effect.sleep("5 millis"), {
            until: () => looks[key]!.length >= 2,
          }).pipe(Effect.timeout("8 seconds"));
        }
      }).pipe(Effect.scoped);
      const all = [Named.key, Other.key, Program.Follow.key];
      expect(looks).toEqual({ declared: [[Named.key], [Named.key]], plain: [all, all] });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
