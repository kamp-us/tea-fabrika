// Today's tooling. The root config's own setup, after the shared base's (a fresh HOME, no XDG folders and one seed for
// both property engines): the fabrika app's home, which the tests the root config runs read. It lives in the run folder
// main Vitest provided, so it goes when that folder does.
import { provided } from "@kalfa/quality/vitest";
import { inject } from "vitest";
import { fabrikaHome } from "./testhome.ts";

fabrikaHome(process.env, provided(inject("runFolder")));
