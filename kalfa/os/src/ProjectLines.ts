/** The words a person types and the lines they read about the project computer. They change here alone. */

/** The word of the commands that set up and open the project computer. */
export const computer = "project";
/** The word of the command that gives it a start file. */
export const configure = "project configure";
export const files = { start: "start.fab", settings: "kalfa.toml" } as const;
export const usage = `kalfa ${configure} ${files.start} ${files.settings} <commit> <sha256>`;

/** The project's file by the name a person gave it. The person's own keeps its folder. */
const named = (problem: string) =>
  problem.replaceAll(/(?<!~\/)\.kalfa\/kalfa\.toml/gu, files.settings);

const absent = {
  version: "this kalfa has another version of it",
  part: "this kalfa has another version of a program it runs",
  gone: "this kalfa does not have its program",
} as const;
export type Absent = keyof typeof absent;
const roomWaits = "New jobs in it and the ones started from its prompt wait. Everything else runs.";
/** Why this open holds a saved job or a room, by what of it does not read. */
export const unreadable = {
  job: "This job's record cannot be read, so it does not run. Everything else does. Start it again under a new name.",
  room: `This room's record cannot be read. ${roomWaits}`,
  message: `This room has a message that this kalfa cannot read. ${roomWaits} Start the project with the kalfa it had when that message was sent.`,
  history:
    "This room waits. One of its messages needs a program, or a version of one, that this kalfa does not have, and the record of earlier programs cannot be read. New messages here are not taken while it waits, and the jobs started from here wait too. Everything else runs. To go on, start the project with the kalfa it had when that message was sent.",
} as const;
const again = ', or give the line a new name after "as"';
/** Why a start file's program is down, and what to do, for the person who reads the start report. */
export const down = (name: string, why: Absent, inFile = true) =>
  `${name} is not running: ${absent[why]}. Go back to the earlier kalfa${
    inFile ? (why === "gone" ? "" : again) : " to run it"
  }.`;
/** A program that a line uses has ended or changed. */
export const lost =
  'A program this line uses has stopped or changed. Choose another one after "with", and give the line a new name after "as".';

export const lines = {
  usage: `Use: ${usage}`,
  noComputer: `Set up the project computer first: kalfa ${computer} init HOST BIND PORT`,
  noHistory:
    "The project's history could not be opened. Run this in your home folder, with no other kalfa running.",
  noFile: (file: string) =>
    `${file} is missing or is not private. Put it in your home folder and run: chmod 600 ${file}`,
  /** A fault in the project's own settings. */
  settings: (problem: string) => `${named(problem)} Fix the file and run: ${usage}`,
  /** A fault in the person's own settings, which no setup copies. */
  personal: (problem: string) => `${named(problem)} Fix that file and run this again.`,
  variable: (problem: string) =>
    `${named(problem)} Change or unset that variable and run this again.`,
  otherRepository: (saved: string, named: string) =>
    `This project uses ${saved}. It cannot change to ${named}.`,
  otherFile: (digest: string) =>
    `${files.settings} is not the approved file: its SHA-256 is ${digest}. Get the file of that commit, or approve this one, and run: ${usage}`,
  /** What `configure` says about each room before it saves anything. */
  openRoom: (path: string) => `${path} · open to every member`,
  followsRoom: (path: string, above: string) => `${path} · the same people as ${above}`,
  listedRoom: (path: string, lists: Readonly<Record<string, readonly string[]>>) =>
    [
      path,
      ...Object.entries(lists).map(
        ([list, who]) => `${list}: ${who.join(", ") || "only the project's own person"}`,
      ),
    ].join(" · "),
  leftOut: (path: string) =>
    `${files.settings} leaves out the room ${path}. A room cannot be removed: keep its row and empty its lists. Then run: ${usage}`,
  notNamed: (path: string) =>
    `Somebody was given a right on ${path}, which ${files.settings} cannot name. Nothing was changed. Take that right away with the kalfa that gave it, then run: kalfa ${computer} serve`,
  noPlace: (path: string) =>
    `The project has another entry at ${path}, so this kalfa's program cannot be saved there. Nothing was changed. Go back to the kalfa you had before.`,
  noKey:
    "This computer's key may not set up the project. It is not a member's key, or it was removed. Run this on the project computer with the home folder it was set up in.",
  noGit:
    "The project's Git folder could not be made. Install Git 2.38 or newer and run this again.",
  notSaved: `The project's setup could not be saved. Run it again: ${usage}`,
  unfinished: `The project's setup is not finished. Run: ${usage}`,
  /** Beside a finished setup. A cut one and a copy changed by hand look the same. */
  otherCopy: (commit: string) =>
    `The project's files are not the approved ones: a new setup stopped halfway, or somebody changed a copy. The approved commit is ${commit}. Run: ${usage}`,
  noPrograms:
    "This kalfa holds no programs for the start file. Use the one that was built with them.",
  notLoaded: "The programs in this kalfa do not load. Install this kalfa again.",
  notStarted: `The start file could not be started. Run kalfa ${computer} serve again.`,
} as const;
