/** `kalfa program restart @name` on an installed laptop: on its own, as a line in the running `kalfa up`, and in fabsh. */
import type { Ledger } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Console, Effect } from "effect";

import { restart as words } from "./ApprovalWords.ts";
import { profile } from "./MiniHome.ts";
import { prompting, refused } from "./MiniPasskey.ts";
import { macTrust } from "./MiniTrust.ts";
import type { Prepared } from "./Preparation.ts";
import { access } from "./ProjectFile.ts";
import { restartLine, restartPrompt } from "./RestartPrompt.ts";
import { roomRestarts } from "./RoomRestarts.ts";

/** Takes the restart line of the running `kalfa up`, and gives its prompts the restarts that wait. */
export const restartLines = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  prepared: Prepared,
) {
  const options = yield* prompting(ledger, prepared, macTrust(ledger));
  const run = restartPrompt(options);
  const scope = yield* Effect.scope;
  return {
    /** One question to the project over a connection of its own, for any other line that needs one. */
    exchange: options.exchange,
    rooms: roomRestarts(options.ask, run, scope),
    /** Whether this line asked for a restart. The page may wait for minutes, so it runs beside the other lines. */
    take: Effect.fnUntraced(function* (line: string) {
      const name = restartLine(line);
      if (name) yield* run(name, undefined, options.say).pipe(refused, Effect.forkIn(scope));
      return !!name;
    }),
  };
});

export const restartCommand = Effect.fnUntraced(function* (name: typeof Process.Name.Type) {
  const { ledger, issuer, intent, project, human } = yield* profile();
  // The project's computer acts for nobody who could say yes here.
  if (intent._tag === "mini") {
    yield* Console.log(words.notHere);
    return yield* access();
  }
  const options = yield* prompting(ledger, { project, human, issuer }, macTrust(ledger));
  yield* restartPrompt(options)(name, undefined, options.say);
});
