/** A saved value is newer than this code knows. The step stops, nothing is saved, and the input stays pending. */
export class Newer extends Error {
  readonly _tag = "Newer";
  readonly state: string;
  readonly saved: number;
  readonly known: number;
  constructor(state: string, saved: number, known: number) {
    super(`state "${state}" was saved as version ${saved}, and this code knows up to version ${known}`);
    this.state = state;
    this.saved = saved;
    this.known = known;
  }
}

/** A saved value does not fit the schema of its version, or its version has no codec. */
export class Unreadable extends Error {
  readonly _tag = "Unreadable";
  readonly state: string;
  readonly saved: number;
  constructor(state: string, saved: number, issue: string) {
    super(`state "${state}", saved as version ${saved}, cannot be read: ${issue}`);
    this.state = state;
    this.saved = saved;
  }
}

/** Two declarations with different shapes use one name in one process. */
export class Duplicate extends Error {
  readonly _tag = "Duplicate";
  readonly state: string;
  constructor(state: string) {
    super(`two states with different shapes are named "${state}"`);
    this.state = state;
  }
}
