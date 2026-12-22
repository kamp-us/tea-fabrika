import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { source } from "@kalfa/fabrika";
import { Listing, Tree } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");

it.effect(
  "P8 R1 V8 scenario: mounted pickup uses read_ticket and reserve, and settle verifies before it records",
  () =>
    Effect.gen(function* () {
      const pack = yield* buildPacks("es2022");
      const fs = yield* FileSystem.FileSystem;
      const rooms = new Map([["packs", "/packs"]]);
      const listings = new Map<string, typeof Listing.Type>();
      for (const change of pack.changes) {
        const { entry, parent } = change;
        const path = rooms.get(parent);
        if (!path) return yield* Effect.die("missing parent");
        if (entry.kind === "room") rooms.set(entry.id, path + "/" + entry.name);
        else expect(Schema.is(ProgramVersion)(entry.id)).toBe(true);
        listings.set(
          path,
          Schema.decodeUnknownSync(Listing)({
            read: {
              project: "example",
              computer: "project",
              room: parent,
              route: ["root", "packs", parent],
              readers: [{ _tag: "human", id: "a" }],
              since: 1,
            },
            entries: [...(listings.get(path)?.entries ?? []), entry],
            rooms: [],
          }),
        );
      }
      const open = (path: string) => Effect.succeed(listings.get(path)!);
      const tree = Tree.of({
        open,
        resume: (read) =>
          open(rooms.get(Schema.decodeUnknownSync(Listing.fields.read)(read).room)!),
        check: () => Effect.die("inspection attempted use"),
      });
      const root = "/packs/fabrika";
      const inspect = (path: string, name: string) =>
        pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
      for (const room of ["", "/work"]) {
        const selected = yield* inspect(root + room, "plan");
        const text = yield* fs.readFileString(
          fileURLToPath(new URL(room.slice(1) + (room ? "/" : "") + "plan.fab", source)),
        );
        expect(selected).toMatchObject({ _tag: "script", reading: { source: text, faults: [] } });
      }
      const { Script }: typeof import("@kalfa/os") = load("@kalfa/os");
      const pickup = yield* Script.prepare(pack, root + "/work", "pickup").pipe(
        Effect.provideService(Tree, tree),
      );
      expect(pickup.children.map((child) => child.registration)).toEqual([
        root + "/tickets/read_ticket",
        root + "/work/reserve",
      ]);
      expect(Object.keys(pickup.declaration.events).sort()).toEqual(["blocked", "held"]);
      expect(pickup.source).toContain("reserve --work land");
      const settle = yield* Script.prepare(pack, root + "/work", "settle").pipe(
        Effect.provideService(Tree, tree),
      );
      expect(settle.children.map((child) => child.registration)).toEqual([
        root + "/tickets/verify_landing",
        root + "/tickets/record_evidence",
      ]);
      expect(Object.keys(settle.declaration.events).sort()).toEqual([
        "closed",
        "rejected",
        "remaining",
      ]);
      const check = yield* inspect(root + "/work", "check_plan");
      expect(check).toMatchObject({
        _tag: "native",
        description: {
          name: "check_plan",
          inputs: { check: {} },
          events: { ready: {}, blocked: {} },
        },
      });
      const ci = yield* inspect(root, "ci");
      expect(ci).toMatchObject({
        _tag: "native",
        description: { name: "ci", inputs: { check: {}, observe: {} } },
      });
      const change = yield* inspect(root, "changerequest");
      const writer = yield* pack.resolve(change).pipe(Effect.provideService(Tree, tree));
      expect(writer.name).toBe(root + "/changerequest");
      expect(writer.declaration).toBe(
        load(fileURLToPath(new URL("changerequest.fab.ts", source))).declaration,
      );
      const deliver = yield* inspect(root, "deliver");
      expect(deliver).toMatchObject({
        _tag: "native",
        description: { name: "deliver", inputs: { ready: {}, observe: {} } },
      });
      const lander = yield* pack.resolve(deliver).pipe(Effect.provideService(Tree, tree));
      // The one name that may be given the queue.
      expect(lander.name).toBe(root + "/deliver");
      expect(lander.declaration).toBe(
        load(fileURLToPath(new URL("deliver.fab.ts", source))).declaration,
      );
      const actual = yield* pack.resolve(ci).pipe(Effect.provideService(Tree, tree));
      expect(actual.name).toBe(root + "/ci");
      expect(actual.version).toBe(ci.version);
      expect(actual.declaration).toBe(
        load(fileURLToPath(new URL("ci.fab.ts", source))).declaration,
      );
    }).pipe(Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
