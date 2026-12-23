// A project with a person's own laptop joined to it, for the whole-run laws of `approve`: a fresh runner over the reviewed pack, with
// everything its programs can reach coming from `localPrograms`. The laws open it in their own process. Node also runs this file directly, as
// a project that dies around the write of a review.
import dns from "node:dns";

import { NodeServices } from "@effect/platform-node";
import * as approve from "@kalfa/fabrika/approve";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import { HumanId } from "@kalfa/identity";
import * as Membership from "@kalfa/identity/ledger";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { AcceptedEdits, Script, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { Cause, Context, Effect, Layer, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import {
  computer,
  database,
  mounted,
  place as at,
  project,
  publicationsOf,
  put,
  read,
  type Target,
} from "./CI.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import { handsOn } from "./Runner.test-support.ts";

const version = ProgramVersion.make("c".repeat(64));
const reviewed = assemble("fabrika", [
  { path: "approve.fab.ts", version, load: Effect.succeed({ ...approve, version }) },
  { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
  { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
  { path: "deliver.fab.ts", version, load: Effect.succeed({ ...deliver, version }) },
  {
    path: "work/read_change_request.fab.ts",
    version,
    load: Effect.succeed({ ...reader, version }),
  },
  {
    // A script anybody may start, which says yes for whoever does.
    path: "wrap.fab",
    bytes: new TextEncoder().encode(
      [
        "from . use approve",
        "",
        "args    --commit approve.commit",
        "outputs over {}",
        "",
        "approve --commit $commit --yes as inner",
        "",
        ...Object.keys(approve.declaration.events).map((name) => `@inner: ${name} -> over!`),
        "",
      ].join("\n"),
    ),
  },
]);
/** The one member of these projects, whose laptop types the lines. */
export const member = HumanId.make("member");

/** When a project of its own process dies: just before it asks its host for a review, or once the review is saved and nobody was told. */
const Dies = Schema.Literals(["before", "after"]);

/** A joined computer finds the project's by its name, which only this computer knows here. */
const named = Effect.acquireRelease(
  Effect.sync(() => {
    const original = dns.lookup;
    dns.lookup = ((host: string, ...rest: unknown[]) => {
      if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
      Reflect.apply(original, dns, ["127.0.0.1", ...rest]);
    }) as typeof dns.lookup;
    return original;
  }),
  (original) =>
    Effect.sync(() => {
      dns.lookup = original;
    }),
);

export const openProject = Effect.fnUntraced(function* (
  root: string,
  place: Place,
  {
    first = true,
    around = (asked) => asked,
  }: {
    /** Whether this makes the project, or opens the one that is there. */
    readonly first?: boolean;
    /** What a law puts around each question that a job asks its host. */
    readonly around?: <A>(asked: Effect.Effect<A>) => Effect.Effect<A>;
  } = {},
) {
  const file = root + "/project.db";
  const pack = yield* reviewed;
  const { caller, alternate, device } = yield* mounted(file, pack, first);
  let ledger: Node.ProjectHost["ledger"] | undefined;
  /** Only the runner may read the file while it has it, so from then on the project's tree is read through its Ledger. */
  const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const from = ledger
          ? Layer.succeed(Ledger, ledger)
          : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        const layer = Tree.layer({ project, computer: at, senders: [caller] });
        const built = yield* Effect.orDie(Layer.build(layer.pipe(Layer.provide(from))));
        return yield* use(Context.get(built, Tree));
      }),
    );
  const tree = Tree.of({
    open: (...args) => reading((held) => held.open(...args)),
    resume: (...args) => reading((held) => held.resume(...args)),
    check: (...args) => reading((held) => held.check(...args)),
  });
  const { repository } = place;
  const { installed, script } = yield* Effect.all({
    installed: localPrograms(pack, place, [
      { subject: "program:fabrika/deliver", relation: "queuer", object: `queue:${repository}` },
    ]),
    script: Script.prepare(pack, "/packs/fabrika", "wrap"),
  }).pipe(
    Effect.provideService(Tree, tree),
    // Nobody here publishes, so nobody may name an edit.
    Effect.provideService(AcceptedEdits, AcceptedEdits.of({ find: () => Result.succeedNone })),
  );
  const packs = new Map([["fabrika", pack]]);
  const shell = { packs, script: () => Effect.succeed(script.declaration) };
  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [...installed.programs, ...script.programs],
      versions: new Map<Program.Any, string>([...installed.versions, ...script.versions]),
      senders: [caller],
      authorityHome: root + "/authority",
      shell,
    },
    (host) => {
      ledger = host.ledger;
      return Effect.map(installed.services(host), (given) => {
        const real = Context.get(given, approve.Approvals);
        return Context.add(Context.add(given, Tree, tree), approve.Approvals, {
          ...real,
          call: (input) => around(real.call(input)),
        });
      });
    },
  );
  const held = ledger ?? (yield* Effect.die("installer missing"));
  const [, , merger] = installed.programs;
  const deliverer = {
    ...handsOn({
      runner,
      ledger: held,
      pack,
      name: "deliver",
      program: merger,
      version,
      sender: caller,
      alternate,
      device,
    }),
    /** What this delivery shows now. */
    outputs: (target: typeof Target.Type) =>
      Effect.map(publicationsOf(held, merger, version).view(target), (seen) => seen?.outputs),
  };
  /** What everybody in the room reads, one text for each row. */
  const rows = Effect.gen(function* () {
    const { followJobs } = yield* (yield* runner.fabsh(shell).prompt("/public")).display;
    if (!followJobs) return yield* Effect.die("nothing to look with");
    const follow = Program.DeliveryId.make(crypto.randomUUID());
    return (yield* followJobs({ follow, history: true })).rows;
  }).pipe(Effect.provideService(SendDoor, SendDoor.bound(project, at, [caller])));
  const typing =
    (prompt: ReturnType<ReturnType<typeof runner.fabsh>["prompt"]>) =>
    (use: "approve" | "wrap", line: string) =>
      Effect.gen(function* () {
        const room = yield* prompt;
        const imported = yield* room.line("from /packs/fabrika use " + use);
        if (imported._tag !== "local") return yield* Effect.die(imported);
        return yield* room.line(line);
      });
  /** Types on the project's own computer, with the key that also signs work nobody typed. */
  const here = Effect.fnUntraced(
    function* (use: "approve" | "wrap", line: string) {
      return yield* typing(runner.fabsh(shell).prompt("/public"))(use, line);
    },
    Effect.provideService(SendDoor, SendDoor.bound(project, at, [caller])),
  );
  /** The member's own computer, joined over its real socket, and what types a line there. */
  const laptop = Effect.gen(function* () {
    yield* named;
    const { gateway } = runner;
    if (!gateway || !device) return yield* Effect.die("no way in for a member");
    const home = root + "/laptop";
    const binding = yield* gateway.register(yield* Node.prepare(project, member, device, home));
    const address = { name: "approvals", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
    const setup = JSON.stringify(yield* gateway.setup(address));
    const own = yield* Node.openWith(
      {
        computer: Node.Computer.cases.personal.make({
          project,
          place: Process.Place.make("personal"),
          owner: member,
        }),
        file: home + "/history.db",
        programs: [],
        senders: [binding.sender],
      },
      () => Effect.succeed(Context.empty()),
    );
    const { door, connect } = yield* own.attach(binding, []);
    const { remote } = yield* connect(setup);
    return (use: "approve" | "wrap", line: string, room = "/public") =>
      typing(own.fabsh({ remote }).prompt(room))(use, line).pipe(
        Effect.provideService(SendDoor, door),
      );
  });
  /** Every row of the project that says who is a member, which rooms and grants there are, and who may do what. */
  const rights = Effect.all(
    [Tree.stream, "os/access", Permissions.STREAM, Membership.STREAM].map((stream) =>
      read(held, stream),
    ),
  );
  return { rows, rights, here, laptop, deliver: deliverer };
});

if (import.meta.main) {
  const [root = "", place, dies, commit = ""] = process.argv.slice(2);
  await Effect.runPromise(
    Effect.gen(function* () {
      const decoded = Schema.decodeUnknownSync(Schema.fromJsonString(Place))(place);
      const kill = Effect.sync(() => process.kill(process.pid, "SIGKILL")).pipe(
        Effect.andThen(Effect.never),
      );
      const when = Schema.decodeUnknownSync(Dies)(dies);
      const app = yield* openProject(root, decoded, {
        around: (asked) => (when === "before" ? kill : Effect.andThen(asked, kill)),
      });
      yield* (yield* app.laptop)("approve", `approve --commit ${commit} --yes`);
      return yield* Effect.never;
    }).pipe(
      Effect.tapCause((cause) => Effect.sync(() => put(root + "/error", Cause.pretty(cause)))),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
