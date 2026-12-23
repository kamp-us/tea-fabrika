/** The words a person reads about builds, from the build host, from the project and from a cancel. They change here alone. */
import type { Build } from "@kalfa/ci";
import { Note, type Trouble } from "@kalfa/ci/local";

/** What starts the build host. The last word is its key in `command.ts`. */
const serveBuilds = "kalfa project serve builds";
const cancelBuild = (build: string) => `kalfa project cancel build ${build}`;

/** What each trouble looks like to a person, and what to do where they can do something. */
const TROUBLES: Readonly<Record<Trouble, string>> = {
  missing: "The container tool did not start. Check that it is installed.",
  service: "The container service is not running, and starting it has not worked yet.",
  image:
    "The image in ci.local.image is not on this computer, or it is another one. Build it as the README says.",
  foreign: "Something else on this computer has its container's name, so it was left alone.",
  lost: "The files of its container are gone.",
  mounted: "Its container could see more than its own files, or was on another network.",
  rights: "Its container had rights that no job may have.",
  unproven: "Nothing showed that its container is cut off from this computer.",
  rules: "The firewall of its container was not in place.",
  reachable: "Its container could still reach this computer.",
  failed: "The container tool failed or took too long, or its answer was not understood.",
  checkout: "The files of its commit could not be put into its container, or that took too long.",
};

type NoteLine = { readonly state: "waiting" | "unknown"; readonly say: string };
/** Why a build does not go on, in the build host's own output and in the line of a check that waits. A new kind of note has no words until it has them here. */
export const noteLine = (build: Build.BuildId, note: Note): NoteLine =>
  Note.match(note, {
    NotStarted: ({ job, reason }): NoteLine => ({
      state: "waiting",
      say: `${job} has not started. ${TROUBLES[reason]} It is tried again by itself.`,
    }),
    ResultLost: ({ job }): NoteLine => ({
      state: "unknown",
      say: `The result of ${job} is lost: its container stopped before the result was read. It is not run again. To close this check, run: ${cancelBuild(build)}`,
    }),
    NoAnswer: ({ job, reason }): NoteLine => ({
      state: "waiting",
      say: `${job} was started, and its container has not answered for a while. ${TROUBLES[reason]} It is asked again by itself.`,
    }),
    NoCommand: ({ job }): NoteLine => ({
      state: "waiting",
      say: `The settings name no command for ${job}, so no further job of this build starts. Add one to ci.local.commands, then run kalfa project configure and start the build host again. Or close this check, run: ${cancelBuild(build)}`,
    }),
    Killed: ({ job, signal }): NoteLine => ({
      state: "unknown",
      say: `${job} was ended by ${signal}, and nobody asked for that. It may have used too much memory. This is no result, and it is not run again. To close this check, run: ${cancelBuild(build)}`,
    }),
  });

const same = "Nothing was changed.";
const later = `once the build host runs. Start it with: ${serveBuilds}`;
export const lines = {
  jobsLeft: (jobs: number) =>
    jobs === 1
      ? "1 job goes on in its container. The next start reads its result."
      : `${jobs} jobs go on in their containers. The next start reads their results.`,
  gitTooOld: (found: string, needs: string) =>
    `The build host needs Git ${needs} or newer, and found Git ${found}. Install a newer Git and run this again.`,
  noGit:
    "The project's Git folder could not be read. Check that Git 2.39 or newer is installed and run this again.",
  tmpTooLarge: (tmp: string, memory: string) =>
    `ci.local.tmp is ${tmp}, and it has to be below ci.local.memory, which is ${memory}. Change one of them and run this again.`,
  /** It lost its file to another host, or the file is not one. */
  ended: `The build host stopped: another one took its place, or its file builds.db cannot be used. Stop every other one, then run: ${serveBuilds}`,
  canceled: (build: string) => `${build} is canceled. None of it had run.`,
  ending: (build: string) => `The build host is ending ${build}.`,
  endsLater: (build: string) => `${build} ends ${later}`,
  unknownBuild: (build: string) =>
    `The build host has no build ${build}. ${same} Copy the whole id from its line.`,
  hasEnded: (build: string) => `${build} has already ended. ${same}`,
  wasCanceled: (build: string) => `${build} is already canceled. ${same}`,
  wasAsked: (build: string, running: boolean) =>
    `${build} was asked to end before. ${same}${running ? "" : ` It ends ${later}`}`,
  noCancel: "The project's builds could not be opened, so nothing was changed. Run this again.",
} as const;
