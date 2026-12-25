import { open as before } from "../../study/notes/rival/open.ts";
import { startChecks } from "../../study/notes/tester/checks.ts";
import { editChecks } from "../split-notes/checks.ts";
import { open as after } from "./rival/open.ts";

editChecks("the rival that listens", before, after);
startChecks("the rival that listens", after);
