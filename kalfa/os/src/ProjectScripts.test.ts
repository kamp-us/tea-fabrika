// The tree that an installed project loads and checks its scripts against (ticket 4561).
import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { Directory } from "@kalfa/kernel";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { installedTree } from "./ProjectScripts.ts";
import { TreeChange } from "./TreeLedger.ts";

const word = Arbitrary.schema(Schema.Literals(["a", "b", "c"]));
/** Each new room goes under one of the rooms before it. */
const under = Arbitrary.schema(
  Schema.NonEmptyArray(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }))).check(
    Schema.isMaxLength(6),
  ),
);
const depth = { arbitrary: { runs: runsFor({ fast: 60, full: 1_000 }) } };

// S6. Plants: skip the comparison in `list`; let `resume` read without the strict decode.
it.effect.prop(
  "S6 property: the installed tree takes up a read it gave, also after a restart, and refuses one of another project, computer or room",
  { under, project: word, computer: word, other: word },
  ({ under, other, ...at }) =>
    Effect.gen(function* () {
      const rooms = new Directory();
      const paths: Array<readonly [id: string, path: string]> = [["packs", "/packs"]];
      for (const [n, pick] of under.entries()) {
        const [parent, path] = paths[pick % paths.length]!;
        const entry = { kind: "room", id: "r" + n, name: "n" + n } as const;
        yield* Effect.fromResult(rooms.apply(TreeChange.cases.added.make({ parent, entry })));
        paths.push([entry.id, path + "/" + entry.name]);
      }
      const open = (project: string, computer: string) =>
        installedTree(rooms, {
          project: ProjectId.make(project),
          computer: Process.Place.make(computer),
        });
      const tree = open(at.project, at.computer);
      const reads = yield* Effect.forEach(paths, ([, path]) => tree.open(path));
      for (const [n, listing] of reads.entries()) {
        expect(listing.read.room).toBe(paths[n]![0]);
        // Saved with a job and read again by the next `serve`.
        const saved: unknown = JSON.parse(JSON.stringify(listing.read));
        expect(yield* open(at.project, at.computer).resume(saved)).toEqual(listing);
        const refused = (tree: ReturnType<typeof open>, read: unknown) =>
          Effect.map(Effect.flip(tree.resume(read)), ({ reason }) => reason);
        if (other !== at.project)
          expect(yield* refused(open(other, at.computer), saved)).toBe("ended");
        if (other !== at.computer)
          expect(yield* refused(open(at.project, other), saved)).toBe("ended");
        // The route of one room under the id of another.
        const { read } = reads[(n + 1) % reads.length]!;
        expect(yield* refused(tree, { ...read, room: listing.read.room })).toBe("ended");
        expect(yield* refused(tree, { ...listing.read, more: 1 })).toBe("invalid");
      }
      expect((yield* Effect.flip(tree.open("/packs/nowhere"))).reason).toBe("denied");
      expect((yield* Effect.flip(tree.check("nowhere", "read"))).reason).toBe("denied");
    }),
  depth,
);
