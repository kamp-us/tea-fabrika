import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "kalfa-sql-"));
let n = 0;
/** A fresh SQLite file path. A real file, so closing and opening again is a real restart. */
export const tempFile = (name: string) => join(dir, `${name}-${process.pid}-${n++}.db`);
