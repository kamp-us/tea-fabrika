// K1 and K8 in a real Linux container: what the tool says a container was made from. Without `KALFA_CONTAINER_TOOL` the tool
// is a stand-in over Docker, so a pass there says nothing about Apple's command.
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Duration, Effect } from "effect";

import { able, build, tool } from "./Image.test-support.ts";
import { make, Spec } from "./index.ts";

const exec = promisify(execFile);
const own = `kalfa-made-${process.pid}`;
const image = await build("kalfa-container-made-test:1");

/** Another image with one more file, under this name. */
const changed = async (folder: string, name: string) => {
  const file = join(folder, "Containerfile");
  await writeFile(file, `FROM ${image.split("@")[0]}\nRUN echo other > /other\n`);
  await exec(tool, ["build", "--tag", name, "--file", file, folder]);
};
const digest = async (name: string) => {
  const { stdout } = await exec(tool, ["image", "inspect", name]);
  return /"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/.exec(stdout)![1]!;
};

/** The tool, and while `moves` is there another image takes the name right before a container is made from it. */
const mover = (folder: string, name: string) => `#!/bin/bash
echo "$1" >>'${folder}/log'
if [ "$1" = create ] && [ -e '${folder}/moves' ]; then
  '${tool}' image tag ${own}:other ${name} </dev/null >/dev/null || exit 1
  '${tool}' "$@"; code=$?
  '${tool}' image tag ${own}:right ${name} </dev/null >/dev/null; exit $code
fi
exec '${tool}' "$@"
`;

it.live.runIf(able)(
  "K8 a container that another image got into, since the name moved, never starts, and the right one does",
  () =>
    Effect.gen(function* () {
      const folder = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-made-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true })),
      );
      const names = [`${own}:other`, `${own}:right`, `${own}:1`] as const;
      const [other, right, name] = names;
      yield* Effect.addFinalizer(() =>
        Effect.forEach(names, (one) =>
          Effect.ignore(Effect.tryPromise(() => exec(tool, ["image", "rm", one]))),
        ),
      );
      const path = join(folder, "tool");
      yield* Effect.promise(async () => {
        await changed(folder, other);
        for (const tag of [right, name])
          await exec(tool, ["image", "tag", image.split("@")[0]!, tag]);
        await writeFile(path, mover(folder, name));
        await chmod(path, 0o755);
        await writeFile(join(folder, "moves"), "");
      });
      const approved = yield* Effect.promise(() => digest(name));
      expect(yield* Effect.promise(() => digest(other))).not.toBe(approved);
      const containers = yield* make({ tool: path });
      const spec = Spec.make({
        name: own,
        labels: { "kalfa.test": own },
        image: `${name}@${approved}`,
        size: "1G",
        cpus: 1,
        memory: "512M",
      });
      yield* Effect.addFinalizer(() => Effect.orDie(containers.remove(spec)));
      const log = Effect.promise(async () =>
        (await readFile(join(folder, "log"), "utf8")).trim().split("\n"),
      );
      yield* containers.make(spec);
      const why = yield* Effect.flip(Effect.scoped(containers.open(spec)));
      expect(why.reason).toBe("image");
      expect(yield* log).not.toContain("start");
      const { stdout } = yield* Effect.promise(() => exec(tool, ["inspect", own]));
      expect(stdout).toMatch(/"state"\s*:\s*"stopped"/);

      yield* Effect.promise(() => rm(join(folder, "moves")));
      const look = Effect.scoped(
        Effect.gen(function* () {
          const guest = yield* containers.open(spec);
          const said = yield* guest.read(
            ["/usr/bin/bash", "-c", "[ -e /other ] && echo other || echo right"],
            { bytes: 100, time: Duration.seconds(20) },
          );
          return new TextDecoder().decode(said);
        }),
      );
      expect(yield* look).toBe("right\n");
      // Its name is another image's now, and the container is still the right one's.
      yield* Effect.promise(() => exec(tool, ["image", "tag", other, name]));
      expect(yield* look).toBe("right\n");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
