/**
 * Where an app's configuration files are, and how each is read: the repo's at `<repo>/.<app>/<app>.<extension>`, the user's at `$<APP>_HOME/<app>.<extension>` or else `$HOME/.<app>/<app>.<extension>`.
 */
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import { type ConfigProvider, Effect, FileSystem, Path } from "effect";
import * as Result from "effect/Result";

import type * as Setting from "../Declaration.ts";
import { stop, unread } from "./error.ts";
import type { Document, Format } from "./format.ts";

/** Where a file is read from, the name a person reads, and whether it is the repo's or the user's. */
export interface Place {
  readonly path: string;
  readonly name: string;
  readonly file: Setting.File;
}

/** A configuration file's place: `repo` for the repo file, `home` for the user file, with its line when known. */
export const inFile = (file: Setting.File, name: string, line?: number): Diagnostic.Place =>
  file === "repo"
    ? Diagnostic.Place.cases.repo.make({ path: name, ...(line === undefined ? {} : { line }) })
    : Diagnostic.Place.cases.home.make({ path: name, ...(line === undefined ? {} : { line }) });

export interface Loaded {
  readonly name: string;
  readonly document: Document;
}

export type Names = Readonly<Record<Setting.File, string>>;

/** The value of a variable in the current environment, or none. A failure to read it ends with `closing`, the start's own sentence when none is given. */
const lookup = (
  app: string,
  provider: ConfigProvider.ConfigProvider,
  name: string,
  closing?: string,
) =>
  provider.load([name]).pipe(
    Effect.map((node) => node?.value),
    Effect.mapError((cause) =>
      unread(app, cause, {
        subject: name,
        place: Diagnostic.Place.cases.environment.make({ name }),
        closing,
      }),
    ),
  );

/** The folder and the file name of an app's configuration, `.<app>` and `<app>.<extension>`: the one rule for a path and for the name a person reads. */
const parts = (app: string, format: Format) => ({
  folder: `.${app}`,
  file: `${app}.${format.extension}`,
});

/** The two files as a person reads them where no environment is read: `.<app>/<app>.<extension>` and `~/.<app>/<app>.<extension>`. */
export const shown = (app: string, format: Format): Names => {
  const { folder, file } = parts(app, format);

  return { repo: `${folder}/${file}`, user: `~/${folder}/${file}` };
};

/** The user file's name under `$<APP>_HOME`: `$DEMO_HOME/demo.toml`. */
const homeName = (app: string, format: Format): string =>
  `$${app.toUpperCase()}_HOME/${parts(app, format).file}`;

/** Every name a person reads for each file: the repo's one, the user's under `~` and under `$<APP>_HOME`. */
export const fileNames = (
  app: string,
  format: Format,
): Readonly<Record<Setting.File, ReadonlyArray<string>>> => ({
  repo: [shown(app, format).repo],
  user: [shown(app, format).user, homeName(app, format)],
});

/** Where the repo configuration is, inside the folder that holds `.<app>/`, and that `.<app>/` folder, which a set may make. */
export const repoPlace = Effect.fnUntraced(function* (app: string, format: Format, repo: string) {
  const path = yield* Path.Path;
  const { folder, file } = parts(app, format);

  return {
    path: path.join(repo, folder, file),
    name: shown(app, format).repo,
    folder: path.join(repo, folder),
    file: "repo" as const,
  };
});

/** A repo configuration file, with the `.<app>/` folder it sits in. */
interface RepoPlace extends Place {
  readonly folder: string;
}

/**
 * Where the repo configuration is in every folder from `repo` down to `here`, the root's first. The root's file is named as `repoPlace` names it, `.<app>/<app>.<extension>`, and a nested one by its folder from `repo`, as `tools/notes/.<app>/<app>.<extension>`: a name is never an absolute path. A `here` that is not `repo` or a folder inside it is the program's own mistake, so it stops the program, with a message that names neither folder.
 */
export const repoPlaces = Effect.fnUntraced(function* (
  app: string,
  format: Format,
  repo: string,
  here: string,
) {
  const path = yield* Path.Path;
  const { folder, file } = parts(app, format);
  const below = path.relative(repo, here);
  const words = below === "" ? [] : below.split(path.sep);

  if (path.isAbsolute(below) || words[0] === "..") {
    return yield* Effect.die(
      new Error(
        "The folder the program ran in is not inside the repo's folder: pass a `here` that is the repo or a folder in it.",
      ),
    );
  }

  return ["", ...words.map((_, n) => words.slice(0, n + 1).join("/"))].map((inside): RepoPlace => ({
    path: path.join(repo, inside, folder, file),
    name: inside === "" ? shown(app, format).repo : `${inside}/${shown(app, format).repo}`,
    folder: path.join(repo, inside, folder),
    file: "repo",
  }));
});

/**
 * Where the user configuration is: `$<APP>_HOME/<app>.<extension>`, else `$HOME/.<app>/<app>.<extension>`, else nowhere. With no home it has no path. Its folder is the `.<app>/` under `HOME`, which a set may make, and never the folder `$<APP>_HOME` names: a person chose that one, and a typo in it must not make a new folder. A failure to read the environment ends with `closing`, the start's own sentence when none is given.
 */
export const userPlace = Effect.fnUntraced(function* (
  app: string,
  format: Format,
  provider: ConfigProvider.ConfigProvider,
  closing?: string,
) {
  const path = yield* Path.Path;
  const moved = yield* lookup(app, provider, `${app.toUpperCase()}_HOME`, closing);
  const home = moved === undefined ? yield* lookup(app, provider, "HOME", closing) : undefined;

  const { folder, file } = parts(app, format);

  return moved !== undefined
    ? {
        path: path.join(moved, file),
        name: homeName(app, format),
        folder: undefined,
        file: "user" as const,
      }
    : {
        path: home === undefined ? undefined : path.join(home, folder, file),
        name: shown(app, format).user,
        folder: home === undefined ? undefined : path.join(home, folder),
        file: "user" as const,
      };
});

export const empty: Document = { value: {}, spans: [] };

/** Parses one file's text. Fails as `syntax` with the parser's line. The message ends with `closing`, the start's own sentence when none is given. */
export const parse = (
  app: string,
  format: Format,
  at: Pick<Place, "name" | "file">,
  text: string,
  closing?: string,
) =>
  Result.mapBoth(format.parse(text), {
    onSuccess: (document): Loaded => ({ name: at.name, document }),
    onFailure: (fault) =>
      stop(
        app,
        "syntax",
        `this is not valid ${format.name}.`,
        inFile(at.file, at.name, fault._tag === "Value" ? undefined : fault.line),
        fault.cause,
        closing,
      ),
  });

/** The text of one file. A missing file counts as empty, any other failure to read it fails as `read`. The message ends with `closing`, the start's own sentence when none is given. */
export const contents = Effect.fnUntraced(function* (app: string, place: Place, closing?: string) {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs
    .readFileString(place.path)
    .pipe(
      Effect.catchTag("PlatformError", (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed("")
          : Effect.fail(unread(app, cause, { place: inFile(place.file, place.name), closing })),
      ),
    );
});

/** Reads and parses one file. A missing file counts as empty, any other failure to read it fails as `read`. The message ends with `closing`, the start's own sentence when none is given. */
export const load = Effect.fnUntraced(function* (
  app: string,
  format: Format,
  place: Place,
  closing?: string,
) {
  const text = yield* contents(app, place, closing);

  return yield* Effect.fromResult(parse(app, format, place, text, closing));
});
