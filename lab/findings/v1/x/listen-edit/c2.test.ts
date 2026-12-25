import { open as before } from "../../study/notes/c2/open.ts";
import { startChecks } from "../../study/notes/tester/checks.ts";
import { editChecks } from "../split-notes/checks.ts";
import { open as after } from "./c2/open.ts";

editChecks("candidate 2 that listens", before, after);
startChecks("candidate 2 that listens", after);
