// J8: the memory journal passes the laws every journal passes, J1 to J6, J10 and J12 of ProgramTest.test-support.ts. They run in memory on every pull request.
import { Journal } from "./index.ts";
import { suite } from "./ProgramTest.test-support.ts";

// J8. Plant: make the memory layer open the engine's plain memory store, which keeps no log, and J1 to J3 are red.
suite("memory journal", { journal: () => Journal.layerMemory });
