import { open as before } from "../../study/notes/c2/open.ts";
import { startChecks } from "../../study/notes/tester/checks.ts";
import { open as after } from "./c2/open.ts";
import { editChecks } from "./checks.ts";

editChecks("candidate 2", before, after);
startChecks("candidate 2 with edit", after);
