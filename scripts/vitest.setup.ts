// Today's tooling. The root config's own setup, after the shared base's (a fresh HOME, no XDG folders and one seed for
// both property engines): the fabrika app's home, which the tests the root config runs read.
import { tmpdir } from "node:os";
import { fabrikaHome } from "./testhome.ts";

fabrikaHome(process.env, tmpdir());
