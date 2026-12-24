// One live copy of a Notes process. Two of these run at once on one file and send the same messages under the same ids.
// Usage: node copy.ts <file> <start time in ms> <how many messages> <name> [<folder of the prototype>]
import { Effect } from "effect";

const [filename, start, many, name] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4]), process.argv[5]!];
// The prototype as it is, or a patched copy of it (see fixes.test.ts).
const root = process.argv[6] ?? new URL("../../../contenders/sql", import.meta.url).pathname;
const { Process } = (await import(`${root}/kernel.ts`)) as typeof import("../../../contenders/sql/kernel.ts");
const { Notes } = (await import(`${root}/programs/notes.ts`)) as typeof import("../../../contenders/sql/programs/notes.ts");
await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const notes = yield* Process.open(Notes, { filename });
      yield* Effect.sleep(Math.max(0, start - Date.now()));
      let refused = 0;
      for (let i = 0; i < many; i++) {
        yield* notes.send({ id: `m${i}`, input: "save", payload: { text: `n${i}` } }).pipe(Effect.catch(() => Effect.sync(() => void refused++)));
      }
      console.log(`copy ${name}: ${many - refused} sends answered, ${refused} refused`);
    }),
  ),
);
