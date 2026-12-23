/** `kalfa program restart @name`, and the same answer in fabsh, on the person's side. The project decides what is true. */
import type { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Clock, Effect, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Operation, Reply } from "./ApprovalWire.ts";
import { endings, restart as words, terminal, visible } from "./ApprovalWords.ts";
import { pageLink } from "./Opener.ts";
import { away, type Prompting } from "./PasskeyPrompt.ts";
import { type ConnectionFailed, failed } from "./ProjectFile.ts";

type Name = typeof Process.Name.Type;
const typed = /^program restart @(\S+)$/u;
const nameOf = Schema.decodeUnknownOption(Process.Name);
/** The name in a `program restart @name` line, or nothing for another line. */
export const restartLine = (line: string) => Option.getOrUndefined(nameOf(typed.exec(line)?.[1]));

/** Nobody can tell what was saved. */
export const unknown = endings(true, 0).unknown.line;

export const restartPrompt = ({
  ask: once,
  address,
  open,
  trusted,
}: Pick<Prompting, "ask" | "address" | "open" | "trusted">) => {
  /** A lost reply is asked for again: the same request always gets the same answer. */
  const ask = Effect.fnUntraced(function* (op: Operation) {
    for (let tries = 0; ; tries++) {
      const answer = yield* Effect.result(once(op));
      if (answer._tag === "Success" && answer.success._tag !== "busy") return answer.success;
      const error = answer._tag === "Success" ? failed("temporary")() : answer.failure;
      if (!away(error) || tries === 30) return yield* error;
      yield* Effect.sleep("1 second");
    }
  });
  const run = Effect.fnUntraced(function* (
    name: Name,
    offer: EntryId | undefined,
    say: (line: string) => Effect.Effect<void>,
  ) {
    const request = Program.DeliveryId.make(SecureRandom.uuidV4Unsafe());
    const asked = { _tag: "restart", request, name, ...(offer ? { offer } : {}) } as const;
    let opened: string | undefined;
    /** Says what the project answered, unless it has a page to open. */
    const told = Effect.fnUntraced(function* (reply: Reply) {
      if (reply._tag === "restartPage") return reply;
      if (reply._tag === "restarted")
        yield* say(
          reply.mine
            ? words.approved(reply.name, reply.next).line
            : words.attempt(
                reply.name,
                reply.human,
                (yield* Clock.currentTimeMillis) - reply.at,
                reply.next,
              ),
        );
      else if (reply._tag === "noRestart") yield* say(words[reply.reason](reply.name).line);
      else yield* say(reply._tag === "noPasskey" ? terminal.noPasskey : terminal.noPage);
      return undefined;
    });
    for (;;) {
      const page = yield* told(yield* ask(asked));
      if (!page) return;
      // Its browser would warn, and the passkey would not work there.
      if (trusted && !(yield* trusted)) return yield* say(terminal.nextTrust);
      const link = pageLink(page.link, yield* address);
      if (link === undefined) return yield* say(terminal.badLink);
      if (link !== opened) {
        opened = link;
        yield* say(words.found(page.name, page.offer, yield* Clock.currentTimeMillis));
        yield* say(words.approve);
        yield* say(((yield* open(link)) ? terminal.opening : terminal.open)(link, page.code));
        for (const at of page.added) yield* say(terminal.uses(at));
      }
      let now: Reply;
      do {
        yield* Effect.sleep("1 second");
        now = yield* ask({ _tag: "lookPasskey", request });
      } while (now._tag === "waiting");
      if (now._tag === "over" && !now.unknown) return yield* say(now.line);
      if (now._tag === "over") {
        // Nobody could tell what was saved. If the attempt is there now, say so, and ask for no second yes.
        const again = yield* ask(asked);
        if (again._tag === "restartPage") return yield* say(unknown);
        return void (yield* told(again));
      }
    }
  });
  return (
    name: Name,
    offer: EntryId | undefined,
    /** `refused` when this person may not restart it. fabsh then says so as its answer to the line. */
    print: (line: string, refused?: boolean) => Effect.Effect<void>,
  ): Effect.Effect<void, ConnectionFailed> => {
    // Much of a line comes from the project, so each is marked here, where none can be forgotten.
    const say = (line: string) => print(visible(line));
    return run(name, offer, say).pipe(
      Effect.catchTag("ConnectionFailed", (error) => {
        if (away(error)) return say(unknown);
        if (error.reason === "access") return print(visible(words.mayNot(name).line), true);
        return error.reason === "trust" ? say(terminal.tooOld) : Effect.fail(error);
      }),
    );
  };
};
