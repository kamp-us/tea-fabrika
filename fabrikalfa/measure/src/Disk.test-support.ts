// A disk in memory for the one file: it holds what was written and with which mode, and each step in order.
import { Effect, FileSystem, PlatformError } from "effect";

export const disk = (start: Readonly<Record<string, string>> = {}, broken?: "write" | "rename") => {
  const files = new Map(Object.entries(start));
  const steps: Array<string> = [];
  const modes = new Map<string, number | undefined>();
  const refuse = (method: string, path: string, tag: "NotFound" | "PermissionDenied") =>
    Effect.fail(
      PlatformError.systemError({
        _tag: tag,
        module: "FileSystem",
        method,
        pathOrDescriptor: path,
      }),
    );

  const layer = FileSystem.layerNoop({
    readFileString: (path) =>
      Effect.suspend(() => {
        const text = files.get(path);
        return text === undefined
          ? refuse("readFileString", path, "NotFound")
          : Effect.succeed(text);
      }),
    makeDirectory: (path, options) =>
      Effect.sync(() => {
        steps.push(`folder ${path}`);
        modes.set(path, options?.mode);
      }),
    writeFileString: (path, text, options) =>
      Effect.suspend(() => {
        steps.push("write");
        // Half of it lands before the disk is full.
        files.set(path, broken === "write" ? text.slice(0, text.length / 2) : text);
        modes.set(path, options?.mode);
        return broken === "write"
          ? refuse("writeFileString", path, "PermissionDenied")
          : Effect.void;
      }),
    rename: (from, to) =>
      Effect.suspend(() => {
        steps.push("rename");
        const text = files.get(from);
        if (broken === "rename" || text === undefined) {
          return refuse("rename", from, "PermissionDenied");
        }
        files.set(to, text);
        modes.set(to, modes.get(from));
        files.delete(from);
        return Effect.void;
      }),
    remove: (path) =>
      Effect.sync(() => {
        files.delete(path);
      }),
  });

  return { files, steps, modes, layer };
};
