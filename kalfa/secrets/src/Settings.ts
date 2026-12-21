/**
 * The settings `@kalfa/secrets` reads: which store and item each secret name points to.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong route stops the start with its file
 * and line. `Secrets.layer` takes only the values that passed. A route holds only public text: a name, a store's id and the item in
 * that store. The file writes the routes as a table keyed by name, so the editor's JSON Schema takes exactly what the start takes.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Schema, SchemaTransformation } from "effect";

import * as Name from "./Name.ts";

/**
 * Where one secret name points: a store, and the item that store holds it under.
 *
 * @category models
 */
export const Route = Schema.Struct({
  name: Name.SecretName,
  store: Name.StoreId,
  item: Schema.NonEmptyString,
});

/** One route as the `secrets.routes` table writes it, under its name: the store, and the item that store holds it under. */
const RouteEntry = Schema.Struct({ store: Name.StoreId, item: Schema.NonEmptyString });

// The list the app reads: one route for each name. A table never breaks it; a list built by hand and encoded can, and is refused rather than
// losing a route.
const RouteList = Schema.Array(Route).check(
  Schema.makeFilter(
    (routes: ReadonlyArray<{ readonly name: string }>) =>
      new Set(routes.map((route) => route.name)).size === routes.length,
    { expected: "one route for each name" },
  ),
);

/** The routes as the `secrets.routes` table writes them: one for each name, as a table can only hold it. */
const RouteTable = Schema.Record(Name.SecretName, RouteEntry);

/**
 * The routes of an app: in the file, a table from each secret name to its store and item, so a name has at most one route.
 *
 * **Details**
 *
 * The app reads the table as a list of routes, in the order JavaScript keeps an object's keys: a name that is an array index (digits with
 * no leading zero, below 4294967295, such as `7`) first, by its number, then the rest as written (`07` among them).
 *
 * @category models
 */
export const Routes = RouteTable.pipe(
  Schema.decodeTo(
    RouteList,
    SchemaTransformation.transform<typeof RouteList.Encoded, typeof RouteTable.Type>({
      decode: (table) => Object.entries(table).map(([name, route]) => ({ name, ...route })),
      // The list's own check took each store id as it was encoded, so `make` never refuses one here.
      encode: (routes) =>
        Object.fromEntries(
          routes.map(({ name, store, item }) => [name, { store: Name.StoreId.make(store), item }]),
        ),
    }),
  ),
).annotate({
  title: "a table of routes, one for each secret name",
  description:
    'Write each route as "<name>" = { store = "<store id>", item = "<item>" }, under the routes table.',
});

/**
 * Which secret store and item each secret name points to.
 *
 * @category settings
 */
export const routes = Setting.make("secrets.routes", Routes).pipe(
  Setting.withDefault([]),
  Setting.withDescription("Which secret store and item each secret name points to."),
);

/** Routes only a person's own settings file may supply. */
export const privateRoutes = Setting.make("secrets.private-routes", Routes).pipe(
  Setting.files(["user"]),
  Setting.fileOnly,
  Setting.withDefault([]),
  Setting.withDescription("Routes to a person's own secret stores."),
);

/** An absolute path or a folder under the application's user configuration home. */
export const dir = Setting.make("secrets.file.dir", Schema.NonEmptyString).pipe(
  Setting.files(["user"]),
  Setting.fileOnly,
  Setting.withDefault("keys"),
  Setting.withDescription(
    "Folder for owner-only files, relative to the user configuration home or absolute.",
  ),
);

/**
 * Every setting of the package, for an app to join into its own group.
 *
 * @category settings
 */
export const all = [routes, privateRoutes, dir] as const;

/**
 * The values an app's group gives for these settings, which `Secrets.layer` takes.
 *
 * @category models
 */
export type Values = Pick<SettingGroup.Values<typeof all>, "routes"> &
  Partial<Pick<SettingGroup.Values<typeof all>, "privateRoutes" | "dir">>;
