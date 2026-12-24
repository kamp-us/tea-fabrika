// The files of `build_change` and `build`, and the lines `land` has around the first, through the real script checker with the pack's real
// programs. No job runs here, so what comes of a line is not shown.
import { fileURLToPath } from "node:url";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { source } from "@kalfa/fabrika";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import * as assign_ticket from "@kalfa/fabrika/tickets/assign_ticket";
import * as read_ticket from "@kalfa/fabrika/tickets/read_ticket";
import * as check_plan from "@kalfa/fabrika/work/check_plan";
import * as check_push from "@kalfa/fabrika/work/check_push";
import * as edit from "@kalfa/fabrika/work/edit";
import * as plan_work from "@kalfa/fabrika/work/plan_work";
import * as push from "@kalfa/fabrika/work/push";
import * as read_change_request from "@kalfa/fabrika/work/read_change_request";
import * as reserve from "@kalfa/fabrika/work/reserve";
import * as verify from "@kalfa/fabrika/work/verify";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import { ProgramVersion } from "@kalfa/os/version";
import type { Program } from "@kalfa/program";
import { Effect, Layer, Schema, type Scope } from "effect";
import { Digest } from "effect/crypto";
import * as FileSystem from "effect/FileSystem";

import { database, mounted, place, project } from "./CI.test-support.ts";

const programs = {
  changerequest,
  ci,
  deliver,
  review,
  "tickets/assign_ticket": assign_ticket,
  "tickets/read_ticket": read_ticket,
  "work/check_plan": check_plan,
  "work/check_push": check_push,
  "work/edit": edit,
  "work/plan_work": plan_work,
  "work/push": push,
  "work/read_change_request": read_change_request,
  "work/reserve": reserve,
  "work/verify": verify,
};
const BUILDER = "work/build_change.fab";
const BUILD = "build.fab";
const scripts = [
  BUILDER,
  BUILD,
  "land.fab",
  "work/pickup.fab",
  "work/plan.fab",
  "work/prepare_change.fab",
  "work/finish_change.fab",
];
/** Starts `build` as a person does, with the ticket and the builder alone. */
const TYPED = `from . use build

args --ticket --by

build --ticket $ticket --by $by as job

@job: pushed -> pushed
@job: stuck  -> stuck
`;

interface Change {
  readonly path: string;
  readonly from: string;
  readonly to: string;
}
/** The checker over the pack's own files, or over them with one line changed. */
const checker = Effect.fnUntraced(function* (change?: Change) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* Effect.forEach(scripts, (path) =>
    Effect.map(fs.readFileString(fileURLToPath(new URL(path, source))), (text) => {
      if (change?.path !== path) return { path, text };
      expect(text.split(change.from)).toHaveLength(2);
      return { path, text: text.replace(change.from, change.to) };
    }),
  );
  const pack = yield* assemble("fabrika", [
    ...Object.entries(programs).map(([path, module], n) => {
      const version = ProgramVersion.make((n + 1).toString(16).repeat(64));
      return { path: path + ".fab.ts", version, load: Effect.succeed({ ...module, version }) };
    }),
    ...[...files, { path: "typed.fab", text: TYPED }].map(({ path, text }) => ({
      path,
      bytes: new TextEncoder().encode(text),
    })),
  ]);
  const file = (yield* fs.makeTempDirectoryScoped()) + "/project.db";
  const { caller } = yield* mounted(file, pack, true);
  const tree = Tree.layer({ project, computer: place, senders: [caller] }).pipe(
    Layer.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
  );
  return (path: string) => {
    const [name, ...room] = path
      .replace(/\.fab$/u, "")
      .split("/")
      .toReversed();
    return Script.prepare(pack, ["/packs/fabrika", ...room].join("/"), name!).pipe(
      Effect.provide(tree),
    );
  };
});
const law = <A, E>(
  run: Effect.Effect<A, E, Layer.Success<typeof NodeServices.layer> | Digest.Digest | Scope.Scope>,
) =>
  run.pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)));

const shapeOf = ({ args, inputs, events, outputs }: Program.Declaration) => ({
  args: Object.keys(args),
  inputs: Object.keys(inputs),
  events: Object.keys(events).sort(),
  outputs: Object.keys(outputs),
});

// Plants: each of the changed lines below, in the file itself; an argument, an input or an event more or less.
it.effect(
  "B1 the checker takes both files, and `land` and a person can start them as they do",
  () =>
    law(
      Effect.gen(function* () {
        const prepare = yield* checker();
        const builder = yield* prepare(BUILDER);
        expect(builder.children.map(({ registration }) => registration)).toEqual([
          "/packs/fabrika/work/edit",
          "/packs/fabrika/work/verify",
          "/packs/fabrika/work/push",
          "/packs/fabrika/changerequest",
          "/packs/fabrika/work/check_push",
        ]);
        // `land` and `build` are built on these.
        expect(shapeOf(builder.declaration)).toEqual({
          args: ["ticket", "by", "reviewMaxAge"],
          inputs: ["write", "fix"],
          events: ["pushed", "stuck"],
          outputs: [],
        });
        const build = yield* prepare(BUILD);
        expect(build.children.map(({ registration }) => registration)).toEqual([
          "/packs/fabrika/work/pickup",
          "/packs/fabrika/work/check_plan",
          "/packs/fabrika/work/build_change",
        ]);
        expect(shapeOf(build.declaration)).toEqual({
          args: ["ticket", "by", "reviewMaxAge"],
          inputs: ["fix"],
          events: ["pushed", "stuck"],
          outputs: [],
        });
        for (const path of ["typed.fab", "land.fab"]) yield* prepare(path);
      }),
    ),
);

// The checker takes a file where one of these ends elsewhere. Then `check_push` never hears how the push ended, and the push of the next fix
// waits behind it for good. Plant: `@writer: refused -> stuck`.
it.effect("B1 all that the writer says of a push goes to `check_push`, and nowhere else", () =>
  law(
    Effect.gen(function* () {
      const { paths } = yield* (yield* checker())(BUILDER);
      const heard = paths.reading.nodes.flatMap((node) =>
        node._tag === "edge" && node.from.actor.text === "writer"
          ? [[node.from.event.text, node.to]]
          : [],
      );
      expect(heard).toMatchObject(
        ["pushed", "refused", "moved"].map((event) => [
          event,
          { _tag: "send", actor: { text: "receipts" }, input: { text: event } },
        ]),
      );
    }),
  ),
);

const Refused = Schema.Struct({ range: Schema.Struct({ start: Schema.Int, end: Schema.Int }) });
/** `at` is what the checker points at. */
const wrong: readonly (Change & { readonly what: string; readonly at: string })[] = [
  {
    what: "nobody hears that the builder is stuck",
    path: BUILDER,
    from: "@editor: stuck      -> stuck\n",
    to: "",
    at: "edit --ticket $ticket --by $by as editor",
  },
  {
    what: "a verified edit goes to the writer without `push`",
    path: BUILDER,
    from: "@verifier: verified -> @publisher.submit",
    to: "@verifier: verified -> @writer.push",
    at: "@writer.push",
  },
  {
    what: "the job ends at its first push, so no fix can follow",
    path: BUILDER,
    from: "@receipts: pushed   -> pushed",
    to: "@receipts: pushed   -> pushed!",
    at: "pushed",
  },
  {
    what: "a fix goes past the builder",
    path: BUILDER,
    from: "fix editor.fix",
    to: "fix verifier.check",
    at: "verifier",
  },
  {
    what: "a ticket is built before its plan is checked",
    path: BUILD,
    from: "@job: held        -> @checked.check",
    to: "@job: held        -> @builder.write",
    at: "@builder.write",
  },
];
it.effect.each(wrong)("B1 the checker refuses a file where $what", (change) =>
  law(
    Effect.gen(function* () {
      const prepare = yield* checker(change);
      const refused = yield* Effect.flip(prepare(change.path));
      const { range } = Schema.decodeUnknownSync(Refused)(refused);
      const text = yield* (yield* FileSystem.FileSystem).readFileString(
        fileURLToPath(new URL(change.path, source)),
      );
      expect(text.replace(change.from, change.to).slice(range.start, range.end)).toBe(change.at);
    }),
  ),
);
