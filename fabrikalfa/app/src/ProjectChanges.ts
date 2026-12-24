/** What an installed project's programs work through on its own computer: the local build host, code host and Git folder. It says which programs start. */
import { NodeServices } from "@effect/platform-node";
import * as changerequest from "@kalfa/fabrika/changerequest";
import {
  fileRefused,
  type ProjectHosts,
  type ProjectPlace,
  ProjectRefused,
  settingsRefused,
} from "@kalfa/os/command";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Console, Context, Effect, Result, String as Str } from "effect";

import { inKalfa, inPack, PACK } from "./KalfaPack.ts";
import { placeOf } from "./LocalHosts.ts";
import { ciAlone, withoutReview } from "./LocalPrograms.ts";
import { startable, targetOf } from "./LocalSettings.ts";
import { refusedHosts } from "./RefusedHosts.ts";

/** The programs that make changes and follow them, which a project may have to go without. */
const forChanges = ["changerequest", "deliver", "work/read_change_request"] as const;
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** Says that the project starts without this program, in the form `serve` says it for a script it cannot start. */
const leaveOut = (path: string, reason: string) =>
  Console.log(JSON.stringify({ state: "unloaded", program: PACK + path, reason }));
/** The programs with a job that is not over, by the path it was started from. The project runs such a job again as it opens, so it needs what the program needs. */
const withJobs = (ledger: Parameters<typeof ProcessLedger.registrationsOn>[0]) =>
  ProcessLedger.registrationsOn(ledger).pipe(
    Effect.map(
      (all) =>
        new Set(
          all.flatMap(({ holder, life }) =>
            holder && !life.stopping && !life.closing ? [holder.program] : [],
          ),
        ),
    ),
  );

type CiAlone = Extract<
  Effect.Success<ReturnType<typeof startable<unknown, never, never>>>,
  { readonly _tag: "CiAlone" }
>;
/** Why this program cannot start. A wrong setting says it in its own words, with its place and what to do. */
const without = (name: string, why: CiAlone) =>
  "wrong" in why
    ? settingsRefused(why.wrong).reason
    : `${why.lacking.what}. To use ${name}, ${why.lacking.todo}.`;
/** Refuses a project whose saved job needs what is not there. */
const keeps = (job: string, why: CiAlone) => {
  if ("wrong" in why)
    return new ProjectRefused({ reason: `${job} ${settingsRefused(why.wrong).reason}` });
  const { what, todo, inFile } = why.lacking;
  const reason = `${job} ${what}. ${Str.capitalize(todo)}.`;
  return inFile ? fileRefused(reason) : new ProjectRefused({ reason });
};

export const localHosts: ProjectHosts<ProjectPlace> = {
  admissions: [],
  install: Effect.fnUntraced(
    function* (approved, host) {
      yield* Effect.forEach(["ci", ...forChanges], inPack, { discard: true });
      const place = placeOf(approved);
      const pack = inKalfa(approved);
      const found = yield* startable(place.settings, ({ rules }) => {
        const target = targetOf(rules);
        const one = Result.getOrUndefined(target);
        // The rights are the approved rows, as they are.
        const rights = host.access?.relationships ?? [];
        return Effect.map(withoutReview(pack, { ...place, target: one }, rights), (four) => ({
          target,
          services: four.services,
        }));
      });
      const jobs = yield* withJobs(host.ledger);
      if (found._tag === "CiAlone") {
        const kept = forChanges.find((path) => jobs.has(PACK + path));
        if (kept) return yield* keeps(`There is a saved job of ${nameOf(kept)}.`, found);
        const { services } = yield* ciAlone(pack, place);
        const given = yield* services(host);
        for (const path of forChanges) yield* leaveOut(path, without(nameOf(path), found));
        return given;
      }
      const { target, services } = found.opened;
      const given = yield* services(host);
      if (Result.isSuccess(target)) return given;
      yield* leaveOut("changerequest", target.failure);
      // A writer from before the second rule goes on, and only with its services does the project open.
      return jobs.has(PACK + "changerequest")
        ? given
        : Context.omit(changerequest.Publish, changerequest.Outcome, changerequest.Outside)(given);
    },
    refusedHosts("project"),
    Effect.provide(NodeServices.layer),
  ),
};
