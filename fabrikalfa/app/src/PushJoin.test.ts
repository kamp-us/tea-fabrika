// B0 of ticket 3833: a script can send commits to `push`. It goes through the real script checker, as a start of an installed script does,
// against the pack's own `changerequest`. The sender is made here, since no program of the pack sends commits yet.
import { expect, it } from "@effect/vitest";
import * as changerequest from "@kalfa/fabrika/changerequest";
import { CommitId, CommitIds } from "@kalfa/fabrika/checks";
import { Listing, Script, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

const target = "@writer.push";
const source = `from . use sender, changerequest

sender as sender
changerequest --repository example/app --branch help --target main as writer

@sender: push    -> ${target}
@writer: pushed  -> pushed
@writer: refused -> refused
@writer: moved   -> moved
`;

/** A tree that holds one room of programs and nothing else, for reading only. */
const treeOf = ({ changes }: Effect.Success<ReturnType<typeof assemble>>) => {
  const programs = changes.filter(({ entry }) => entry.kind === "program");
  const room = programs[0]?.parent;
  const listing = Schema.decodeUnknownEffect(Listing)({
    read: {
      project: "example",
      computer: "project",
      room,
      route: ["root", "packs", room],
      readers: [{ _tag: "human", id: "a" }],
      since: 1,
    },
    entries: programs.map(({ entry }) => entry),
    rooms: [],
  }).pipe(Effect.orDie);
  return Tree.of({
    open: () => listing,
    resume: () => listing,
    check: () => Effect.die("a check of a script started something"),
  });
};

/** What the checker says of the script above, for a sender whose event holds this list of commits. */
const checked = Effect.fnUntraced(function* (commits: Schema.Codec<ReadonlyArray<string>>) {
  const { commits: _, ...rest } = changerequest.declaration.inputs.push.fields;
  const declaration = Program.make("sender", {
    args: {},
    inputs: {},
    outputs: {},
    events: { push: Schema.Struct({ ...rest, commits }) },
    startup: { actions: [] },
    needs: [],
  });
  const sender = { declaration, implementation: Program.implement(declaration, { inputs: {} }) };
  const native = (name: string, digit: string, module: object) => {
    const version = ProgramVersion.make(digit.repeat(64));
    return { path: name + ".fab.ts", version, load: Effect.succeed({ ...module, version }) };
  };
  // One object for all loads of a module, as an import gives.
  const pack = yield* assemble("fabrika", [
    native("sender", "1", sender),
    native("changerequest", "2", changerequest),
    { path: "join.fab", bytes: new TextEncoder().encode(source) },
  ]);
  return yield* Script.prepare(pack, "/packs/fabrika", "join").pipe(
    Effect.provideService(Tree, treeOf(pack)),
    Effect.map(({ children }) => children.map(({ registration }) => registration)),
    Effect.result,
  );
});

// Plants: give `push` its own copy of the check again; let `push` take a plain list; in fabsh, compare two lists without a look at their checks.
it.effect(
  "B0 scenario: a script sends commits to `push` when its sender uses the pack's `CommitIds`, and not when it has its own copy of that check or a plain list",
  () =>
    Effect.gen(function* () {
      expect(yield* checked(CommitIds), "the shared check").toMatchObject({
        _tag: "Success",
        success: ["/packs/fabrika/sender", "/packs/fabrika/changerequest"],
      });
      const start = source.indexOf(target);
      const plain = Schema.Array(CommitId);
      for (const [label, commits] of [
        ["an own copy", plain.check(Schema.isMinLength(1))],
        ["a plain list", plain],
      ] as const)
        expect(yield* checked(commits), label).toMatchObject({
          _tag: "Failure",
          failure: { code: "contract", range: { start, end: start + target.length } },
        });
    }).pipe(Effect.provide(Digest.layerWebCrypto)),
);
