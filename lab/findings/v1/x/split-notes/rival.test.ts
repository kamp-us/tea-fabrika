import { open as before } from "../../study/notes/rival/open.ts";
import { startChecks } from "../../study/notes/tester/checks.ts";
import { editChecks } from "./checks.ts";
import { open as after } from "./rival/open.ts";

editChecks("the rival", before, after);
startChecks("the rival with edit", after);
