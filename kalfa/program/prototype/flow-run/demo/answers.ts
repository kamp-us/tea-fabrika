import type { Edge } from "../data.ts";
import type { Question, Values } from "../declare.ts";
import type { Compilation, Scenario } from "./scenarios.ts";

let runSerial = 0;

interface OpenQuestion {
  readonly id: string;
  readonly question: Question;
}

interface Snapshot {
  readonly reviewCount: number;
  readonly automaticFixes: number;
  readonly humanFixes: number;
  readonly question: OpenQuestion | null;
  readonly log: readonly string[];
  readonly invalidated: boolean;
  readonly cap: number | null;
  readonly primaryUses: number;
  readonly ended: boolean;
  readonly fallback: boolean;
  readonly supported: boolean;
}

interface Outcome {
  readonly ok: boolean;
  readonly message: string;
  readonly snapshot: Snapshot;
}

function mapFields(take: Readonly<Record<string, string>>, fields: Values): Values {
  return Object.fromEntries(Object.entries(take).map(([to, from]) => [to, fields[from]!]));
}

/** A local review simulation using the compiled review edge and the exact compiled answer route. */
export class LandingRun {
  private readonly runId = ++runSerial;
  private occurrence = 0;
  private reviewCount = 0;
  private automaticFixes = 0;
  private primaryUses = 0;
  private ended = false;
  private fallback = false;
  private humanFixes = 0;
  private question: OpenQuestion | null = null;
  private log: string[] = [];
  private invalidated = false;
  private readonly edge: Edge | undefined;
  private readonly builder: string | undefined;
  private readonly prefix: string;
  private readonly compilation: Compilation;

  constructor(_scenario: Scenario, _source: string, compilation: Compilation) {
    this.compilation = compilation;
    const child = compilation.result.data.steps.find((step) => step.program === "land");
    this.prefix = compilation.imported && child ? child.name + "/" : "";
    const data = (compilation.imported ?? compilation.result).data;
    const reviewers = data.steps.filter((step) => step.program === "review");
    const builders = data.steps.filter((step) => step.program === "build");
    this.builder = builders.length === 1 ? builders[0]?.name : undefined;
    const edges = data.edges.filter(
      (edge) => edge.from === reviewers[0]?.name && edge.event === "changes",
    );
    this.edge =
      reviewers.length === 1 && edges.length === 1 && (!compilation.imported || child)
        ? edges[0]
        : undefined;
    this.log.push("Simulation ready. No real programs started.");
  }

  private get supported(): boolean {
    const edge = this.edge;
    if (!edge || !this.builder || this.compilation.result.visible.invalid || edge.cap?.per)
      return false;
    return [edge.target, ...(edge.cap ? [edge.cap.exhausted] : [])].every(
      (target) =>
        target._tag === "end" ||
        ((target._tag === "send" || target._tag === "hole") &&
          target.to === this.builder &&
          target.input === "fix"),
    );
  }

  get snapshot(): Snapshot {
    return {
      reviewCount: this.reviewCount,
      automaticFixes: this.automaticFixes,
      humanFixes: this.humanFixes,
      question: this.question,
      log: [...this.log],
      invalidated: this.invalidated,
      cap: this.edge?.cap?.max ?? null,
      primaryUses: this.primaryUses,
      ended: this.ended,
      fallback: this.fallback,
      supported: this.supported,
    };
  }

  invalidate() {
    this.invalidated = true;
    this.question = null;
    this.log.push("Source edited. Compile again before sending input.");
  }

  review(notes = "Keep the Help label and point it to /support."): Snapshot {
    if (this.invalidated || !this.supported || !this.edge || !this.builder) {
      this.log.push(
        "Review blocked: a checked flow with one build step and one review changes edge is required.",
      );
      return this.snapshot;
    }
    if (this.ended) {
      this.log.push("Review blocked: the run has ended.");
      return this.snapshot;
    }
    if (this.question) {
      this.log.push("Review blocked: answer the open question first.");
      return this.snapshot;
    }
    const edge = this.edge;
    const exhausted = edge.cap !== null && this.primaryUses >= edge.cap.max;
    const target = exhausted ? edge.cap!.exhausted : edge.target;
    this.reviewCount++;
    this.fallback = exhausted;
    if (!exhausted) this.primaryUses++;
    const path = this.prefix + edge.id + (exhausted ? ":then" : "");
    const origin = "@" + this.prefix + edge.from;
    this.log.push(`Review ${this.reviewCount} · ${origin}: changes · "${notes}"`);
    if (exhausted) this.log.push("Limit reached · then branch");
    if (target._tag === "end") {
      this.ended = true;
      this.log.push(`Run ended · ${target.ending}!`);
    } else if (target._tag === "send") {
      this.automaticFixes++;
      const fields = mapFields(target.take, { head: "head-" + this.reviewCount, notes });
      this.log.push(
        `Automatic send → @${this.prefix}${target.to}.${target.input} ${JSON.stringify(fields)}`,
      );
    } else if (target._tag === "hole") {
      const offered = this.compilation.result.questions.find((question) => question.id === path);
      if (offered) {
        const id = `q-${this.runId}/${path}/${++this.occurrence}`;
        this.question = { id, question: offered };
        this.log.push(`Waiting · ${id}`);
      } else {
        this.log.push("No checked question found for this edge.");
      }
    }
    return this.snapshot;
  }

  answer(questionId: string, input: string, notes: string): Outcome {
    const finish = (ok: boolean, message: string): Outcome => {
      this.log.push(message);
      return { ok, message, snapshot: this.snapshot };
    };
    if (this.invalidated) return finish(false, "Rejected: the source changed. Compile again.");
    if (!this.question || questionId !== this.question.id)
      return finish(false, "Rejected: stale or already answered question ID.");
    const offered = this.question.question;
    const route = offered.routes.find((one) => one.name === input);
    if (!route) return finish(false, "Rejected: this input does not answer the open question.");
    if (typeof notes !== "string" || !notes.trim())
      return finish(false, "Rejected: notes are required.");
    const fields = Object.entries(route.fields);
    if (fields.length !== 1 || fields[0]?.[1].kind !== "text")
      return finish(false, "Rejected: this simulation requires a single text field.");
    const lastHop = route.hops.at(-1);
    if (lastHop?.to !== this.builder || lastHop?.input !== "fix")
      return finish(
        false,
        "Rejected: this route cannot deliver notes to the build program's fix input.",
      );

    let values: Values = { [fields[0]![0]]: notes };
    let prefix = "";
    for (const hop of route.hops) {
      values = mapFields(hop.take, values);
      this.log.push(`Send → @${prefix}${hop.to}.${hop.input} ${JSON.stringify(values)}`);
      prefix += hop.to + "/";
    }
    this.question = null;
    this.humanFixes++;
    return finish(true, `Accepted ${questionId}. The question is closed.`);
  }
}
