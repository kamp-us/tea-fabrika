// The reader of a bundle's header against real git (B6 and B7): it reads each header `git bundle create` writes, in both object formats, as `git bundle verify`
// reads it, and it never accepts a changed header that git refuses or reads another way. A stand-in cannot do this job: the point is what git writes and
// takes. Real git runs in temp folders, so this file runs only in CI's full run and in a cloud box, never on the laptop.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";

import { bytesOf, commentArb, mutated, mutationArb } from "./Bundle.test-support.ts";
import * as Bundle from "./Bundle.ts";
import { git, gitIn } from "./ProcessSeed.test-support.ts";
import * as Ref from "./Ref.ts";

const WORK = Schema.decodeUnknownSync(Ref.RefName)("refs/heads/work");

const FORMATS = ["sha1", "sha256"] as const;

/** A repository in that format with a commit whose message is `subject`, a commit on it that `refs/heads/work` names, and the bundle of the second. */
const bundled = (format: "sha1" | "sha256", subject: Uint8Array) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const file = `${dir}/work.bundle`;
    yield* git(dir, ["init", "--bare", "--quiet", `--object-format=${format}`, dir]);
    const tree = (yield* git(dir, ["mktree"], bytesOf())).trim();
    const who = "Ada <ada@example.test> 1700000000 +0000";

    const commit = (parent: string, message: Uint8Array) =>
      Effect.map(
        git(
          dir,
          ["hash-object", "-t", "commit", "-w", "--stdin"],
          bytesOf(`tree ${tree}\n${parent}author ${who}\ncommitter ${who}\n\n`, message),
        ),
        (printed) => printed.trim(),
      );

    const base = yield* commit("", subject);
    const work = yield* commit(`parent ${base}\n`, bytesOf("work\n"));
    yield* git(dir, ["update-ref", WORK, work]);
    yield* git(dir, ["update-ref", "refs/heads/base", base]);
    yield* git(dir, ["bundle", "create", "--quiet", file, `${base}..${WORK}`]);

    return { dir, file, base, work, start: yield* fs.readFile(file) };
  });

/** Where the header ends: after its empty line. */
const headEnd = (start: Uint8Array): number => {
  let at = 0;

  while (start[at] !== 10) {
    at = start.indexOf(10, at) + 1;
  }

  return at + 1;
};

// Plant (B6): refuse a control byte in the comment; answer the two ids the other way round.
it.live.prop(
  "B6 the header git bundle create writes for one ref over one commit is read, in a sha1 and a sha256 repository and whatever the needed commit's message is, and git reads the same commits from it",
  { subject: commentArb },
  ({ subject }) =>
    Effect.gen(function* () {
      for (const format of FORMATS) {
        const made = yield* bundled(format, bytesOf(subject));
        expect(Bundle.header(made.start, WORK), format).toEqual(
          Result.succeed({ format, needs: made.base, commit: made.work }),
        );

        const lines = (yield* git(made.dir, ["bundle", "verify", made.file])).split("\n");
        expect(lines, `${format}: git's reading of the ref`).toContain(`${made.work} ${WORK}`);
        expect(
          lines.map((line) => line.trimEnd()),
          `${format}: git's reading of the needed commit`,
        ).toContain(made.base);
        expect(lines, `${format}: git's reading of the format`).toContain(
          `The bundle uses this hash algorithm: ${format}`,
        );
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.orDie),
  { arbitrary: { runs: 20, seed: 119120 }, timeout: 300_000 },
);

// Plant (B7): accept capital letters in an id and answer them as they are; accept a name that only starts with the asked one; accept a second ref; answer the needed commit as the ref's.
it.live.prop(
  "B7 a header with a byte changed, or one a looser reader takes, that the reader accepts is one git accepts, with the same one ref at the same commit",
  { comment: commentArb, change: mutationArb },
  ({ comment, change }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      for (const format of FORMATS) {
        const made = yield* bundled(format, bytesOf("base"));
        const end = headEnd(made.start);
        const text = new TextDecoder().decode(made.start.subarray(0, end));
        const whole = bytesOf(
          text.slice(0, text.indexOf(" base\n")),
          " ",
          comment,
          "\n",
          text.slice(text.indexOf(" base\n") + 6),
        );

        const line = `${made.work} ${WORK}\n`;

        // Changes a looser reader takes and git reads another way, or refuses.
        const loose = [
          line.replace(/[a-f]/, (letter) => letter.toUpperCase()),
          line.replace("\n", "x\n"),
          line.replace("\n", " x\n"),
          line.replace(" ", "\t"),
          line.slice(1),
          `${line}${made.base} refs/heads/other\n`,
        ].map((other) => bytesOf(text.slice(0, text.indexOf(line)), other, "\n"));

        // The header alone, so the drawn change falls in it and not in the pack, and unchanged once, so the law accepts at least one.
        for (const head of [whole, mutated(whole, change), ...loose]) {
          const read = Bundle.header(head, WORK);

          if (head === whole) {
            expect(Result.isSuccess(read), `${format}: the header unchanged`).toBe(true);
          }

          if (Result.isSuccess(read)) {
            yield* fs.writeFile(made.file, bytesOf(head, made.start.subarray(end)));
            expect(
              yield* gitIn(made.dir, ["bundle", "list-heads", made.file]),
              `${format}: git's reading of what the reader accepted`,
            ).toEqual({ code: 0, stdout: `${read.success.commit} ${WORK}\n` });
          }
        }
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.orDie),
  { arbitrary: { runs: 60, seed: 119120 }, timeout: 300_000 },
);
