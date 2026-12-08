// PROTOTYPE, throwaway, never merged. The pilot's programs, by three authors who share no package:
// friend A (TypeScript): build, merge. friend B (TypeScript): review, ask. friend C (Python, JSON only): ci.
import { readFileSync } from "node:fs";
import * as A0 from "../friends/a.ts";
import { publish, type Loaded } from "../published.ts";
import { install, type Source } from "../worlds.ts";
import * as A from "./friends/a-t3.ts";
import * as B from "./friends/b-t3.ts";

const c = JSON.parse(readFileSync(new URL("../friends/c.json", import.meta.url), "utf8")) as { programs: Array<any> };
const fromC = (n: string): Source => ({ pub: c.programs.find((p) => p.program === n) });
const ts = (d: any, by: string): Source => publish(d, { by, version: "1.0.0" });

export const world = install([ts(A.Build, "friend A"), ts(A0.Merge, "friend A"), ts(A.Ask, "friend B"), ts(B.Review, "friend B"), fromC("ci")]).programs as Map<string, Loaded>;
