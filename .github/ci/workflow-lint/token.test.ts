import { type Plant, rejects, step, stepsOf, token, tokenElsewhere } from "./wiring.test-support.ts";

// Today's CI, serving both versions. Covers token.ts: the steps that get the token (M1). Each plant
// is given to every generated valid workflow alone (wiring.test-support.ts), so an unrelated error
// cannot mask it.

const plants: Plant[] = [
  // M1: a push the merge queue already tested asks GitHub from changes' classify step alone. The
  // token is the workflow's (F3's plants hold its map), since changes' stop step needs it whole.
  [
    "M1: classify has no token",
    // SAFETY: classify in wiring.test-support.ts is `diff` with an `env` map that adds GITHUB_TOKEN.
    (w) => delete (step(w, "changes", "classify").env as Record<string, string>)["GITHUB_TOKEN"],
  ],
  [
    "M1: classify takes the token from secrets",
    // SAFETY: this plant writes GITHUB_TOKEN into classify's `env`, which `valid` writes as a string map.
    (w) =>
      ((step(w, "changes", "classify").env as Record<string, string>)["GITHUB_TOKEN"] = `\${{ secrets.GITHUB_TOKEN }}`),
  ],
  [
    "M1: the parser's pass gets the token too",
    // SAFETY: the parser pass step spreads `diff`, so it has `diff`'s `env` map of strings.
    (w) => ((step(w, "changes", "parser pass").env as Record<string, string>)["GITHUB_TOKEN"] = token),
  ],
  // M1: no test step gets the token since ticket 2496 took the time tables out, so a test job's step
  // or one in typecheck that has it is refused.
  ["M1: a next step gets the token", (w) => (step(w, "next", "install").env = { GITHUB_TOKEN: token })],
  ["M1: typecheck runs a step with the token", (w) => stepsOf(w, "typecheck").splice(-1, 0, tokenElsewhere())],
];

rejects(plants);
