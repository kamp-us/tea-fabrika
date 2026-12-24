/** The models whose store holds one record for each step and nothing else. Put it back and everything goes back with it. */
import { check, type Expected } from "./check.ts";

const alone = (part: string): Expected => ({ [part]: ["decides", "decides"] });

check("tx", "tx", alone("notes-a/log/<n>"));
check("eventlog", "eventlog", alone("journal"));
check("service", "service", alone("notes-a.jsonl"));
check("atom", "atom", alone("notes/notes-a/step/<n>"));
check("ideal", "ideal", alone("journal"));
check("reading", "reading", alone("notes-a.jsonl"));
check("atlas", "atlas", alone("journal"));
check("record, no snapshot yet", "record", alone("kalfa_record"));
check("component, no snapshot yet", "component", alone("steps"));
