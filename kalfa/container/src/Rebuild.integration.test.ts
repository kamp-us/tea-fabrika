// F3 in a real Linux container: only an image without the filter file says that it has to be built again.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { able, build, tool } from "./Image.test-support.ts";
import { make, Spec } from "./index.ts";

const exec = promisify(execFile);
const image = await build("kalfa-container-rebuild-test:1");

/** The approved image with one more step, as `name@digest`. */
const changed = (name: string, step: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const folder = await mkdtemp(join(tmpdir(), "kalfa-container-changed-"));
      try {
        const file = join(folder, "Containerfile");
        await writeFile(file, `FROM ${image.split("@")[0]}\nRUN ${step}\n`);
        await exec(tool, ["build", "--tag", name, "--file", file, folder]);
      } finally {
        await rm(folder, { recursive: true });
      }
      const { stdout } = await exec(tool, ["image", "inspect", name]);
      return `${name}@${/"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/.exec(stdout)![1]}`;
    }),
    () => Effect.ignore(Effect.promise(() => exec(tool, ["image", "rm", name]))),
  );
const FILTER = "/usr/lib/kalfa/vsock-filter.bpf";

it.live.runIf(able)(
  "F3 an image without the filter file is refused as before, with a mark to build it again",
  () =>
    Effect.gen(function* () {
      const containers = yield* make({ tool });
      const run = `kalfa-rebuild-${process.pid}`;
      const opened = Effect.fnUntraced(function* (name: string, of: string) {
        const spec = Spec.make({
          name,
          labels: { "kalfa.test": run },
          image: of,
          size: "1G",
          cpus: 1,
          memory: "512M",
        });
        yield* Effect.addFinalizer(() => Effect.orDie(containers.remove(spec)));
        yield* containers.make(spec);
        return yield* Effect.scoped(containers.open(spec)).pipe(Effect.result);
      });
      expect((yield* opened(`${run}-whole`, image))._tag).toBe("Success");
      const without = yield* changed(`${run}:without`, `rm ${FILTER}`);
      expect(yield* opened(`${run}-without`, without)).toMatchObject({
        failure: { reason: "failed", rebuild: true },
      });
      // The same program fails here too, and the file is there.
      for (const [name, step] of [
        ["broken", `echo x > ${FILTER}`],
        ["no-setpriv", "rm /usr/bin/setpriv"],
      ] as const) {
        const other = yield* opened(`${run}-${name}`, yield* changed(`${run}:${name}`, step));
        expect(other, name).toMatchObject({ failure: { reason: "failed" } });
        expect(other._tag === "Failure" && other.failure.rebuild, name).toBeUndefined();
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
