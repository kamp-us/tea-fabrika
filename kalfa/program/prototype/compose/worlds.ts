// PROTOTYPE, throwaway, never merged. The programs each scenario's lines can use, by the name the line says. A name is
// local to the person writing lines, the way a shell's PATH is: installing two programs under one name is refused, and
// the second gets another local name.
import { readFileSync } from "node:fs";
import type { Schema } from "effect";
import type * as Program from "../variant-a-program.ts";
import * as A from "./friends/a.ts";
import * as B from "./friends/b.ts";
import * as V from "./friends/vocab.ts";
import { type AnswerRule, type Loaded, load, publish, type Published } from "./published.ts";

export interface Source {
  readonly pub: Published;
  readonly effectInputs?: Readonly<Record<string, Schema.Top>>;
}

const ts = (decl: unknown, by: string, version = "1.0.0"): Source => publish(decl as Program.Any, { by, version });

const c = JSON.parse(readFileSync(new URL("./friends/c.json", import.meta.url), "utf8")) as {
  programs: Array<Published>;
  v2: Array<Published>;
};
const fromC = (name: string, v2 = false): Source => ({ pub: (v2 ? c.v2 : c.programs).find((p) => p.program === name)! });

export interface Installed {
  readonly programs: ReadonlyMap<string, Loaded>;
  readonly problems: ReadonlyArray<string>;
}

/** Installs programs under local names: `as` renames one; a name taken twice is refused. */
export const install = (
  sources: ReadonlyArray<Source & { readonly as?: string }>,
  rule: AnswerRule = "listed",
  extra?: ReadonlyMap<string, Loaded>,
): Installed => {
  const programs = new Map<string, Loaded>(extra ?? []);
  const problems: Array<string> = [];
  for (const s of sources) {
    const name = s.as ?? s.pub.program;
    const taken = programs.get(name);
    if (taken) {
      problems.push(
        `install/name-taken: \`${name}\` is ${taken.pub.by}'s; install ${s.pub.by}'s under another name, such as \`${name}-${s.pub.by.split(" ")[1] ?? "2"}\``,
      );
      continue;
    }
    programs.set(name, load(s.pub, rule, s.effectInputs));
  }
  return { programs, problems };
};

export const sources = {
  one: [ts(A.Build, "friend A (npm @a/build)"), ts(A.Test, "friend A (npm @a/test)")],
  vocab: [
    ts(V.Build, "friend A (npm @a/build, vocab 1)"),
    ts(V.Linter, "friend A (npm @a/lint, vocab 1)"),
    ts(V.Review, "friend B (npm @b/review, vocab 2)"),
    ts(V.Triage, "friend B (npm @b/triage, vocab 2)"),
    ts(V.Scanner, "friend C (npm c-scan, no vocab)"),
  ],
  friends: [
    ts(A.Build, "friend A (npm @a/build)"),
    ts(A.Merge, "friend A (npm @a/merge)"),
    ts(A.Ask, "friend A (npm @a/ask)"),
    ts(B.Review, "friend B (npm @b/review)"),
    ts(B.Deploy, "friend B (npm @b/deploy)"),
    fromC("ci"),
    fromC("budget"),
    fromC("meter"),
    fromC("alert"),
  ],
  friendsV2: [
    ts(A.BuildV2, "friend A (npm @a/build)", "2.0.0"),
    ts(A.Merge, "friend A (npm @a/merge)"),
    ts(A.Ask, "friend A (npm @a/ask)"),
    ts(B.ReviewV2, "friend B (npm @b/review)", "2.0.0"),
    ts(B.Deploy, "friend B (npm @b/deploy)"),
    fromC("ci", true),
    fromC("budget"),
    fromC("meter"),
    fromC("alert"),
  ],
  flaky: fromC("flaky"),
  deployBranded: ts(B.DeployBranded, "friend B (npm @b/deploy, branded)"),
} as const;

export const worlds = {
  one: install(sources.one).programs,
  vocab: install(sources.vocab).programs,
  friends: install(sources.friends).programs,
  friendsV2: install(sources.friendsV2).programs,
};

export type World = keyof typeof worlds;
