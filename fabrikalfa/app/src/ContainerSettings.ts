/** What a person's own file says about the container service of their computer. It is one service for all that runs there. */
import { isAbsolute } from "node:path";

import { Setting } from "@kalfa/config";
import { Schema } from "effect";

const Folder = Schema.String.check(
  Schema.makeFilter((path: string) => path === "" || isAbsolute(path)),
).annotate({
  title: "an absolute path",
  description: "Write the whole path of the folder, as /Volumes/One Disk/containers.",
});
/** Where the container service keeps its data. It is about a computer and no project, so only the person's own file has it. */
export const data = Setting.make("containers.data", Folder).pipe(
  Setting.withDefault(""),
  Setting.files(["user"]),
  Setting.withDescription(
    "The data folder that a container service which is down is started over. Empty: the container tool's own default.",
  ),
);
