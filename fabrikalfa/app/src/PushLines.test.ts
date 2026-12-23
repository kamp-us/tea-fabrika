// The lines that a script has between `push`, `changerequest` and `check_push`, through the real script checker. It joins two programs only
// where each part with a check is the very same schema object, so one copied field is enough to refuse a line.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as check from "@kalfa/fabrika/work/check_push";
import * as push from "@kalfa/fabrika/work/push";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import * as FileSystem from "effect/FileSystem";

import { database, mounted, place, project } from "./CI.test-support.ts";

const lines = [
  "@publisher: propose -> @writer.propose",
  "@publisher: push -> @writer.push",
  "@publisher: stuck -> stuck",
  "@writer: pushed -> @receipts.pushed",
  "@writer: refused -> @receipts.refused",
  "@writer: moved -> @receipts.moved",
  "@receipts: pushed -> pushed",
  "@receipts: stuck -> stuck",
];
const source = `from . use changerequest
from ./work use push, check_push

args   --reviewMaxAge push.reviewMaxAge
inputs submit publisher.submit

push --reviewMaxAge $reviewMaxAge as publisher
changerequest --repository example/app --branch help --target main as writer
check_push as receipts

${lines.join("\n")}
`;

const { inputs, events } = changerequest.declaration;
/** Who asked, and the account, as ticket 3838 gives them: null for a push that no request of this writer made. */
const { job, turn, request, account, ...receipt } = events.pushed.fields;
/** The writer as this repo has it, with one part in the shape that another ticket gives it. */
const writers = {
  "one list of commits for all (ticket 3833, part 0)": events.pushed,
  "who asked, by itself (ticket 3838)": Schema.Struct({
    ...receipt,
    asker: Schema.NullOr(Schema.Struct({ job, turn, request })),
    account: Schema.NullOr(account),
  }),
};
const writer = (pushed: Schema.Codec<object, object>) => {
  const declaration = Program.make("changerequest", {
    args: changerequest.declaration.args,
    inputs: {
      propose: inputs.propose,
      push: Schema.Struct({ ...inputs.push.fields, commits: Program.CommitIds }).annotate({
        actions: ["push"],
      }),
    },
    outputs: {},
    events: { refused: events.refused, moved: events.moved, pushed },
    startup: { actions: [] },
    needs: [],
  });
  const nothing = () => Effect.void;
  return {
    declaration,
    implementation: Program.implement(declaration, { inputs: { propose: nothing, push: nothing } }),
  };
};

// Plants (C1): give a field of `check_push` its own copy of a check; read who asked from the event. Plant (P1): let `push` make its own list.
it.effect.each(Object.entries(writers))(
  "C1 a script takes every line between the three programs, for a writer with %s",
  ([, pushed]) =>
    Effect.gen(function* () {
      const native = (name: string, digit: string, module: object) => {
        const version = ProgramVersion.make(digit.repeat(64));
        return { path: name + ".fab.ts", version, load: Effect.succeed({ ...module, version }) };
      };
      const pack = yield* assemble("fabrika", [
        native("changerequest", "1", writer(pushed as Schema.Codec<object, object>)),
        native("work/push", "2", push),
        native("work/check_push", "3", check),
        { path: "lines.fab", bytes: new TextEncoder().encode(source) },
      ]);
      const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const file = dir + "/project.db";
      const { caller } = yield* mounted(file, pack, true);
      const plan = yield* Script.prepare(pack, "/packs/fabrika", "lines").pipe(
        Effect.provide(
          Tree.layer({ project, computer: place, senders: [caller] }).pipe(
            Layer.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
          ),
        ),
      );
      expect(plan.children.map(({ registration }) => registration)).toEqual([
        "/packs/fabrika/work/push",
        "/packs/fabrika/changerequest",
        "/packs/fabrika/work/check_push",
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
