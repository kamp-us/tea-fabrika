/** The Fabrika pack that this kalfa holds, for what installs a project's programs. */
import { packs, type ProjectPlace, ProjectRefused } from "@kalfa/os/command";
import { Program } from "@kalfa/program";
import { Effect, Predicate, Schema } from "effect";

/** One program of the Fabrika pack in this kalfa, by its path there. */
export const inPack = (path: string) => {
  const file = packs
    .find(({ name }) => name === "fabrika")
    ?.files.find((one) => one.path === path + ".fab.ts");
  const name = path.slice(path.lastIndexOf("/") + 1);
  return file && "version" in file
    ? Effect.succeed(file)
    : Effect.fail(
        new ProjectRefused({
          reason: `The Fabrika pack in this kalfa has no ${name} program. Install a kalfa that has one.`,
        }),
      );
};

const broken = () =>
  new ProjectRefused({
    reason: "The programs in this kalfa do not load. Install this kalfa again.",
  });
/** Where a project finds the programs of this pack. */
export const PACK = "/packs/fabrika/";
/**
 * The programs this kalfa holds, to be installed like those of a mounted pack. They are the pack's own, to read what its processes have
 * saved: in a built kalfa an import here is another copy, which does not bind.
 */
export const inKalfa = ({ project, computer }: Pick<ProjectPlace, "project" | "computer">) => ({
  inspect: (folder: string, name: string) =>
    Effect.succeed({ read: { project, computer }, name: `${folder}/${name}` }),
  resolve: Effect.fnUntraced(
    function* ({ name }: { readonly name: string }) {
      const file = yield* inPack(name.slice(PACK.length));
      const module = yield* file.load;
      if (!Predicate.isObject(module)) return yield* broken();
      // Both are opaque until Program checks them.
      const declaration = Object.getOwnPropertyDescriptor(module, "declaration")?.value;
      const implementation = Object.getOwnPropertyDescriptor(module, "implementation")?.value;
      const program = yield* Effect.fromResult(
        Program.bind({ declaration, implementation }, { name }),
      );
      return {
        name,
        version: file.version,
        declaration,
        implementation,
        program,
        supervise: (options: Program.SuperviseOptions<never>) =>
          Program.supervise(program, options),
      };
    },
    Effect.mapError((error) => (Schema.is(ProjectRefused)(error) ? error : broken())),
  ),
});
