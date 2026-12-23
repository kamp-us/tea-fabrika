// Research for ticket 4527, never product code. Plants one fault in the working tree: `node Stateful.plant.test-support.ts <fault>`, from any
// folder. `git checkout -- kalfa/ci fabrikalfa/app/src/QueueProcess.ts` takes it out again. They were picked before any of them was run.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../../..");
const FAULTS = {
  /** The recovery after a restart finds the build running, and starts it once more under a new build id. */
  "second-start": {
    file: "kalfa/ci/src/CI.ts",
    from: "          const change = result.value;\n",
    to: '          const change = result.value;\n          if (change._tag === "HostRunning")\n            yield* host.start(buildFor(work.build as never), work.commit, work.jobs).pipe(Effect.mapError(unavailableHost));\n',
  },
  /** The build host runs a build again when its start comes twice. */
  "second-start-at-host": {
    file: "kalfa/ci/src/local/Store.ts",
    from: "          if (!same(known.data.request, request)) throw new HostError();\n          return;\n",
    to: '          if (!same(known.data.request, request)) throw new HostError();\n          if (Predicate.isTagged(known.data.state, "HostRunning")) run("UPDATE builds SET claimed=0 WHERE id=?", [build]);\n          return;\n',
  },
  /** The queue process takes the build it heard of last for the newest, so an older check that passes late counts. */
  "old-pass": {
    file: "fabrikalfa/app/src/QueueProcess.ts",
    from: "      // A build keeps its first place when a later state of it comes.\n",
    to: "      builds.delete(build);\n",
  },
  /** The queue process leaves out a build that was asked for and has not started, so an older pass counts until it starts. */
  "old-pass-while-waiting": {
    file: "fabrikalfa/app/src/QueueProcess.ts",
    from: "      if (!required.every((job) => jobs.includes(job))) continue;\n",
    to: '      if (!required.every((job) => jobs.includes(job))) continue;\n      if (state._tag === "HostWaiting") continue;\n',
  },
};
const fault = FAULTS[process.argv[2] as keyof typeof FAULTS];
if (!fault) throw new Error("Name a fault: " + Object.keys(FAULTS).join(", "));
const file = join(root, fault.file);
const text = readFileSync(file, "utf8");
if (text.split(fault.from).length !== 2)
  throw new Error("The place of this fault moved, or it is in already.");
writeFileSync(
  file,
  text.replace(fault.from, () => fault.to),
);
console.log(`Planted ${process.argv[2]} in ${fault.file}.`);
