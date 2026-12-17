/**
 * The files of the new version that the React Compiler compiles in the build beyond those a bundle reaches, named once
 * here, so a folder that moves cannot leave the filter matching nothing.
 */
import { PathFilter } from "effect";

/**
 * Every `.tsx` under `fabrika/`, from the repo's root, below no dot-named folder and no `node_modules`. Its wildcards
 * skip a name that starts with a dot, as `glob`'s did before effect 4.2.
 */
export const sourceFiles = PathFilter.select(["fabrika/**/*.tsx", "!**/node_modules/**"]);
