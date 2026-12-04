import { Journal, Program, State } from "@kalfa/program";
// The hacker's program, as the ticket's criterion says it is written: a person who knows Effect writes it with imports from `effect`, `effect/http`
// and `@kalfa/program` only, and one line that provides the memory journal. `Hacker.test.ts` reads this file's own text to hold both.
import { Console, Effect, Schema, Stream } from "effect";
import { HttpClient } from "effect/http";

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

/** Looks each user up, and counts them. The caller provides the HTTP client. */
export const lookUp = (users: ReadonlyArray<string>) =>
  Stream.fromIterable(users.map((user) => Lookup.make({ user }))).pipe(
    github(),
    Stream.runDrain,
    Effect.provide(Journal.layerMemory),
  );
