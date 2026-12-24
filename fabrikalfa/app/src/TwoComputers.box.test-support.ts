// The box of the laws that change real files (ticket 4739): one temporary folder. Each change on disk has one function here, and it refuses a path
// that leads out of the box. A law once cut a path at the wrong place and renamed a folder of the person who ran it.
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/** A path that `at` made. */
export type InBox = string & { readonly InBox: true };
/** What is at a path: whether it is a link, and its real path if it leads anywhere. */
type Look = (path: string) => Promise<{ readonly link: boolean; readonly real?: string }>;

/** The real place that a change at `path` would change, or an error if that is not inside the box. `through` is for a change that follows a last link. */
export const insideOf = async (box: string, path: string, look: Look, through = false) => {
  const refuse = () => new Error(`Refused: ${path} is not inside the box of these laws.`);
  // Only the one plain spelling: `..` or `/.` after a link is another place for the system than for `join`.
  if (!isAbsolute(path) || path !== resolve(path)) throw refuse();
  // The nearest folder that is there. What is missing below it can hold no link.
  let from = through ? path : dirname(path);
  let real: string | undefined;
  for (;;) {
    const found = await look(from);
    real = found.real;
    if (real !== undefined) break;
    if (found.link || from === dirname(from)) throw refuse();
    from = dirname(from);
  }
  const place = join(real, relative(from, path));
  const way = relative(box, place);
  if (!way || way === ".." || way.startsWith("../") || isAbsolute(way)) throw refuse();
  return place;
};
const look: Look = async (path) => {
  const link = (await lstat(path).catch(() => undefined))?.isSymbolicLink() ?? false;
  const real = await realpath(path).catch(() => undefined);
  return { link, ...(real !== undefined && { real }) };
};

export const openBox = async () => {
  // With a space in its name, so a path that somebody forgot to quote shows.
  const box = await realpath(await mkdtemp(join(tmpdir(), "a box-")));
  const inside = (path: InBox, through = false) => insideOf(box, path, look, through);
  const write = async (path: InBox, text: string) => writeFile(await inside(path, true), text);
  return {
    path: box,
    at: (...names: readonly string[]) => join(box, ...names) as InBox,
    make: async (path: InBox) => {
      await mkdir(await inside(path, true), { recursive: true });
    },
    write,
    program: async (path: InBox, text: string) => {
      await write(path, text);
      await chmod(await inside(path, true), 0o755);
    },
    /** Removes what is there, if anything. Of a link only the link. */
    remove: async (path: InBox) => rm(await inside(path), { recursive: true, force: true }),
    move: async (from: InBox, to: InBox) => rename(await inside(from), await inside(to)),
    link: async (to: InBox, path: InBox) => symlink(await inside(to), await inside(path)),
    /** Removes the box itself. */
    end: () => rm(box, { recursive: true }),
  };
};
