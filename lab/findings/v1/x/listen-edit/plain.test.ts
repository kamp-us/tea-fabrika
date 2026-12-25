/** The change alone: from a build that already listens (`plain/`, the same Brief) to the build with `edit`. */
import { startChecks } from "../../study/notes/tester/checks.ts";
import { editChecks } from "../split-notes/checks.ts";
import { open as c2 } from "./c2/open.ts";
import { open as plainC2 } from "./plain/c2/open.ts";
import { open as plainRival } from "./plain/rival/open.ts";
import { open as rival } from "./rival/open.ts";

startChecks("candidate 2 that listens, before edit", plainC2);
startChecks("the rival that listens, before edit", plainRival);
editChecks("candidate 2, both builds listen", plainC2, c2);
editChecks("the rival, both builds listen", plainRival, rival);
