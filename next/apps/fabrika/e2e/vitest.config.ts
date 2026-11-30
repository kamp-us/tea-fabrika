// The package's own config, for a run rooted here: L16 (resources.laws.visual.test.ts) runs its child suite as
// `vitest run --root e2e`, and Vitest looks for its config only in the root it is given. No settings of its own.
export { default } from "../vitest.config.ts";
