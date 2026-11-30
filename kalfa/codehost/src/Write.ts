/**
 * A change to the host as a value, whose answer, failures and adapter service have their own types.
 *
 * **Details**
 *
 * Each kind of write names the adapter service it needs in its requirements (`Commits` for a host commit, `Comments` for a comment), and an adapter's layer provides the kinds it fills, so a program that writes a kind its host does not offer does not compile. The services are exported here as types only, and their values hold nothing a program can call: a program names them, and only `Writer.write` carries a write out. A write's `name` and `attributes` are known before the answer and `answered` says what a record keeps of the answer; none holds a path, a message, a text or file content, so an app can record each write from them.
 */
export { Write } from "./internal/write.ts";
export type { Attributes, Comments, Commits, Name } from "./internal/write.ts";
