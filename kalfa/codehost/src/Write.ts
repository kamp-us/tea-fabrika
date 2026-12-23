/**
 * A change to the host as a value, whose kind gives its answer and failures their own types.
 *
 * **Details**
 *
 * A write is typed by its kind (`"commit"`, `"deleteBranch"`, `"comment"`, `"open"`, `"close"`, `"closeNote"`, `"postCheck"`, `"queue"` or `"withdraw"`), and only a writer of its kind carries it out. A host's layer gives a writer for each kind it offers, so a program that writes a kind its host does not offer does not compile. A write holds nothing a program can call or change. A write's `name` and `attributes` are known before the answer and `answered` says what a record keeps of the answer; none holds a path, a message, comment text, a check name or file content, so an app can record each write from them.
 */
export { Write } from "./internal/write.ts";
export type { Answer, Attributes, Failure, Name, Writer } from "./internal/write.ts";
