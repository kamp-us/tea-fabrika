import type { Refused } from "@kalfa/container";
/** The checked turns of this computer and the homes they run in, as one answer. `../mac.ts` gives it what it was checked with. */
import type { Ledger } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Effect, Layer } from "effect";

import { Agents } from "../Agents.ts";
import type { AgentsUnavailable } from "../ledger/history.ts";
import { type Summons, turnsOver } from "../program/host.ts";
import { type Origin, type PrivateRequest, prepareIssue } from "../program/work.ts";
import type { NoSession } from "../values.ts";
import { digestOf } from "./binding.ts";
import type { guardApart } from "./guard.ts";
import type { Finished, SessionHome } from "./homes.ts";

export const joined = Effect.fnUntraced(function* <D extends Program.Declaration, S, R>(
  book: Ledger["Service"],
  checked: Effect.Success<ReturnType<typeof guardApart<D, S>>>,
  summons: Summons<R>,
  over?: Parameters<typeof turnsOver<D, S, R>>[3],
) {
  const agents = yield* Effect.provide(Agents, yield* Layer.build(Agents.layer(checked.rows)));
  const { release, ...turns } = yield* turnsOver(book, checked.callbacks, summons, over).pipe(
    Effect.provideService(Agents, checked.protect(agents)),
  );
  const issued = Effect.fnUntraced(function* (
    origin: Origin,
    request: PrivateRequest,
    mention?: string,
  ) {
    const prepared = yield* prepareIssue(origin, request, mention);
    // The agent's own step issues a mention. After a restart that is before its process is up, so nothing here waits for that.
    const as = mention === undefined ? undefined : "queued";
    yield* checked.verify({ ...origin, reference: null }, "accept", prepared, as);
    return { reference: prepared.reference };
  }, Effect.withTracerEnabled(false));
  const issue = (origin: Origin, request: PrivateRequest) => issued(origin, request);
  /** Issues the prompt of a mention under the mention's own id. The same one again changes nothing. */
  const mention: typeof turns.mention = (id, origin, text) =>
    Effect.asVoid(issued(origin, { _tag: "prompt", text, mention: true }, id));
  /**
   * This job's home, with its session open or closed. With it closed, each `read` starts the container, tests it, reads and
   * stops it: a few seconds each. A session that closes during a `read` fails it with `Refused`: read again. `NoSession` until
   * `fill` answered, and for another caller. It does not ask who may: that is the calling program's to know.
   */
  const home = (origin: Origin): Effect.Effect<SessionHome<Refused | NoSession>, NoSession> =>
    checked
      .home(origin)
      .pipe(
        Effect.catchTag(["AgentsUnavailable", "AgentsRefused"], Effect.die),
        Effect.withTracerEnabled(false),
      );
  /** A home that is going away has no session to open again. Without this its start would fail with a reason that says less. */
  const reopen: typeof turns.reopen = (origin, reference) =>
    Effect.flatMap(digestOf(origin), (digest) =>
      checked.homes.standing(digest, turns.reopen(origin, reference)),
    ).pipe(Effect.withTracerEnabled(false));
  /**
   * The end of a job: removes its container and its files once all its work is published, and else says why they stay. It
   * closes a session that has nothing to do, so a kept job needs `reopen` before its next prompt. Right after a turn that
   * takes up to a minute, for a cost that comes late. Ask again whenever you like: a removal that was cut goes on, and a home
   * that is `lost` stays on the list, since nobody can prove what was in it. One stays for `image` while the approved image is
   * not there: the container service may run over another data folder, and the files may be in the right one. Jobs may finish
   * at the same time, but each opens a container for a moment, so limit how many do. `NoSession` for a job without a home, and
   * for another caller. Like `home`, it does not ask who may, and it tells nobody.
   */
  const finish = (origin: Origin): Effect.Effect<Finished, NoSession | AgentsUnavailable> =>
    checked.homes
      .finish(origin, release(origin))
      .pipe(Effect.catchTag("AgentsRefused", Effect.die), Effect.withTracerEnabled(false));
  /**
   * The jobs of which something may be on this computer, each as `finish` takes it. Why one stays only `finish` can say. A very
   * first start that was cut or refused before its container was ready is in it too: what it made is removed like any other home.
   */
  const kept: Effect.Effect<readonly Origin[], AgentsUnavailable> = checked.homes.kept.pipe(
    // A read asks the book to keep nothing, so there is nothing to refuse.
    Effect.catchTag("AgentsRefused", Effect.die),
    Effect.withTracerEnabled(false),
  );
  yield* checked.homes
    .goOn(checked.callbacks.failure)
    .pipe(Effect.withTracerEnabled(false), Effect.forkScoped);
  return { ...turns, reopen, issue, mention, home, finish, kept };
});
