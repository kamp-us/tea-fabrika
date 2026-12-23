/** The words a person types and the lines they read about the project computer. They change here alone. */
import type { Unloaded } from "./StartFile.ts";

/** The word of the commands that set up and open the project computer. */
export const computer = "project";
/** The word of the command that gives it a start file. */
export const configure = "project configure";
export const files = { start: "start.fab", settings: "kalfa.toml" } as const;
export const usage = `kalfa ${configure} ${files.start} ${files.settings} <commit> <sha256>`;

/** A word as a shell takes it: quoted when it holds a space or a special character. */
const quoted = (word: string) =>
  /^[\w./:=@%+,-]+$/u.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;

/** The project's file by the name a person gave it. The person's own keeps its folder. */
const named = (problem: string) =>
  problem.replaceAll(/(?<!~\/)\.kalfa\/kalfa\.toml/gu, files.settings);

const absent = {
  version: "this kalfa has another version of it",
  part: "this kalfa has another version of a program it runs",
  gone: "this kalfa does not have its program",
  unread: "this kalfa cannot read its saved state",
} as const;
export type Absent = keyof typeof absent;
const again = ', or give the line a new name after "as"';
/** Why a start file's program is down, and what to do, for the person who reads the start report. */
export const down = (name: string, why: Absent, inFile = true) =>
  `${name} is not running: ${absent[why]}. Go back to the earlier kalfa${
    inFile ? (why === "gone" ? "" : again) : " to run it"
  }.`;
/** A program that a line uses has ended or changed. */
export const lost =
  'A program this line uses has stopped or changed. Choose another one after "with", and give the line a new name after "as".';
/** A start line names a script. */
export const atPrompt = (program: string) => {
  const cut = program.lastIndexOf("/");
  const name = program.slice(cut + 1);
  return `${name} is a script. This kalfa starts scripts only at a prompt. Open a room, type "from ${program.slice(0, cut)} use ${name}", then ${name}.`;
};
const mend = "Correct the script, then build this kalfa again.";
const later = "This kalfa cannot start such a script. It needs a later kalfa.";
/** Why a program of a pack did not load, and what would load it. */
export const unloaded = (why: Unloaded): string => {
  switch (why._tag) {
    case "role":
      return `It names a role with "use @${why.role}". ${later}`;
    case "borrows":
      return `Its step needs "${why.operation}" from another process. ${later}`;
    case "fault":
      return `Line ${why.line}: ${why.problem} ${mend}`;
    case "text":
      return `It is not UTF-8 text. ${mend}`;
    case "calls":
      return `It uses ${why.program}, which did not load. It loads once ${why.program} does.`;
    case "circle":
      return `It uses ${why.program}, which uses it too. ${mend}`;
    case "missing":
      return `It uses ${why.program}, which its pack does not have. ${mend}`;
    case "code":
      return "Its code could not be loaded. Install this kalfa again.";
  }
};

const say = (words: readonly string[]) =>
  words.length > 1 ? `${words.slice(0, -1).join(", ")}, or ${words.at(-1)}` : words.join("");
/** What a person can type about the processes an app runs beside the project, by the app's own words for them. */
export const besideUsage = (serves: readonly string[], cancels: readonly string[]) =>
  `Use: ${say([
    ...serves.map((key) => `kalfa ${computer} serve ${key}`),
    ...cancels.map((key) => `kalfa ${computer} cancel ${key} ${key.toUpperCase()}`),
  ])}`;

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
    "The project's Git folder could not be made. Install Git 2.39 or newer and run this again.",
  /** This and `oldGit`: before anything is read, written or started. */
  gitNotRun:
    "Git could not be run on this computer. The project needs Git 2.39 or newer. Install it, then run this again. To see if it runs, use: git version",
  oldGit: (found: string, needs: string) =>
    `This computer has Git ${found}. The project needs Git ${needs} or newer. Install a newer Git, then run this again. To see which one is used, run: git version`,
  noRead:
    "The project's Git folder could not be read. Check that Git 2.39 or newer is installed and run this again.",
  /**
   * The push that makes a target branch, filled in. It never moves a branch that is there. `^0` makes Git read the
   * commit id as an id: a tag or a branch of that name would else be pushed in its place.
   */
  noBranch: (branch: string, repository: string, commit: string, git: string) => {
    const push = [`--force-with-lease=${branch}:`, git, `${commit}^0:refs/heads/${branch}`]
      .map(quoted)
      .join(" ");
    return `The project has no branch ${branch} yet, so no job can start from it or merge into it. In a full clone of ${repository} on this computer, run: git push --no-verify ${push}`;
  },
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
