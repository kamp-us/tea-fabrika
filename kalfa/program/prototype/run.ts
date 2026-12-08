// PROTOTYPE, throwaway. Runs build on today's runtime and memory journal, and prints its outputs after each message.
// Run: node prototype/run.ts   (from kalfa/program)
import { Effect, Ref, Stream } from "effect";
import { Journal } from "../src/index.ts";
import { Started } from "./entity.ts";
import { build, Coder, Edited, Fix, Pushed, setupRuns } from "./build.ts";

const messages = [
  Started.make({}),
  Edited.make({ file: "a.ts", spent: 0.12 }),
  Edited.make({ file: "b.ts", spent: 0.19 }),
  Pushed.make({ head: "a1f3", spent: 0.03 }), // tests: 12 passed, 1 failed
  Fix.make({ head: "a1f3", notes: ["rename Foo to Bar"] }),
  Edited.make({ file: "a.ts", spent: 0.16 }), // a file it already touched
  Pushed.make({ head: "b7c2", spent: 0.22 }), // tests: green
  Pushed.make({ head: "b7c2", spent: 0 }), // the same push again
];

const tests: Record<string, { passed: number; failed: number }> = {
  a1f3: { passed: 12, failed: 1 },
  b7c2: { passed: 13, failed: 0 },
};

const label = (m: (typeof messages)[number]) =>
  m._tag === "started" ? "started (from the runtime)" : m._tag === "edited" ? `edited ${m.file} $${m.spent}` : m._tag === "pushed" ? `pushed ${m.head} $${m.spent}` : `fix: ${m.notes}`;

const status = (s: any) =>
  s._tag === "testing" ? `testing ${s.passed}/${s.failed}` : s._tag === "pushed" ? `pushed ${s.head}` : s._tag;

const program = Effect.gen(function* () {
  const briefs = yield* Ref.make<ReadonlyArray<string>>([]);
  const testRuns = yield* Ref.make<ReadonlyArray<string>>([]);
  const coder = Coder.of({
    briefs,
    test: (head) => Ref.update(testRuns, (r) => [...r, head]).pipe(Effect.as(tests[head]!)),
  });

  console.log("in                        | status        files      spent  round");
  let i = 0;
  yield* build({ ticket: 7 })(Stream.fromIterable(messages)).pipe(
    Stream.runForEach((out: any) =>
      Effect.sync(() => {
        const m = messages[i++]!;
        console.log(
          `${label(m).padEnd(25)} | ${status(out.status).padEnd(13)} ${out.files.join(",").padEnd(10)} ${out.spent.toFixed(2)}   ${out.round}`,
        );
      }),
    ),
    Effect.provideService(Coder, coder),
    Effect.provide(Journal.layerMemory),
  );

  console.log("\nbriefs sent to the coder:", yield* Ref.get(briefs));
  console.log("test runs:", yield* Ref.get(testRuns));
  console.log("setup ran", setupRuns.count, "times for", messages.length, "messages");
});

Effect.runPromise(program as any).catch((e) => {
  console.error(e);
  process.exit(1);
});
