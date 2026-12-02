import manifest from "../package.json" with { type: "json" };

type Packaged = { readonly _tag: "packaged"; readonly revision: string; readonly version: string };
type Build = Packaged | { readonly _tag: "source"; readonly version: string };

// Rslib replaces this member in a packaged build. Node leaves it unset in source.
const packaged = (import.meta as ImportMeta & { readonly kalfaCliBuild?: Packaged }).kalfaCliBuild;

export const build: Build = packaged ?? { _tag: "source", version: manifest.version };
