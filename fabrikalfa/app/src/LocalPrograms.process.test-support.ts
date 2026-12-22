// The project's own process in the whole-run laws. Node runs this file directly: a fresh runner over the reviewed pack, with everything it
// can reach coming from `localPrograms`. A person's lines are typed here, and nothing here touches a build, a check or the queue.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import type { Program } from "@kalfa/program";
import { Cause, Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import { Base64 } from "effect/encoding";

import {
  computer,
  database,
  mounted,
  place as at,
  project,
  publicationsOf,
  Target,
} from "./CI.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import { handsOn } from "./Runner.test-support.ts";

/** What this process does: ask for a change to land, ask for a red one, or only come back after it was killed. */
export const Mode = Schema.Literals(["green", "red", "back"]);
export const Seen = Schema.fromJsonString(
  Schema.Struct({ built: Schema.Json, events: Schema.Json, shown: Schema.Json }),
);
export const BRANCH = "fabrikalfa/tea";
// The reviewed programs themselves, under a fixed version, so every process of one law installs the same ones.
const version = ProgramVersion.make("c".repeat(64));
const reviewed = assemble("fabrika", [
  { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
  { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
  { path: "deliver.fab.ts", version, load: Effect.succeed({ ...deliver, version }) },
]);
const saved = Schema.fromJsonString(Target);

const run = Effect.fnUntraced(function* (
  mode: typeof Mode.Type,
  root: string,
  place: Place,
  base: string,
) {
  const inside = (name: string) => `${root}/${name}`;
  const file = inside("project.db");
  const pack = yield* reviewed;
  const { caller, alternate, device } = yield* mounted(file, pack, mode !== "back");
  const { repository } = place;
  const tree = Tree.layer({ project, computer: at, senders: [caller] }).pipe(
    Layer.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
  );
  const { programs, versions, services } = yield* localPrograms(pack, place, [
    {
      subject: "program:fabrika/changerequest",
      relation: "pusher",
      object: `branches:${repository}/fabrikalfa/**`,
    },
    { subject: "program:fabrika/deliver", relation: "queuer", object: `queue:${repository}` },
  ]).pipe(Effect.provide(tree));
  let ledger: Node.ProjectHost["ledger"] | undefined;
  const runner = yield* Node.openWith(
    { file, computer, programs, versions, senders: [caller] },
    (host) => {
      ledger = host.ledger;
      return services(host);
    },
  );
  const held = ledger ?? (yield* Effect.die("installer missing"));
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
  const tell = Effect.fnUntraced(function* (seen: typeof Seen.Type) {
    writeFileSync(inside("seen.part"), Schema.encodeSync(Seen)(seen));
    // Nobody reads half of it.
    writeFileSync(inside(mode + ".json"), readFileSync(inside("seen.part")));
    return yield* Effect.never;
  });
  if (mode === "back") {
    const target = Schema.decodeUnknownSync(saved)(readFileSync(inside("target"), "utf8"));
    yield* eventsOf("deliver", target);
    // A second one would come by now.
    yield* Effect.sleep("1 second");
    const events = yield* eventsOf("deliver", target);
    const shown = (yield* lander.view(target))?.outputs ?? null;
    return yield* tell({ built: null, events, shown } as typeof Seen.Type);
  }

  const writer = hands("changerequest");
  const change = yield* writer.start(
    `changerequest --repository ${repository} --branch ${BRANCH} --target main as change`,
  );
  const edit =
    mode === "red"
      ? { good: "absent" }
      : { "tea.md": Base64.encode(new TextEncoder().encode("tea\n")) };
  yield* writer.submit(change.to, "propose", {
    _tag: "propose",
    data: { job: "tea", turn: "1", base, commits: [{ message: "Add tea", edit }] },
  });
  const [pushed] = yield* eventsOf("changerequest", change.target);
  const { commit } = Schema.decodeUnknownSync(
    Schema.Struct({ data: Schema.Struct({ commit: Schema.String }) }),
  )(pushed).data;
  const checker = hands("ci");
  const builds = yield* checker.start("ci as builds");
  yield* checker.submit(builds.to, "check", { _tag: "check", data: { commit } });
  const [built] = yield* eventsOf("ci", builds.target);
  writeFileSync(inside("built"), commit);
  yield* Effect.repeat(Effect.sleep("20 millis"), { until: () => existsSync(inside("go")) });

  const { to, target } = yield* lander.start("deliver as merger");
  yield* lander.submit(to, "ready", { _tag: "ready", data: { commit } });
  writeFileSync(inside("target"), Schema.encodeSync(saved)(target));
  // What it says about this request, before any later line.
  const shown = yield* shows(target, (text) =>
    text.includes(mode === "red" ? '"checks"' : '"queued"'),
  );
  if (mode === "red") {
    // Every other line a person may send about this commit, and one that `ci` alone may say.
    yield* lander.submit(to, "observe", { _tag: "observe", data: { commit } });
    yield* checker.submit(builds.to, "observe-build", { _tag: "observe", data: { commit } });
    yield* Effect.exit(checker.submit(builds.to, "forged", { _tag: "passed", data: { commit } }));
    yield* eventsOf("ci", builds.target, 2);
  }
  return yield* tell({ built, events: null, shown: JSON.parse(shown) } as typeof Seen.Type);
});

if (import.meta.main) {
  const [mode, root = "", place, base = ""] = process.argv.slice(2);
  await Effect.runPromise(
    run(
      Schema.decodeUnknownSync(Mode)(mode),
      root,
      Schema.decodeUnknownSync(Schema.fromJsonString(Place))(place),
      base,
    ).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          writeFileSync(root + "/error", Cause.pretty(cause));
        }),
      ),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
