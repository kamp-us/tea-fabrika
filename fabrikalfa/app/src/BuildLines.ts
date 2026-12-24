/** The words a person reads about builds, from the build host, from the project and from a cancel. They change here alone. */
import type { Build } from "@kalfa/ci";
import { Note, type Trouble } from "@kalfa/ci/local";
import * as Worktree from "@kalfa/git/Worktree";

/** What starts the build host. The last word is its key in `command.ts`. */
const serveBuilds = "kalfa project serve builds";
const cancelBuild = (build: string) => `kalfa project cancel build ${build}`;

/** What each trouble looks like to a person, and what to do where they can do something. */
const TROUBLES: Readonly<Record<Trouble, string>> = {
  missing: "The container tool did not start. Check that it is installed.",
  service: "The container service on this computer is not running. Kalfa keeps trying to start it.",
  image:
    "The image in ci.local.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it.",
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

/** The trouble, and what goes on by itself. The one whose own words say that already gets no second sentence. */
const troubled = (reason: Trouble, next: string) =>
  reason === "service" ? TROUBLES.service : `${TROUBLES[reason]} ${next}`;
/** A started job whose container and image are both gone. The advice for a job that has not started, to build the image, would lose its result. */
const elsewhere = (job: string) =>
  `${job} was started, but its container and its image cannot be found. Do not build the image yet: that would lose the result. The container service may be running from another data folder. Check that first, as the README says. Kalfa keeps asking by itself.`;
/** What a person does for a build that never gets a result: the check they ask for next is a new build. */
const askAgain = (build: Build.BuildId) =>
  `It is not run again. To get a result, close this check and ask for it again. To close it, run: ${cancelBuild(build)}`;

type NoteLine = { readonly state: "waiting" | "unknown"; readonly say: string };
/** Why a build does not go on, in the build host's own output and in the line of a check that waits. A new kind of note has no words until it has them here. */
export const noteLine = (build: Build.BuildId, note: Note): NoteLine =>
  Note.match(note, {
    NotStarted: ({ job, reason }): NoteLine => ({
      state: "waiting",
      say: `${job} has not started. ${troubled(reason, "It is tried again by itself.")}`,
    }),
    ResultLost: ({ job }): NoteLine => ({
      state: "unknown",
      say: `The result of ${job} is lost: its container stopped before the result was read. ${askAgain(build)}`,
    }),
    NoAnswer: ({ job, reason }): NoteLine => ({
      state: "waiting",
      say:
        reason === "image"
          ? elsewhere(job)
          : `${job} was started, and its container has not answered for a while. ${troubled(reason, "It is asked again by itself.")}`,
    }),
    NoCommand: ({ job }): NoteLine => ({
      state: "waiting",
      say: `The settings name no command for ${job}, so nothing more of this build starts. Add one to ci.local.commands, run kalfa project configure, and start the build host again. To give this build up instead, run: ${cancelBuild(build)}`,
    }),
    Killed: ({ job, signal }): NoteLine => ({
      state: "unknown",
      say: `${job} was ended by ${signal}, and nobody asked for that. It may have used too much memory. This is no result. ${askAgain(build)}`,
    }),
  });

const same = "Nothing was changed.";
const folders = Worktree.PATH.replaceAll(":", ", ");
const later = `once the build host runs. Start it with: ${serveBuilds}`;
export const lines = {
  jobsLeft: (jobs: number) =>
    jobs === 1
      ? "1 job goes on in its container. The next start reads its result."
      : `${jobs} jobs go on in their containers. The next start reads their results.`,
  gitTooOld: (found: string, needs: string) =>
    `The build host needs Git ${needs} or newer, and found Git ${found}. It looks for Git in these folders, in this order: ${folders}. Install a newer Git there and run this again.`,
  noGit: `The project's Git folder could not be read. Check that Git 2.39 or newer is in one of these folders and run this again: ${folders}.`,
  tmpTooLarge: (tmp: string, memory: string) =>
    `ci.local.tmp is ${tmp}, and it has to be below ci.local.memory, which is ${memory}. Change one of them and run this again.`,
  taken: `The build host stopped: another one took its place. Stop every other one, then run: ${serveBuilds}`,
  noFile: `The build host stopped: its file builds.db cannot be used. To try again, run: ${serveBuilds}`,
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
