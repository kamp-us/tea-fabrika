// One live copy of a Notes process. Two of these run at once on one file and send the same messages under the same ids.
// Usage: node copy.ts <file> <start time in ms> <how many messages> <name>
import { Effect } from "effect";

import { Process } from "../../../contenders/sql/kernel.ts";
import { Notes } from "../../../contenders/sql/programs/notes.ts";

const [filename, start, many, name] = [process.argv[2]!, Number(process.argv[3]), Number(process.argv[4]), process.argv[5]!];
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
