/**
 * Reading a setting group's files and resolving its settings from them: the steps a start and each later change to a file share, so the two cannot drift. A file is read, its minimum version checked (the repo's), and checked whole; then each setting takes the first source that holds it, by precedence, with its origin kept.
 */
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import { Array as Arr, Config, ConfigProvider, Effect, Option, Schema, SemVer } from "effect";
import * as Rec from "effect/Record";

import type * as Setting from "../Declaration.ts";
import { Origin, type Source } from "../Sources.ts";
import * as Sources from "../Sources.ts";
import { check, places, type Reader, refused, version } from "./check.ts";
import { at, locate } from "./document.ts";
import { stop, unread } from "./error.ts";
import type { Format } from "./format.ts";
import { frozen } from "./frozen.ts";
import { segments, variable } from "./names.ts";
import { empty, inFile, type Loaded, load, type Names, type Place } from "./place.ts";

/** Where a configuration file is, the name a person reads, and which file it is. The user's has no path where there is no home. */
interface Where {
  readonly path: string | undefined;
  readonly name: string;
  readonly file: Setting.File;
}

/** A source that knows where it stands, as a person is told: the place of a value it holds. Kept beside `Source`, which is public and names a file by text only. */
interface Placed extends Source {
  readonly place: (origin: Origin) => Diagnostic.Place | undefined;
  /** For a repo file: the folder that holds its `.<app>/`, `fabrikalfa/app/`, or an empty text at the root. None for every other source. */
  readonly folder?: string;
}

/** What a start and each later change share: the group, how its files are read, and the sources that are not files. The repo has one file in each folder from its root down to the folder the program ran in, the root's first. */
export interface Setup {
  readonly group: Reader;
  readonly format: Format;
  readonly provider: ConfigProvider.ConfigProvider;
  readonly flags: Readonly<Record<string, Option.Option<string> | undefined>>;
  readonly places: { readonly repo: ReadonlyArray<Place>; readonly user: Where };
  readonly names: Names;
  /** The version of the running app. */
  readonly version: string;
  /** The sentence that ends a refusal: `<app> did not start.` at the start, `<app> keeps the last good values.` for a change. */
  readonly closing: string;
}

/** The files as they were last taken (the repo's, root first, and the user's), and every setting resolved from them. */
export interface Held {
  readonly repo: ReadonlyArray<Loaded>;
  readonly user: Loaded;
  readonly settled: ReadonlyArray<Settled>;
}

/** One setting's value, frozen, and where it came from. */
export interface Settled {
  readonly setting: Setting.Any;
  readonly value: unknown;
  readonly origin: Origin;
}

/** Fails when the repo configuration asks for a newer app than the one running. */
const supported = Effect.fnUntraced(function* (setup: Setup, repo: Loaded) {
  const { app } = setup.group;
  const { closing } = setup;
  const minimum = yield* Effect.fromResult(version(app, repo, closing));

  if (Option.isNone(minimum)) {
    return;
  }

  const { version: asked, place } = minimum.value;

  // The running version is the program's own argument, so no person who edits a file can fix it: a bad one stops the program, and its text is not said.
  const running = yield* Schema.decodeUnknownEffect(Schema.SemVerFromString)(setup.version).pipe(
    Effect.catch(() =>
      Effect.die(
        new Error(
          "The running app's version is not a version, as 1.2.3: pass one to SettingGroup.layer.",
        ),
      ),
    ),
  );

  if (SemVer.isGreaterThan(asked, running)) {
    return yield* stop(
      app,
      "version",
      `this repo needs ${app} ${SemVer.format(asked)} or newer. You have ${SemVer.format(running)}.`,
      place,
      undefined,
      closing,
    );
  }
});

/** A file's source with the place of a value it holds: its file's kind, name and the value's line. A line of 0 is no line. */
const inFiles = (file: Setting.File, source: Source, folder?: string): Placed => ({
  ...source,
  ...(folder === undefined ? {} : { folder }),
  place: (origin) =>
    Origin.matchOrElse(
      origin,
      { file: ({ file: name, line }) => inFile(file, name, line > 0 ? line : undefined) },
      () => undefined,
    ),
});

/** A text read as a variable's text is: one value, answered at every path the schema asks about. */
export const textSource = (text: string) =>
  ConfigProvider.make(() => Effect.succeed(ConfigProvider.makeValue(text)));

/** The first source that holds the setting. */
const holder = (setup: Setup, s: Setting.Any, sources: ReadonlyArray<Placed>) =>
  Effect.findFirst(sources, (source) =>
    source.provider.load(segments(s.name)).pipe(
      Effect.map((node) => node !== undefined),
      Effect.mapError((cause) =>
        unread(setup.group.app, cause, {
          subject: s.name,
          place: Diagnostic.Place.cases.environment.make({
            name: variable(setup.group.app, s.name),
          }),
          closing: setup.closing,
        }),
      ),
    ),
  );

/** A file as a source of values: the file as read, and the source that knows where each value stands. */
interface Filed {
  readonly file: Setting.File;
  readonly loaded: Loaded;
  readonly source: Placed;
}

/** Every file in the order a joined list takes them: the user's, then the repo's from its root down. The repo's own files, nearest first, are the order a value is looked for in. */
interface Files {
  readonly user: Filed;
  readonly repo: ReadonlyArray<Filed>;
}

/** The folder a repo file's values are written from: its name from the repo's root less the app's own `.<app>/<app>.<extension>`, so `fabrikalfa/app/` or nothing at the root. */
const folderOf = (names: Names, loaded: Loaded): string =>
  loaded.name.slice(0, loaded.name.length - names.repo.length);

const filed = (names: Names, file: Setting.File, loaded: Loaded): Filed => ({
  file,
  loaded,
  source: inFiles(
    file,
    {
      ...Sources.file(loaded.name, loaded.document),
      // A list written as `[[name]]` blocks has no span of its own: it starts at its first block's header.
      origin: (path) =>
        Origin.cases.file.make({ file: loaded.name, line: locate(loaded.document, path) ?? 0 }),
    },
    file === "repo" ? folderOf(names, loaded) : undefined,
  ),
});

/** The files that hold a joined setting, the user's first, then the root's, then each nearer file's. */
const holding = (s: Setting.Any, files: Files): ReadonlyArray<Filed> =>
  [files.user, ...files.repo].filter(
    (each) => at(each.loaded.document.value, segments(s.name)) !== undefined,
  );

/** A setting's value as one source holds it: decoded from that source alone, and a refusal placed where that source says. */
const decodeFrom = (setup: Setup, s: Setting.Any, source: Placed) => {
  const origin = source.origin(segments(s.name));
  const place = source.place(origin);

  return Config.schema(s.schema, segments(s.name))
    .parse(source.provider)
    .pipe(
      Effect.mapError((error) =>
        error.cause instanceof Schema.SchemaError
          ? refused(setup.group.app, s, place, error.cause.issue, setup.closing)
          : unread(setup.group.app, error.cause, {
              subject: s.name,
              ...(place === undefined ? {} : { place }),
              closing: setup.closing,
            }),
      ),
    );
};

/** A value from a repo file, counted from the repo's root by the setting's own rebase. Any other source's value, and a setting that is not relative, stay as written. */
const counted = (s: Setting.Any, source: Placed, value: unknown): unknown =>
  Option.match(s.relative, {
    onNone: () => value,
    onSome: (rebase) => (source.folder === undefined ? value : rebase(value, source.folder)),
  });

/** A value's type checked again, after a rebase made it a new value: a refusal is placed where the source says. */
const rechecked = (setup: Setup, s: Setting.Any, source: Placed, value: unknown) =>
  Schema.decodeUnknownEffect(Schema.toType(s.schema))(value).pipe(
    Effect.mapError((error) =>
      refused(
        setup.group.app,
        s,
        source.place(source.origin(segments(s.name))),
        error.issue,
        setup.closing,
      ),
    ),
  );

/**
 * A joined list: each file that holds it is decoded alone, as the setting's schema reads it (an array, or whatever text the schema takes), counted from the root if the setting is relative, the lists are put together, the user's first, then the root's, then each nearer file's, and the whole list is checked against what the schema holds of a list. Its origin and place are the nearest file that holds it, so a fault of the whole list is placed there. None when no file holds it.
 */
const joined = Effect.fnUntraced(function* (setup: Setup, s: Setting.Any, files: Files) {
  const found = holding(s, files);
  const nearest = Arr.last(found);

  if (Option.isNone(nearest)) {
    return Option.none<{ readonly value: unknown; readonly origin: Origin }>();
  }

  const lists = yield* Effect.forEach(
    found,
    (each) =>
      Effect.map(decodeFrom(setup, s, each.source), (list) => counted(s, each.source, list)),
    { concurrency: 1 },
  );

  // Only a cast schema lies about being a list: the program's author made that, and no user can fix it.
  if (!lists.every(Arr.isArray)) {
    return yield* Effect.die(
      new Error(
        `Settings cannot be declared: ${s.name} is joined, and its schema gives a value that is not a list.`,
      ),
    );
  }

  const origin = nearest.value.source.origin(segments(s.name));

  const value = yield* Schema.decodeUnknownEffect(Schema.toType(s.schema))(lists.flat()).pipe(
    Effect.mapError((error) =>
      refused(setup.group.app, s, nearest.value.source.place(origin), error.issue, setup.closing),
    ),
  );

  return Option.some({ value, origin });
});

/** One setting's value and where it came from: the first source that holds it, else its default. */
const resolve = Effect.fnUntraced(function* (setup: Setup, s: Setting.Any, files: Files) {
  const { app } = setup.group;
  const { closing, names } = setup;
  const name = variable(app, s.name);
  // Only the record's own keys count: a setting named `constructor` has no flag unless the record holds one.
  const given = Option.getOrUndefined(Rec.get(setup.flags, s.name)) ?? Option.none();

  // A file-only setting has no flag: a value can reach here only from a record the program built by hand.
  if (s.fileOnly && Option.isSome(given)) {
    return yield* stop(
      app,
      "scope",
      `--${s.name}: ${s.name} may be set only in ${places(app, s, names)}.`,
      Diagnostic.Place.cases.flag.make({ name: `--${s.name}` }),
      undefined,
      closing,
    );
  }

  // A flag's text is read as a variable's is: one value, answered at every path the schema asks about.
  const flag = Option.map(given, (text): Placed => ({
    provider: textSource(text),
    origin: () => Origin.cases.flag.make({ name: `--${s.name}` }),
    place: () => Diagnostic.Place.cases.flag.make({ name: `--${s.name}` }),
  }));

  // An environment variable reads at its own name, so the origin names what was read.
  const env: Placed = {
    provider: setup.provider.pipe(ConfigProvider.mapInput(() => [name])),
    origin: () => Origin.cases.env.make({ name }),
    place: () => Diagnostic.Place.cases.environment.make({ name }),
  };

  // A file-only setting is never read from the environment: a variable that names it stops the start here, so the read below finds none. The check asks the source the read would ask, so it sees what the read would have taken, and it never decodes the text.
  if (s.fileOnly) {
    const named = yield* holder(setup, s, [env]);

    if (Option.isSome(named)) {
      return yield* stop(
        app,
        "scope",
        `${name}: ${s.name} may be set only in ${places(app, s, names)}.`,
        Diagnostic.Place.cases.environment.make({ name }),
        undefined,
        closing,
      );
    }
  }

  // A flag or a variable sets a setting whole, a joined list included. Otherwise the nearest repo file that holds the setting wins, then the user's; a joined list is every file's.
  const set = yield* holder(setup, s, [...Option.toArray(flag), env]);

  if (Option.isNone(set) && s.joined) {
    const together = yield* joined(setup, s, files);

    if (Option.isSome(together)) {
      return together.value;
    }
  }

  const first =
    Option.isSome(set) || s.joined
      ? set
      : yield* holder(setup, s, [
          ...files.repo.toReversed().map(({ source }) => source),
          files.user.source,
        ]);

  if (Option.isNone(first)) {
    if (Option.isNone(s.default)) {
      return yield* stop(
        app,
        "missing",
        `${s.name} is required, and nothing sets it. Set it in ${places(app, s, names)}.`,
        // Nothing set it, so the place says where the fix goes: the first file it may be set in, with no line.
        inFile(s.files[0], names[s.files[0]]),
        undefined,
        closing,
      );
    }

    return { value: s.default.value, origin: Origin.cases.default.make({}) };
  }

  const origin = first.value.origin(segments(s.name));

  // The value is decoded from the source that holds it and no other: a table that source holds comes whole, and a key it leaves out is not filled from a weaker one.
  const decoded = yield* decodeFrom(setup, s, first.value);
  // A relative setting's value from a repo file is counted from the root, and what that makes is checked as a value of its type.
  const rebased = counted(s, first.value, decoded);
  const value =
    Option.isSome(s.relative) && first.value.folder !== undefined
      ? yield* rechecked(setup, s, first.value, rebased)
      : decoded;

  return { value, origin };
});

/** Reads one repo file, checks its minimum version, then checks it whole. */
export const readRepoFile = Effect.fnUntraced(function* (setup: Setup, place: Place) {
  const repo = yield* load(setup.group.app, setup.format, place, setup.closing);

  yield* supported(setup, repo);
  yield* check(setup.group, "repo", repo, setup.names, { closing: setup.closing });

  return repo;
});

/** Reads every repo file, the root's first, and checks each as `readRepoFile` does. The first fault stops the read. */
export const readRepo = (setup: Setup) =>
  Effect.forEach(setup.places.repo, (place) => readRepoFile(setup, place), { concurrency: 1 });

/** Reads the user configuration and checks it whole. No home means no user configuration, so there is no file to read. */
export const readUser = Effect.fnUntraced(function* (setup: Setup) {
  const { path, name, file } = setup.places.user;

  const found: Loaded =
    path === undefined
      ? { name, document: empty }
      : yield* load(setup.group.app, setup.format, { path, name, file }, setup.closing);

  yield* check(setup.group, "user", found, setup.names, { closing: setup.closing });

  return found;
});

/** Resolves every setting, in the group's order, from the files as they are. */
export const settle = Effect.fnUntraced(function* (
  setup: Setup,
  repo: ReadonlyArray<Loaded>,
  user: Loaded,
) {
  const files: Files = {
    repo: repo.map((loaded) => filed(setup.names, "repo", loaded)),
    user: filed(setup.names, "user", user),
  };

  // One at a time, in the group's order: the first fault is the one that is reported.
  return yield* Effect.forEach(
    setup.group.settings,
    (setting) =>
      Effect.gen(function* () {
        const resolved = yield* resolve(setup, setting, files);
        // What a reader gets is a frozen copy: no write to it reaches another reader, another start or the declaration's default.
        const value = frozen(resolved.value);

        // Only a schema cast to lie about its type decodes anything but plain data: the program's author made that, and no user can fix it.
        if (Option.isNone(value)) {
          return yield* Effect.die(
            new Error(
              `Settings cannot be declared: ${setting.name}'s schema gives a value that is not plain data. Only a cast schema can do that.`,
            ),
          );
        }

        return { setting, value: value.value, origin: resolved.origin } satisfies Settled;
      }),
    { concurrency: 1 },
  );
});
