// Ticket 4190, S1: one approved file sets up a project, and its members and programs get exactly what it says. Real files,
// a real Git repository, SQLite and the reviewed `changerequest`. Fixed: it is one path through one project. The test
// writes no room, grant or right. It only confirms the kill, which the product's own confirmation will do.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { Change, HumanId, Membership, Sender, Sheet, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process } from "@kalfa/program";
import { Context, Duration, Effect, FileSystem, Layer, Result, Stream } from "effect";
import { Digest } from "effect/crypto";

import {
  changeHost,
  commitsOf,
  gitSettings,
  prepare,
  repository,
  type SetUp,
} from "./Changes.test-support.ts";
import { computer, database, place, project } from "./CI.test-support.ts";

const version = ProgramVersion.make("c".repeat(64));
const pack = assemble("fabrika", [
  { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
  { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
]);
/** The project's file: b may work in land-7 and may pause there but not kill, and one program may push `work/`. */
const fileFor = (program: string) => `[access]
repository = "${repository}"
roles = [{ id = "builders", members = ["human:b"] }]

[access.controls]
pause = "allow"
resume = "allow"
stop = "allow"
kill = "allow"

[[access.rooms]]
id = "land-7"
path = "/public/land-7"
read = ["role:builders"]
write = ["role:builders"]
use = ["role:builders"]
kill = { deny = ["human:b"] }

[[access.rooms]]
id = "closed"
path = "/public/closed"
read = []
write = []
use = []

[[access.relationships]]
subject = "program:fabrika/${program}"
relation = "pusher"
object = "branches:${repository}/work/**"
`;

const key = Effect.fnUntraced(function* (name: string) {
  const label = Sheet.Label.make(name);
  return Result.getOrThrow(Sheet.signer((yield* Sheet.make(label)).words, label));
});
/** A project with two members and a command key for each, as pairing leaves it. */
const joined = Effect.fnUntraced(function* (file: string) {
  const [a, b] = [HumanId.make("a"), HumanId.make("b")];
  const [device, sheet, command] = [yield* key("d"), yield* key("s"), yield* key("c")];
  const [other, otherSheet, invite, guest] = [
    yield* key("d2"),
    yield* key("s2"),
    yield* key("i"),
    yield* key("c2"),
  ];
  const caller = Sender.cases.command.make({ key: command.key, actsFor: a });
  const alternate = Sender.cases.command.make({ key: guest.key, actsFor: b });
  yield* Effect.scoped(Node.open({ computer, file, programs: [], senders: [caller] }));
  const db = Sqlite.fromNodeSqlite(yield* database(file));
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, yield* Ledger.pipe(Effect.provide(Sqlite.layer(db)))),
  );
  const submit = (change: Change.Change, signer = device) =>
    Effect.flatMap(Signed.make(change, signer), (signed) => members.submit(signed));
  yield* submit(Change.Created.make({ project, human: a, device: device.key, sheet: sheet.key }));
  yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }));
  const brings = { _tag: "newHuman" } as const;
  yield* submit(Change.Invited.make({ project, human: b, invite: invite.key, brings }));
  yield* members.submit(
    yield* Signed.accept({ project, kind: "human", sheet: otherSheet.key }, other, invite),
  );
  yield* submit(
    Change.Granted.make({ project, key: other.key, kind: "human", invite: invite.key }),
  );
  yield* submit(Change.Granted.make({ project, key: guest.key, kind: "command" }), other);
  return { caller, alternate };
}, Effect.scoped);

it.live(
  "S1 a member works in the room the file names, one program pushes its branches, and a pause is no kill",
  () =>
    Effect.gen(function* () {
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const path = join(dir, "repository.git");
      execFileSync("git", ["init", "--quiet", "--bare", path]);
      const plain = (...args: string[]) =>
        execFileSync(
          "git",
          ["-C", path, "-c", "user.name=seed", "-c", "user.email=seed@local.invalid", ...args],
          {
            encoding: "utf8",
            input: "",
          },
        ).trim();
      const empty = plain("hash-object", "-t", "tree", "-w", "--stdin");
      const root = CommitId.make(plain("commit-tree", empty, "-m", "seed"));
      plain("update-ref", "refs/heads/main", root);
      const services = yield* Layer.build(Git.layer({ path, settings: gitSettings }));
      const git = Context.get(services, Repository);
      const free = {
        read: Effect.void,
        write: <A, E, R>(_: string, run: Effect.Effect<A, E, R>) => run,
      };
      const changes = Sqlite.fromNodeSqlite(yield* database(join(dir, "changes.db")));
      const host = yield* changeHost(git, changes, free);

      const file = join(dir, "project.db");
      const people = yield* joined(file);
      const installed = yield* pack;
      const apply = Effect.fnUntraced(function* (program: string, n: number) {
        const text = fileFor(program);
        yield* Effect.promise(() => writeFile(join(dir, "kalfa.toml"), text));
        return yield* Node.setUp({
          file,
          computer,
          sender: people.caller,
          approved: {
            text: yield* (yield* FileSystem.FileSystem).readFileString(join(dir, "kalfa.toml")),
            revision: CommitId.make(String(n).repeat(40)),
            digest: createHash("sha256").update(text).digest("hex"),
          },
          installed: installed.changes,
        });
      });
      const held = Effect.gen(function* () {
        const db = Sqlite.fromNodeSqlite(yield* database(file));
        const ledger = yield* Ledger.pipe(Effect.provide(Sqlite.layer(db)));
        return yield* Effect.forEach(
          ["os/tree", "permissions/relationships", "os/access"],
          (stream) => Stream.runCollect(ledger.read(stream, Revision.make(0))),
        );
      }).pipe(Effect.scoped);
      let confirmed = false;
      const verify: SetUp["verify"] = () =>
        confirmed
          ? Result.succeed({ scope: "named", policy: "p", proof: "typed", effects: "one job" })
          : Result.fail("denied");
      const open = Effect.fnUntraced(function* (
        access: SetUp["access"],
        who: "caller" | "alternate",
      ) {
        const f = yield* prepare(file, installed, false, Duration.millis(20), host.context, {
          people,
          access,
          verify,
        });
        return yield* f.open(who);
      });
      const ask = Effect.fnUntraced(function* (request: string) {
        const asker = { job: request, turn: "turn" };
        const commits = yield* host.edits.accept(asker, root, commitsOf(request, [["a"]]));
        const data = { ...asker, base: root, title: "Tea", description: "", commits };
        return { _tag: "propose", data };
      });
      const room = "/public/land-7";
      const named = (name: string, request: string) => ({
        event: { name, data: { request } },
        identity: { _tag: "stamped", senders: [people.alternate] },
      });

      const access = yield* apply("changerequest", 1);
      const saved = yield* held;
      const job = yield* Effect.gen(function* () {
        const app = yield* open(access, "alternate");
        const tree = yield* Tree.pipe(
          Effect.provide(Tree.layer({ project, computer: place, senders: [people.alternate] })),
          Effect.provideService(Ledger, app.ledger),
        );
        // b opens the work room by its path, and not the closed one.
        expect((yield* tree.open(room)).read.room).toBe("land-7");
        expect((yield* Effect.flip(tree.open("/public/closed"))).reason).toBe("denied");
        const mine = yield* app.start("mine", "work/x", { room });
        yield* app.submit(mine.to, "d1", yield* ask("d1"));
        expect(yield* app.events(mine.target, 1)).toMatchObject([named("pushed", "d1")]);
        expect(yield* host.historyOf("work/x", root)).toHaveLength(1);
        const beyond = yield* app.start("beyond", "other/x", { room });
        yield* app.submit(beyond.to, "d2", yield* ask("d2"));
        expect(yield* app.events(beyond.target, 1)).toMatchObject([
          { event: { name: "refused", data: { request: "d2", why: "denied" } } },
        ]);
        expect(yield* host.historyOf("other/x", root)).toEqual([]);
        const name = Process.Name.make("tea");
        const begun = yield* app.begin(name, "land-7");
        if (begun._tag !== "started" || !begun.id) return yield* Effect.die(begun);
        const to = { name, id: begun.id, room: "land-7", computer: place };
        expect((yield* app.control("pause", name, to))._tag).toBe("accepted");
        expect((yield* app.control("resume", name, to))._tag).toBe("accepted");
        confirmed = true;
        expect(yield* app.kill(to)).toEqual({ _tag: "refused", reason: "denied" });
        return to;
      }).pipe(Effect.scoped);

      // The same file again, on a project that was closed: nothing is written, and a may kill what b may not.
      const again = yield* apply("changerequest", 1);
      expect(yield* held).toEqual(saved);
      expect(again.changed).toEqual([]);
      yield* Effect.gen(function* () {
        const app = yield* open(again, "caller");
        expect((yield* app.kill(job))._tag).toBe("accepted");
      }).pipe(Effect.scoped);

      // A new approved file gives the right to another program. The first one has lost it.
      const other = yield* apply("ci", 2);
      expect((yield* held).slice(0, 2)).toEqual(saved.slice(0, 2));
      yield* Effect.gen(function* () {
        const app = yield* open(other, "alternate");
        const late = yield* app.start("late", "work/y", { room });
        yield* app.submit(late.to, "d3", yield* ask("d3"));
        expect(yield* app.events(late.target, 1)).toMatchObject([
          { event: { name: "refused", data: { request: "d3", why: "denied" } } },
        ]);
        expect(yield* host.historyOf("work/y", root)).toEqual([]);
      }).pipe(Effect.scoped);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  60_000,
);
