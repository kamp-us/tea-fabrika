import { Change, Device } from "@kalfa/identity";
import { Effect, Result } from "effect";

import type { Link } from "./Connection.ts";
import { sign } from "./MiniMember.ts";
import type { Prepared } from "./Preparation.ts";
import { access, type ConnectionFailed, failed, trust } from "./ProjectFile.ts";
import * as words from "./RemovalWords.ts";
import { diagnostic } from "./Up.ts";

const temporary = failed("temporary");
const read = /^(?:computers|remove ([1-9]\d{0,8})( yes)?)$/u;
const told = (state: string, ...say: readonly string[]) => ({ state, say });

/**
 * `computers`, `remove <number>` and `remove <number> yes`, on the terminal of a connected laptop. Each reads the
 * project's list as it is now, so the same line again after a lost reply says how it ended. Nothing for another line.
 */
export const removing = Effect.fnUntraced(
  function* (
    line: string,
    {
      exchange,
      device,
      prepared: { project, author },
    }: {
      readonly exchange: Link["exchange"];
      readonly device: Effect.Effect<Device["Service"], ConnectionFailed>;
      readonly prepared: Prepared;
    },
  ) {
    const asked = read.exec(line);
    if (!asked) return undefined;
    const reply = yield* exchange({ _tag: "computers" });
    if (reply._tag === "failed")
      return yield* reply.reason === "unavailable" ? temporary() : access();
    if (reply._tag !== "computers") return yield* trust();
    if (asked[1] === undefined)
      return told("computers", ...reply.computers.map((each) => words.computer(each)));
    const number = Number(asked[1]);
    const target = reply.computers.find((each) => each.number === number);
    if (!target) return told("refused", words.missing(number));
    if (target.here) return told("refused", words.here);
    if (target.removed !== undefined) return told("already", words.already(number));
    if (!target.removal) return told("refused", words.notAllowed(target));
    const signer = yield* Effect.result(device);
    if (Result.isFailure(signer) || signer.success.key !== author)
      return told("refused", words.noDevice);
    const { key, agents } = target.removal;
    if (!asked[2]) return told("confirm", ...words.confirm(target, agents));
    const revoked = yield* sign(Change.Revoked.make({ project, key })).pipe(
      Effect.provideService(Device, signer.success),
    );
    const answer = yield* exchange({ _tag: "removeComputer", number, revoked }).pipe(
      Effect.catchIf(
        ({ reason }) => reason === "temporary",
        () => Effect.succeed({ _tag: "failed", reason: "unavailable" } as const),
      ),
    );
    if (answer._tag === "failed" && answer.reason !== "unavailable") return yield* access();
    if (answer._tag !== "computerRemoval") return told("waiting", words.unknown);
    // The list moved between the two requests, so the same line reads it again.
    if (answer.result === "refused") return told("waiting", words.unknown);
    return answer.result === "removed"
      ? told("removed", words.removed(number))
      : told("already", words.already(number));
  },
  Effect.catch((error) =>
    Effect.succeed(
      told(error.reason === "temporary" ? "waiting" : "refused", diagnostic(error, "the project")),
    ),
  ),
);
