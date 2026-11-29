// The app's own test setup, after the shared base's (a fresh HOME, no XDG folders and one seed for both property
// engines): a fresh fabrika home for each test file, which the app's local instance and what it starts read as
// `FABRIKA_HOME`. The folder sits under the temp folder unless mkdtemp's name, with the instance's socket below it,
// would pass the 103-byte socket path limit; then under /tmp. A setup file runs before any Effect runtime, once per
// test file, so it uses Node's own modules.
import { mkdtempSync } from "node:fs"; // edge: a setup file runs before any Effect runtime
import { tmpdir } from "node:os"; // edge: a setup file runs before any Effect runtime
import { join } from "node:path"; // edge: a setup file runs before any Effect runtime

const temp = tmpdir();

const root = Buffer.byteLength(join(temp, "fh-XXXXXX", "host", "sock")) < 103 ? temp : "/tmp";

process.env.FABRIKA_HOME = mkdtempSync(join(root, "fh-"));
