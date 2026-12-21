#!/usr/bin/env node

if (import.meta.main) {
  if (process.argv[2] === "up") {
    const { up } = await import("./ProjectConnection.ts");
    up(process.argv.slice(3));
  } else {
    const { run } = await import("@kalfa/cli/bin");
    run();
  }
}
