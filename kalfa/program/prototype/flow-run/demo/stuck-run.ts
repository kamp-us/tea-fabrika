import type { Compiled } from "../compile.ts";
import type { Question } from "../declare.ts";

const stuckReasons = [
  "The existing --ticket flag breaks when the new --task flag is added.",
  "Both flags were supplied with different values. Which one should win?",
  "A caller passes --task with an empty value. Should an empty ticket be accepted?",
];
export const sampleReplies = [
  "Keep --ticket as an alias for --task.",
  "Reject conflicting values and accept matching aliases.",
  "Reject empty values for either alias with a clear error.",
];

interface StuckEvent {
  id: string;
  reason: string;
}
interface OpenQuestion {
  id: string;
  question: Question;
  event: StuckEvent;
}
interface Delivery {
  kind: "Human" | "Automatic";
  notes: string;
  question?: string;
}
interface Reply {
  id: string;
  action: string;
  notes: string;
}
type RunStatus = "running" | "waiting" | "stopped" | "checking";
let nextRun = 0;

/** In this demonstration, each occurrence and reply has its own identity. */
export class StuckRun {
  private readonly serial = ++nextRun;
  private status: RunStatus = "running";
  private seen = new Set<string>();
  private current: OpenQuestion | null = null;
  private last: StuckEvent | null = null;
  private firstReply: Reply | null = null;
  private deliveries: Delivery[] = [];
  private entries: string[] = [];
  private used = 0;
  private message = "Builder is working. No real programs are running.";
  private readonly edge;
  private readonly pushEdge;

  constructor(private readonly compiled: Compiled) {
    this.edge = compiled.data.edges.find(
      (edge) => edge.from === "builder" && edge.event === "stuck",
    );
    this.pushEdge = compiled.data.edges.find(
      (edge) => edge.from === "builder" && edge.event === "pushed",
    );
  }

  get snapshot() {
    return {
      status: this.status,
      current: this.current,
      last: this.last,
      firstReply: this.firstReply,
      deliveries: [...this.deliveries],
      entries: [...this.entries],
      used: this.used,
      cap: this.edge?.cap?.max ?? null,
      count: this.seen.size,
      message: this.message,
      supported: !!this.edge && !this.compiled.visible.invalid,
    };
  }

  private record(message: string) {
    this.message = message;
    this.entries.push(message);
    return this.snapshot;
  }

  stuck() {
    const n = this.seen.size;
    return this.event({
      id: `stuck-${n + 1}`,
      reason: stuckReasons[Math.min(n, stuckReasons.length - 1)]!,
    });
  }

  repeat() {
    return this.last ? this.event(this.last) : this.snapshot;
  }

  private event(event: StuckEvent) {
    if (this.seen.has(event.id))
      return this.record(`Ignored duplicate event ${event.id}. No new question or send.`);
    if (this.status !== "running" || !this.edge || this.compiled.visible.invalid)
      return this.record("No new stuck event: the builder cannot work in this state.");
    this.seen.add(event.id);
    this.last = event;
    const edge = this.edge;
    const fallback = !!edge.cap && this.used >= edge.cap.max;
    const target = fallback ? edge.cap!.exhausted : edge.target;
    if (!fallback && edge.cap) this.used++;
    this.entries.push(`${event.id} · ${event.reason}`);
    if (fallback) this.entries.push("Limit used up. Follow then.");
    if (target._tag === "end" && target.ending === "stopped") {
      this.status = "stopped";
      return this.record("Run stopped. No question opened and no fix sent.");
    }
    if (
      target._tag === "send" &&
      target.to === "builder" &&
      target.input === "fix" &&
      target.take.notes === "why"
    ) {
      this.deliveries.push({ kind: "Automatic", notes: event.reason });
      return this.record(
        "Sent the stuck reason to builder.fix automatically. Builder is working again.",
      );
    }
    if (target._tag === "hole") {
      const question = this.compiled.questions.find(
        (question) => question.id === edge.id + (fallback ? ":then" : ""),
      );
      if (question?.routes.some((route) => route.name === "fix")) {
        this.current = { id: `q-${this.serial}/${question.id}/${event.id}`, question, event };
        this.status = "waiting";
        return this.record(`Question ${this.current.id} opened. Builder is waiting.`);
      }
    }
    return this.record("This checked edge is outside this simulation.");
  }

  answer(id: string, action: string, notes: string) {
    const question = this.current;
    if (!question || id !== question.id)
      return this.record(`Rejected stale reply for ${id}. No fix sent.`);
    const route = question.question.routes.find((route) => route.name === action);
    const hop = route?.hops.at(-1);
    if (
      !route ||
      hop?.to !== "builder" ||
      hop.input !== "fix" ||
      hop.take.notes !== "notes" ||
      !notes.trim()
    ) {
      return this.record("Reply rejected: enter fix notes for the checked builder.fix route.");
    }
    this.firstReply ??= { id, action, notes };
    this.deliveries.push({ kind: "Human", notes, question: id });
    this.current = null;
    this.status = "running";
    return this.record(
      `Question ${id} closed. Builder received your notes once and is working again.`,
    );
  }

  replay() {
    const reply = this.firstReply;
    return reply ? this.answer(reply.id, reply.action, reply.notes) : this.snapshot;
  }

  push() {
    if (
      this.status !== "running" ||
      this.pushEdge?.target._tag !== "send" ||
      this.pushEdge.target.to !== "ci" ||
      this.pushEdge.target.input !== "check"
    )
      return this.record("Builder cannot push in this state.");
    this.status = "checking";
    return this.record(
      "Builder pushed head-alias-fix. Sent the head to @ci.check. The next step is CI.",
    );
  }
}
