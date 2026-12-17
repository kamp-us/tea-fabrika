// What the laws of `secrets.routes` share (ticket 2804): routes as the table a file writes, the plan's classes (e), (f) and (g), the text of a
// settings file that holds them, and a group started on that file held in memory.
import { SettingGroup } from "@kalfa/config";
import { Array as Arr, ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";

import {
  acceptedNames,
  acceptedStoreIds,
  refusedNames,
  refusedStoreIds,
} from "./Secrets.test-support.ts";
import * as SecretsSettings from "./Settings.ts";

/** What the name laws draw once. */
type Texture = Parameters<typeof acceptedNames>[0];

/** A route as the plain data a person means: a name, a store and an item. */
interface Route {
  readonly name: string;
  readonly store: string;
  readonly item: string;
}

/** Routes as the table a file holds: each name to its store and item. */
export const toTable = (
  routes: ReadonlyArray<Route>,
): Record<string, { readonly store: string; readonly item: string }> =>
  Object.fromEntries(routes.map(({ name, store, item }) => [name, { store, item }]));

/**
 * Routes in the order a table keeps them: a name that is an array index (digits with no leading zero, below 4294967295) first, by its
 * number, then the rest as written.
 */
export const tableOrder = (routes: ReadonlyArray<Route>): ReadonlyArray<Route> =>
  Object.values(Object.fromEntries(routes.map((each) => [each.name, each])));

/** A 64-character part, the longest a name's part may be, and one character past it. */
const part = (texture: Texture, length: number): string =>
  `${Arr.getUnsafe(texture.segments, 0)}${"x".repeat(64)}`.slice(0, length);

/**
 * Routes the setting takes, the plan's (e): each accepted name, a name with a 64-character part, and 7, an array index, and 07, which is
 * none, written last, each to a store id the setting takes. The names are distinct.
 */
export const acceptedRoutes = (texture: Texture): ReadonlyArray<Route> => {
  const stores = acceptedStoreIds(texture);
  const names = [
    ...new Set([...acceptedNames(texture).map((each) => each.text), part(texture, 64), "7", "07"]),
  ];

  return names.map((name, index) => ({
    name,
    store: Arr.getUnsafe(stores, index % stores.length),
    item: `${texture.word}-${index}`,
  }));
};

/** A value for `secrets.routes` as a file's JSON form holds it, and the words a failure names it by. */
interface RoutesCase {
  readonly label: string;
  readonly value: unknown;
}

/** Tables the setting takes: (e) whole, one route of it, and the empty table. */
export const acceptedTables = (texture: Texture): ReadonlyArray<RoutesCase> => {
  const routes = acceptedRoutes(texture);

  return [
    { label: "every accepted route", value: toTable(routes) },
    { label: "one route", value: toTable(routes.slice(0, 1)) },
    { label: "no route", value: {} },
  ];
};

/**
 * Values a file can hold that the setting refuses, the plan's (f): each refused name as a key (a 65-character part among them), each refused
 * store id, an empty item, a missing item, a key past store and item, and today's list of `{ name, store, item }`.
 */
export const refusedTables = (texture: Texture): ReadonlyArray<RoutesCase> => {
  const routes = acceptedRoutes(texture);
  const [one, ...rest] = routes;
  const others = toTable(rest);
  const name = one?.name ?? "a";
  const route = { store: one?.store ?? "memory", item: one?.item ?? "item" };

  return [
    ...[...refusedNames(texture), { id: "a 65-character part", text: part(texture, 65) }].map(
      (each) => ({
        label: `a name with ${each.id}`,
        value: { [each.text]: route, ...others },
      }),
    ),
    ...refusedStoreIds(texture).map((each) => ({
      label: `a store id with ${each.id}`,
      value: { [name]: { ...route, store: each.text }, ...others },
    })),
    { label: "an empty item", value: { [name]: { ...route, item: "" }, ...others } },
    { label: "no item", value: { [name]: { store: route.store }, ...others } },
    { label: "a key past store and item", value: { [name]: { ...route, extra: "x" }, ...others } },
    { label: "today's list of routes", value: routes },
  ];
};

/** Lists of routes that hold one name twice, the plan's (g): next to itself, far apart, and to two stores. */
export const twinRoutes = (
  texture: Texture,
): ReadonlyArray<{ readonly label: string; readonly routes: ReadonlyArray<Route> }> => {
  const routes = acceptedRoutes(texture);
  const first = Arr.getUnsafe(routes, 0);
  const elsewhere = { ...first, store: "elsewhere", item: "other" };

  return [
    { label: "the same route twice, next to itself", routes: [first, first, ...routes.slice(1)] },
    { label: "a name twice, far apart", routes: [...routes, first] },
    { label: "a name to two stores", routes: [first, ...routes.slice(1), elsewhere] },
  ];
};

const quote = (value: string): string => JSON.stringify(value);

const isTable = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON value as TOML writes it inline. */
const inline = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(inline).join(", ")}]`
    : isTable(value)
      ? `{ ${Object.entries(value)
          .map(([key, each]) => `${quote(key)} = ${inline(each)}`)
          .join(", ")} }`
      : typeof value === "string"
        ? quote(value)
        : String(value);

/**
 * The text of a repo configuration file that holds `secrets.routes`: a list of routes as the `[secrets.routes]` table one line each, twins
 * kept, a table value the same way, and any other value as one `routes =` line under `[secrets]`.
 */
export const toToml = (routes: ReadonlyArray<Route> | { readonly value: unknown }): string => {
  if ("value" in routes && !isTable(routes.value)) {
    return `[secrets]\nroutes = ${inline(routes.value)}\n`;
  }

  const entries =
    "value" in routes
      ? Object.entries(isTable(routes.value) ? routes.value : {})
      : routes.map(({ name, store, item }) => [name, { store, item }] as const);

  return [
    "[secrets.routes]",
    ...entries.map(([name, each]) => `${quote(name)} = ${inline(each)}`),
    "",
  ].join("\n");
};

const group = SettingGroup.make("demo", ...SecretsSettings.all);

const FILE = "/work/.demo/demo.toml";

/** A group started on a repo file held in memory and no environment: the exit of its start, with the values or the one error. */
export const started = (toml: string) =>
  group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({
                exists: (path) => Effect.succeed(path === FILE),
                readFileString: (path) =>
                  path === FILE ? Effect.succeed(toml) : Effect.die(`no file at ${path}`),
              }),
            ),
            Path.layer,
          ),
        ),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
      ),
    ),
    Effect.exit,
  );
