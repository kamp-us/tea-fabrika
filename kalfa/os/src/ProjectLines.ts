/** The words a person types and the lines they read about the project computer. They change here alone. */

/** The word of the commands that set up and open the project computer. */
export const computer = "project";
/** The word of the command that gives it a start file. */
export const configure = "project configure";
export const files = { start: "start.fab", settings: "kalfa.toml" } as const;
export const usage = `kalfa ${configure} ${files.start} ${files.settings} <commit> <sha256>`;

export const lines = {
  usage: `Use: ${usage}`,
  noComputer: `Set up the project computer first: kalfa ${computer} init HOST BIND PORT`,
  noHistory:
    "The project's history could not be opened. Run this in your home folder, with no other kalfa running.",
  noFile: (file: string) =>
    `${file} is missing or is not private. Put it in your home folder and run: chmod 600 ${file}`,
  /** A settings problem names the file by the name a person gave it. */
  settings: (problem: string) =>
    `${problem.replaceAll(".kalfa/kalfa.toml", files.settings)} Fix the file and run: ${usage}`,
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
    `${files.settings} leaves out the room ${path}. A room cannot be removed: keep its row and empty its lists.`,
  notNamed: (path: string) =>
    `Somebody was given a right on ${path}, which ${files.settings} cannot name. Nothing was changed.`,
  noPlace: (path: string) =>
    `The project has another entry at ${path}, so the program cannot be saved there. Nothing was changed.`,
  noKey: "This computer's key may not set up the project.",
  noGit:
    "The project's Git folder could not be made. Install Git 2.38 or newer and run this again.",
  notSaved: `The project's setup could not be saved. Run it again: ${usage}`,
  unfinished: `The project's setup is not finished. Run: ${usage}`,
  noPrograms:
    "This kalfa holds no programs for the start file. Use the one that was built with them.",
  notLoaded: "The programs in this kalfa do not load.",
  notStarted: "The start file could not be started.",
} as const;
