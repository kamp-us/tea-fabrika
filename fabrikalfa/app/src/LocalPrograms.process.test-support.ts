// The project's own process in the whole-run laws. Node runs this file directly: a fresh runner over the reviewed pack, with everything it
// can reach coming from `localPrograms`. A person's lines are typed here, and nothing here touches a build, a check or the queue.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { Cause, Context, Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

import { editsOf, gitSettings, saveNewest, write } from "./Changes.test-support.ts";
import {
  computer,
  database,
  mounted,
  place as at,
  project,
  publicationsOf,
  put,
  read,
  Target,
} from "./CI.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import { unreviewed } from "./Reviews.process.test-support.ts";
import { handsOn } from "./Runner.test-support.ts";

/**
 * What this process does: ask for a change to land, ask for a red one, or only come back after it was killed. `checked` only saves a checked
 * edit, and `publish` comes back after that and asks for it to be published. `stop` asks for a change to land and then types a `stop` of that job.
 * It stands still once the stop is saved, and with `stop, one round` it goes on until its first round over the ended jobs has saved how the
 * delivery ends. `ended` comes back after either: nobody types anything, and it only waits for the end and reads what is said of the job.
 */
export const Mode = Schema.Literals([
  "green",
  "red",
  "back",
  "checked",
  "publish",
  "stop",
  "stop, one round",
  "ended",
]);
export const Seen = Schema.fromJsonString(
  Schema.Struct({
    built: Schema.Json,
    events: Schema.Json,
    shown: Schema.Json,
    /** Every service this project's runner was given for its programs. */
    ports: Schema.Array(Schema.String),
    /** The names of the programs it installed, and of those that have a version. */
    programs: Schema.Array(Schema.String),
    versions: Schema.Array(Schema.String),
    /** What is saved of every delivery: the type of each row, in order. */
    rows: Schema.optionalKey(Schema.Array(Schema.String)),
    /** What a person reads of the change: in the question before the stop, or of the job that was stopped. */
    says: Schema.optionalKey(Schema.Array(Schema.String)),
    /** What became of the line that `ci` alone may say. */
    forged: Schema.optionalKey(Schema.String),
  }),
);
/** Every line a person may send to the three programs once the build of a commit failed, and one that only a program may say. */
export const LINES = [
  "check",
  "observe build",
  "ready",
  "observe",
  "propose",
  "push",
  "forged",
] as const;
export const Order = Schema.fromJsonString(Schema.Array(Schema.Literals(LINES)));
export const BRANCH = "fabrikalfa/tea";
// The reviewed programs themselves, under a fixed version, so every process of one law installs the same ones.
const version = ProgramVersion.make("c".repeat(64));
const reviewed = assemble("fabrika", [
  { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
  { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
  { path: "deliver.fab.ts", version, load: Effect.succeed({ ...deliver, version }) },
  { path: "review.fab.ts", version, load: Effect.succeed({ ...review, version }) },
  {
    path: "work/read_change_request.fab.ts",
    version,
    load: Effect.succeed({ ...reader, version }),
  },
]);
const saved = Schema.fromJsonString(Target);
/** The `stop` that a person says yes to. Whoever asks it again reads what is left of the job. */
const stopOf = ({ name, id }: Pick<typeof Target.Type, "name" | "id">) =>
  ({
    _tag: "job",
    name: Process.Name.make("merger"),
    to: { name, id, computer: at, room: "public" },
    local: Program.DeliveryId.make("stop-merger"),
    action: "stop",
    choice: { _tag: "fresh" },
  }) as const;
/** What the process that publishes an edit must know of the one that saved it. */
const Ready = Schema.fromJsonString(
  Schema.Struct({ writer: Target, commits: Schema.Array(CommitId) }),
);

const run = Effect.fnUntraced(function* (
  mode: typeof Mode.Type,
  root: string,
  place: Place,
  base: string,
  order: typeof Order.Type,
) {
  const inside = (name: string) => `${root}/${name}`;
  const file = inside("project.db");
  const pack = yield* reviewed;
  const { caller, alternate, device } = yield* mounted(
    file,
    pack,
    mode !== "back" && mode !== "publish" && mode !== "ended",
  );
  const { repository } = place;
  const tree = Tree.layer({ project, computer: at, senders: [caller] }).pipe(
    Layer.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
  );
  const git = Context.get(
    yield* Layer.build(Git.layer({ path: place.git, settings: gitSettings })),
    Repository,
  );
  const edits = editsOf(git);
  const relationships = [
    {
      subject: "program:fabrika/changerequest",
      relation: "pusher",
      object: `branches:${repository}/fabrikalfa/**`,
    },
    { subject: "program:fabrika/deliver", relation: "queuer", object: `queue:${repository}` },
  ] as const;
  let host: Node.RootedHost | undefined;
  let ports: string[] = [];
  let isStill = false;
  const options = { file, computer, senders: [caller] } as const;
  const keeping =
    <A, E, R>(services: (host: Node.PayingHost) => Effect.Effect<Context.Context<A>, E, R>) =>
    (opened: Node.PayingHost) => {
      host = opened;
      // The time between the saved stop and the next round is short, and this process is to die in it.
      const settleEnded = Effect.suspend(() => (isStill ? Effect.never : opened.settleEnded));
      return Effect.tap(services({ ...opened, settleEnded }), (given) =>
        Effect.sync(() => {
          ports = [...given.mapUnsafe.keys()].toSorted();
        }),
      );
    };
  // The project that comes back has no reviewer.
  const { programs, versions, runner } = yield* Effect.gen(function* () {
    if (mode === "back") {
      const four = yield* localPrograms(pack, place, relationships, undefined);
      const runner = yield* Node.openWith({ ...options, ...four }, keeping(four.services));
      return { ...four, runner };
    }
    const five = yield* localPrograms(pack, place, relationships, unreviewed);
    const runner = yield* Node.openWith({ ...options, ...five }, keeping(five.services));
    return { ...five, runner };
  }).pipe(Effect.provide(tree));
  const namesOf = (all: Iterable<Program.Any>) =>
    [...all].map((one) => Program.binding(one).name).toSorted();
  const { ledger: held, root: person } = host ?? (yield* Effect.die("installer missing"));
  /** Makes commits, saves them as this job's checked edit, and gives the ids a request names. */
  const accept = (...args: Parameters<typeof edits.accept>) =>
    Effect.tap(edits.accept(...args), () => saveNewest(held, edits));
  const byName = { ci: programs[0], changerequest: programs[1], deliver: programs[2] } as const;
  const hands = (name: keyof typeof byName) => {
    const program: Program.Any = byName[name];
    const given = { runner, ledger: held, pack, name, program, version, alternate, device };
    return {
      ...handsOn({ ...given, sender: caller }),
      ...publicationsOf(held, program, version),
    };
  };
  const eventsOf = (name: Parameters<typeof hands>[0], target: typeof Target.Type, count = 1) =>
    hands(name)
      .published(target, count)
      .pipe(
        Effect.map((rows) => rows.map(({ event }) => event)),
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () => Effect.die(`${name} said nothing`),
        }),
      );
  const lander = hands("deliver");
  const shows = (target: typeof Target.Type, is: (shown: string) => boolean) =>
    Effect.map(lander.view(target), (seen) => JSON.stringify(seen?.outputs ?? null)).pipe(
      Effect.tap(() => Effect.sleep("10 millis")),
      Effect.repeat({ until: is }),
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () =>
          Effect.flatMap(lander.view(target), (seen) => Effect.die(JSON.stringify(seen?.outputs))),
      }),
    );
  const tell = Effect.fnUntraced(function* (
    seen: Omit<typeof Seen.Type, "ports" | "programs" | "versions">,
  ) {
    put(
      inside(mode + ".json"),
      Schema.encodeSync(Seen)({
        ...seen,
        ports,
        programs: namesOf(programs),
        versions: namesOf(versions.keys()),
      }),
    );
    return yield* Effect.never;
  });
  const rows = Effect.map(read(held, "os/deliveries"), (all) => all.map(({ type }) => type));
  const rowsWith = (...last: readonly string[]) =>
    rows.pipe(
      Effect.tap(() => Effect.sleep("10 millis")),
      Effect.repeat({ until: (all) => last.includes(all.at(-1) ?? "") }),
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () => Effect.flatMap(rows, (all) => Effect.die(all.join())),
      }),
    );
  const aboutChange = (lines: readonly string[] = []) =>
    lines.filter((text) => /change \d|take it out/iu.test(text));
  if (mode === "ended") {
    const all = yield* rowsWith("left", "landed");
    const target = Schema.decodeUnknownSync(saved)(readFileSync(inside("target"), "utf8"));
    const reply = yield* runner.control("stop @merger --yes", "prompt", stopOf(target));
    const says = aboutChange("risks" in reply ? reply.risks : []);
    return yield* tell({ built: null, events: null, shown: reply._tag, rows: all, says });
  }
  if (mode === "back") {
    const target = Schema.decodeUnknownSync(saved)(readFileSync(inside("target"), "utf8"));
    yield* eventsOf("deliver", target);
    // A second one would come by now.
    yield* Effect.sleep("1 second");
    const events = yield* eventsOf("deliver", target);
    const shown = (yield* lander.view(target))?.outputs ?? null;
    return yield* tell({ built: null, events, shown } as Parameters<typeof tell>[0]);
  }

  const writer = hands("changerequest");
  if (mode === "publish") {
    const ready = Schema.decodeUnknownSync(Ready)(readFileSync(inside("ready"), "utf8"));
    const { name, id } = ready.writer;
    const { _tag } = yield* writer.submit({ name, id, computer: at, room: "public" }, "propose", {
      _tag: "propose",
      data: { job: person, turn: "1", base, commits: ready.commits },
    });
    if (_tag !== "accepted") return yield* Effect.die(_tag);
    const events = yield* eventsOf("changerequest", ready.writer);
    return yield* tell({ built: null, events, shown: null } as Parameters<typeof tell>[0]);
  }
  const change = yield* writer.start(
    `changerequest --repository ${repository} --branch ${BRANCH} --target main as change`,
  );
  const edit = mode === "red" ? { good: "absent" } : write("tea.md", "tea\n");
  // A line a person types is sent by the project itself, so that is the job here.
  const first = { job: person, turn: "1" };
  const added = [{ message: "Add tea", edit }];
  const commits = yield* accept(first, CommitId.make(base), added);
  if (mode === "checked") {
    put(inside("ready"), Schema.encodeSync(Ready)({ writer: change.target, commits }));
    return yield* Effect.never;
  }
  yield* writer.submit(change.to, "propose", {
    _tag: "propose",
    data: { ...first, base, commits },
  });
  const [pushed] = yield* eventsOf("changerequest", change.target);
  const { commit } = Schema.decodeUnknownSync(
    Schema.Struct({ data: Schema.Struct({ commit: Schema.String }) }),
  )(pushed).data;
  const checker = hands("ci");
  const builds = yield* checker.start("ci as builds");
  yield* checker.submit(builds.to, "check", { _tag: "check", data: { commit } });
  const [built] = yield* eventsOf("ci", builds.target);
  put(inside("built"), commit);
  yield* Effect.repeat(Effect.sleep("20 millis"), { until: () => existsSync(inside("go")) });

  const { to, target } = yield* lander.start("deliver as merger");
  yield* lander.submit(to, "ready", { _tag: "ready", data: { commit } });
  writeFileSync(inside("target"), Schema.encodeSync(saved)(target));
  // What it says about this request, before any later line.
  const shown = yield* shows(target, (text) =>
    text.includes(mode === "red" ? '"checks"' : '"queued"'),
  );
  if (mode === "stop" || mode === "stop, one round") {
    put(inside("queued"), commit);
    yield* Effect.repeat(Effect.sleep("20 millis"), { until: () => existsSync(inside("stop")) });
    const question = yield* lander.type("stop @merger");
    if (question._tag !== "confirmationRequired") return yield* Effect.die(question);
    isStill = mode === "stop";
    const { _tag } = yield* runner.control("stop @merger --yes", "prompt", stopOf(target));
    if (_tag !== "ending" && _tag !== "ended") return yield* Effect.die(_tag);
    const all = yield* isStill ? rows : rowsWith("leaving");
    const says = aboutChange(question.question?.details);
    return yield* tell({ built, events: null, shown: _tag, rows: all, says } as Parameters<
      typeof tell
    >[0]);
  }
  let forged: string | undefined;
  if (mode === "red") {
    const about = { commit };
    const next = { job: person, turn: "2" };
    const more = [{ message: "More tea", edit: write("more", "tea\n") }];
    const ids = yield* accept(next, CommitId.make(commit), more);
    const lines = {
      check: checker.submit(builds.to, "check-again", { _tag: "check", data: about }),
      "observe build": checker.submit(builds.to, "observe-build", {
        _tag: "observe",
        data: about,
      }),
      ready: lander.submit(to, "ready-again", { _tag: "ready", data: about }),
      observe: lander.submit(to, "observe", { _tag: "observe", data: about }),
      propose: writer.submit(change.to, "propose-again", {
        _tag: "propose",
        data: { ...next, base, commits: [] },
      }),
      push: writer.submit(change.to, "push", {
        _tag: "push",
        data: { ...next, parent: commit, commits: ids },
      }),
      forged: checker.submit(builds.to, "forged", { _tag: "passed", data: about }),
    } as const;
    for (const name of order) {
      if (name === "forged")
        forged = yield* Effect.match(lines.forged, {
          onFailure: ({ reason }) => String(reason),
          onSuccess: ({ _tag }) => _tag,
        });
      else {
        const { _tag } = yield* lines[name];
        if (_tag !== "accepted") return yield* Effect.die(`${name}: ${_tag}`);
      }
    }
    // The answers to `check` and `observe`, beside the first one, then the push and the refused `propose`.
    yield* eventsOf("ci", builds.target, 3);
    yield* eventsOf("changerequest", change.target, 3);
  }
  return yield* tell({
    built,
    events: null,
    shown: JSON.parse(shown),
    ...(forged === undefined ? {} : { forged }),
  } as Parameters<typeof tell>[0]);
});

if (import.meta.main) {
  const [mode, root = "", place, base = "", order = "[]"] = process.argv.slice(2);
  await Effect.runPromise(
    run(
      Schema.decodeUnknownSync(Mode)(mode),
      root,
      Schema.decodeUnknownSync(Schema.fromJsonString(Place))(place),
      base,
      Schema.decodeUnknownSync(Order)(order),
    ).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          put(root + "/error", Cause.pretty(cause));
        }),
      ),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
