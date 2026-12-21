// V1, the settings of `@kalfa/secrets`: `secrets.routes` says which store and item each secret name points to. A route is plain data, and the
// setting refuses what could not be a route before any store is asked. V2 and V3 (ticket 2804): the routes are a table keyed by secret name, so
// the group writes an exact JSON Schema, a name cannot be written twice, and a refusal names the rule. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  Cause,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Result,
  Schema,
} from "effect";
import * as EffectJsonSchema from "effect/JsonSchema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

import { settings } from "./Fetch.test-support.ts";
import { nameTexture, refusedNames, SEED } from "./Secrets.test-support.ts";
import {
  acceptedRoutes,
  acceptedTables,
  refusedTables,
  started,
  tableOrder,
  toTable,
  toToml,
  twinRoutes,
} from "./Settings.test-support.ts";
import * as SecretsSettings from "./Settings.ts";

// The start reads a table with a key no schema names refused; by default a record drops a key its key schema refuses, so the law reads as the start.
const decoding = Schema.decodeUnknownEffect(SecretsSettings.routes.schema);

const decode = Effect.fn("decode")(function* (input: unknown) {
  return yield* Effect.exit(decoding(input, { onExcessProperty: "error" }));
});

const drawnRoutes = Arbitrary.all({ texture: nameTexture });

// V1. Plant: take the route's name as plain text (a refused name is taken); take an empty item; take a store id as plain text; give the setting
// a default other than the empty list; leave its description out; leave `routes` out of `all`; name the setting `secrets.route`. Ticket 2804: decode
// the table in sorted name order: (e)'s order breaks, red.
it.effect.prop(
  "V1 routes: secrets.routes is named so, defaults to no routes, has a description, takes the tables of (e) and reads each back as its list of routes in the order the table keeps, and refuses each value of (f): a name SecretName refuses, a store id that is no id, an empty or missing item, a key past store and item, and today's list",
  { drawn: drawnRoutes },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { routes } = SecretsSettings;

      expect(routes.name).toBe("secrets.routes");
      expect(Option.getOrUndefined(routes.default), "no routes at first").toEqual([]);
      expect(routes.description?.length ?? 0, "a description").toBeGreaterThan(0);
      expect(SecretsSettings.all, "the package's settings hold it").toContain(routes);

      const good = acceptedRoutes(drawn.texture);

      expect(good.length, "the generator reaches several routes").toBeGreaterThanOrEqual(2);

      for (const taken of [[], good, good.slice(0, 1)]) {
        const exit = yield* decode(toTable(taken));

        expect(
          Exit.isSuccess(exit)
            ? exit.value.map(({ name, store, item }) => ({ name, store, item }))
            : undefined,
          `${taken.length} routes are read back, each with its name, store and item, in the table's order`,
        ).toEqual(tableOrder(taken));
      }

      const all = yield* decode(toTable(good));
      const names = Exit.isSuccess(all) ? all.value.map((each) => each.name) : [];

      expect(names[0], "7, an array index, is read first").toBe("7");
      expect(names.at(-1), "07 is no array index and keeps its written place, last").toBe("07");

      for (const each of refusedTables(drawn.texture)) {
        expect(Exit.isFailure(yield* decode(each.value)), `${each.label} is refused`).toBe(true);
      }

      expect(Exit.isFailure(yield* decode("memory")), "a text is no table of routes").toBe(true);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

const readJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

/** The schema text read back by Effect's own JSON Schema reader, with the patterns applied, as config's laws read it. */
const editorFor = (text: string): Schema.Codec<unknown, unknown> =>
  // SAFETY: a schema read back from JSON Schema decodes JSON values to JSON values and needs no service.
  SchemaRepresentation.fromJsonSchemaDocument(
    EffectJsonSchema.fromSchemaDraft2020_12(readJson(text)),
    {
      patterns: "apply",
    },
  ) as Schema.Codec<unknown, unknown>;

const accepts = (schema: Schema.Codec<unknown, unknown>, value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(schema)(value, { onExcessProperty: "error" }));

/** Whether the setting takes a value as a file's JSON form holds it, with a key no schema names refused, as the start reads it. */
const takes = (value: unknown): boolean =>
  accepts(Schema.toCodecJson(SecretsSettings.routes.schema), value);

// V2. Plants: write SecretName's 256 cap as `isMaxLength(256)`: `jsonSchema` throws, red; as a bare filter with a hand `{ maxLength: 256 }`:
// throws, red; as `isMaxCodePoints(257)`: the setting takes (f)'s 257-character name, red; keep today's list: throws, red.
it.effect.prop(
  "V2 property: secrets.routes has an exact JSON Schema: for a group of all the settings, SettingGroup.jsonSchema is written for both files, and the editor read back from it by Effect's reader takes { secrets: { routes } } for each table of (e) and each value of (f) exactly when the setting decodes it",
  { drawn: drawnRoutes },
  ({ drawn }) =>
    Effect.sync(() => {
      const group = SettingGroup.make("demo", ...SecretsSettings.all);
      const cases = [...acceptedTables(drawn.texture), ...refusedTables(drawn.texture)];

      expect(
        acceptedTables(drawn.texture).every((each) => takes(each.value)),
        "the setting takes every table of (e)",
      ).toBe(true);
      expect(
        refusedTables(drawn.texture).some((each) => takes(each.value)),
        "and refuses every value of (f)",
      ).toBe(false);

      for (const file of ["repo", "user"] as const) {
        const written = () => SettingGroup.jsonSchema(group, file);

        expect(written, `the ${file} file's schema`).not.toThrow();

        const editor = editorFor(written());

        for (const each of cases) {
          expect(
            accepts(editor, { secrets: { routes: each.value } }),
            `${file}: ${each.label}: ${JSON.stringify(each.value)}`,
          ).toBe(takes(each.value));
        }
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** The one error of a failed start, as the fields a person reads. */
const faultFrom = (exit: Exit.Exit<unknown, SettingGroup.SettingsError>) =>
  Exit.isFailure(exit)
    ? Result.match(Cause.findError(exit.cause), {
        onFailure: () => undefined,
        onSuccess: (error) => ({ reason: error.reason, fault: error.fault }),
      })
    : undefined;

const encode = Schema.encodeUnknownResult(SecretsSettings.routes.schema);

// V3. Plants: drop the "one route for each name" check on the list the app reads: (g) encodes, red; drop the title and description of the
// routes' schema: a refused table says "names no rule", red. Fix round 1: Fetch.test-support's `settings` with default options: a bad name is
// dropped, red.
it.effect.prop(
  "V3 property: one route for each name, by shape and by name: encoding each list of (g) is refused and each list of (e) encodes to its table, a file that writes one name twice stops the start as no TOML, and a file with each value of (f) stops it invalid, saying secrets.routes is not a table of routes and never that its schema names no rule; the fetch laws' stand-in for the values refuses a bad name too",
  { drawn: drawnRoutes },
  ({ drawn }) =>
    Effect.gen(function* () {
      const good = tableOrder(acceptedRoutes(drawn.texture));
      const encoded = encode(good);

      expect(
        Result.isSuccess(encoded) ? encoded.success : undefined,
        "(e) encodes to its table",
      ).toEqual(toTable(good));

      for (const twin of twinRoutes(drawn.texture)) {
        expect(Result.isFailure(encode(twin.routes)), `(g) ${twin.label}: refused on encode`).toBe(
          true,
        );

        const fault = faultFrom(yield* started(toToml(twin.routes)));

        expect(fault?.reason, `(g) ${twin.label}, written in a file, is no TOML`).toBe("syntax");
      }

      for (const each of refusedTables(drawn.texture)) {
        const fault = faultFrom(yield* started(toToml({ value: each.value })));

        expect(fault?.reason, `(f) ${each.label} is an invalid value`).toBe("invalid");
        expect(fault?.fault, `(f) ${each.label} names the rule`).toContain(
          "secrets.routes is not a table of routes",
        );
        expect(fault?.fault, `(f) ${each.label} names a rule`).not.toContain(
          "Its schema names no rule.",
        );
      }

      // The fetch laws' stand-in for the group's values decodes as the group does, so a bad name is refused there too, never dropped.
      for (const each of refusedNames(drawn.texture)) {
        expect(
          () => settings([{ name: each.text, store: "memory", item: "x" }]),
          `the fetch laws' settings refuse a name with ${each.id}`,
        ).toThrow();
      }

      const read = yield* started(toToml(good));

      expect(
        Exit.isSuccess(read) ? read.value.routes : undefined,
        "(e) written in a file is read back",
      ).toEqual(good);
    }),
  { arbitrary: { runs: 50, seed: SEED } },
);

const laptop = SettingGroup.make("demo", ...SecretsSettings.all);

const configure = (
  user: string,
  repo = "",
  env: Record<string, string> = {},
  flags: Record<string, Option.Option<string>> = {},
) =>
  laptop.pipe(
    Effect.provide(
      SettingGroup.layer(laptop, { version: "1.0.0", repo: "/work", flags }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(FileSystem.FileSystem)(
              FileSystem.makeNoop({
                exists: () => Effect.succeed(true),
                readFileString: (path) =>
                  Effect.succeed(path === "/fixture/demo.toml" ? user : repo),
              }),
            ),
            Path.layer,
            ConfigProvider.layer(
              ConfigProvider.fromEnv({ env: { DEMO_HOME: "/fixture", ...env } }),
            ),
          ),
        ),
      ),
    ),
  );

it.effect.prop(
  "F1 private routes and file directory are accepted only in the user file by the group and its editor",
  { texture: nameTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const name = texture.word;
      const table = { [name]: { store: "file", item: name } };
      const routes = toToml({ value: table }).replace("secrets.routes", "secrets.private-routes");
      const folder = `[secrets.file]\ndir = "${name}"\n`;
      const user = routes + folder;
      for (const withRoutes of [false, true]) {
        for (const withDir of [false, true]) {
          const values = yield* configure((withRoutes ? routes : "") + (withDir ? folder : ""));
          expect(values.privateRoutes).toEqual(
            withRoutes ? [{ name, store: "file", item: name }] : [],
          );
          expect(values.dir).toBe(withDir ? name : "keys");
        }
      }
      for (const file of ["user", "repo"] as const) {
        const editor = editorFor(SettingGroup.jsonSchema(laptop, file));
        for (const secrets of [
          { "private-routes": table },
          { file: { dir: name } },
          { "private-routes": table, file: { dir: name } },
        ]) {
          expect(accepts(editor, { secrets })).toBe(file === "user");
        }
        for (const secrets of [
          { "private-routes": { [name]: { item: name } } },
          { file: { dir: "" } },
        ]) {
          expect(accepts(editor, { secrets })).toBe(false);
        }
      }
      for (const [setting, variable, text] of [
        ["secrets.private-routes", "DEMO_SECRETS_PRIVATE_ROUTES", routes],
        ["secrets.file.dir", "DEMO_SECRETS_FILE_DIR", folder],
      ] as const) {
        // Config names the unknown leaf within a record when the entire table is out of scope.
        expect((yield* Effect.flip(configure(user, text))).reason).toBe(
          setting === "secrets.private-routes" ? "unknown" : "scope",
        );
        for (const attempt of [
          configure(user, "", { [variable]: name }),
          configure(user, "", {}, { [setting]: Option.some(name) }),
        ]) {
          expect((yield* Effect.flip(attempt)).reason, setting).toBe("scope");
        }
      }
    }),
  { arbitrary: { runs: 15, seed: SEED } },
);
