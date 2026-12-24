import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const tmpFile = () => join(mkdtempSync(join(tmpdir(), "kalfa-cluster-")), "db.sqlite");
