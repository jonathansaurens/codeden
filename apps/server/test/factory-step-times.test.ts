import type {
  FactoryItem,
  FactoryPipelineStepTimes,
  FactoryStepTimes,
  TimedStep,
} from "@codeden/contracts";
import { asc } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/client";
import { factoryItemSteps, sessions, turns } from "../src/db/schema";
import { EventStore } from "../src/events/store";
import { fillStepSpans } from "../src/services/factory/step-spans";
import { buildItemStepTimes, buildStepTimes } from "../src/services/factory/step-times-read";

/**
 * Time per step: the items' stays in their steps, projected from a scripted sequence of
 * `factory.item.updated` events, and the report computed from them and the sessions' turns.
 */

const NOW = new Date("2026-11-14T12:00:00.000Z");
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const base: FactoryItem = {
  id: "i0",
  projectId: "p1",
  workKey: "issue:1",
  title: "Work",
  summary: "",
  source: "issue",
  area: null,
  acceptanceCriteria: [],
  score: null,
  stage: "candidate",
  type: null,
  classification: null,
  trust: "trusted",
  author: null,
  admittedBy: null,
  investigation: null,
  specApproval: null,
  issue: null,
  pr: null,
  builderSessionId: null,
  builderProvider: null,
  reviewerSessionId: null,
  reviewerProvider: null,
  reviewerNote: null,
  review: null,
  agentReview: null,
  lessonsNote: null,
  followUps: [],
  spotCheck: null,
  checks: [],
  attempts: 0,
  reason: null,
  stop: null,
  failureKind: null,
  rebuiltFrom: null,
  note: null,
  mergeSha: null,
  mergePath: null,
  revertOf: null,
  triageRequestedAt: null,
  nudges: {},
  largeChange: null,
  sessionsArchivedAt: null,
  earlierSessionIds: [],
  sessionIds: [],
  itemBudgetSince: null,
  stepSince: null,
  createdAt: ago(30 * DAY),
  updatedAt: ago(30 * DAY),
  mergedAt: null,
  finishedAt: null,
};

const found = {
  kind: "reproduction" as const,
  outcome: "reproduced" as const,
  summary: "Found",
  details: null,
  testPath: null,
  at: ago(30 * DAY),
};
const check = (name: "review" | "ci", state: "pending" | "pass" | "fail" | "skipped") => ({
  name,
  state,
  detail: null,
  escalate: false,
  at: ago(30 * DAY),
});

let database: ReturnType<typeof openDatabase>;
let events: EventStore;
/** The latest version of each scripted item. */
const items = new Map<string, FactoryItem>();

/** The item changes `ago` before now: one `factory.item.updated` event at that time. */
function change(id: string, at: number, patch: Partial<FactoryItem>): void {
  const item = { ...(items.get(id) ?? { ...base, id }), ...patch };
  items.set(id, item);
  vi.setSystemTime(new Date(NOW.getTime() - at));
  events.append([{ type: "factory.item.updated", sessionId: null, payload: { item } }]);
}

/** A session on `rootThreadId` "t", with turns as [start, end] before now (null end: running). */
function session(id: string, turnSpans: Array<[number, number | null]>): void {
  database.db
    .insert(sessions)
    .values({
      id,
      projectId: "p1",
      role: "worker",
      startedBy: { kind: "orchestrator" },
      purpose: "factory",
      workKey: "issue:1",
      scope: { projectId: "p1" },
      provider: "fake",
      autonomy: "auto",
      status: "idle",
      cwd: ".",
      rootThreadId: "t",
      createdAt: ago(30 * DAY),
      updatedAt: ago(30 * DAY),
    })
    .run();
  turnSpans.forEach(([start, end], n) => {
    database.db
      .insert(turns)
      .values({
        sessionId: id,
        id: `u${n}`,
        threadId: "t",
        status: end === null ? "running" : "completed",
        startedAt: ago(start),
        completedAt: end === null ? null : ago(end),
      })
      .run();
  });
  // A subagent's turn runs inside the main thread's: it isn't counted again.
  database.db
    .insert(turns)
    .values({
      sessionId: id,
      id: "sub",
      threadId: "child",
      status: "completed",
      startedAt: ago(40 * DAY),
      completedAt: ago(0),
    })
    .run();
}

function report(range: "7d" | "30d" | "all"): FactoryStepTimes {
  return buildStepTimes(
    { db: database.db, store: { items: () => [...items.values()] }, now: () => NOW },
    "p1",
    range,
  );
}

function step(pipeline: FactoryPipelineStepTimes | undefined, name: TimedStep) {
  const found = pipeline?.steps.find((s) => s.step === name);
  if (!found) throw new Error(`No ${name} step`);
  return found;
}

const pipeline = (r: FactoryStepTimes, type: string) => r.pipelines.find((p) => p.type === type);

/**
 * A bug that went all the way 10 days ago, with a revise round; a feature in review now, with its
 * agents' turns; a docs change waiting for CI; a feature that waited in the queue across the start
 * of the 7-day range.
 */
function script(): void {
  const t0 = 10 * DAY;
  change("bug", t0, {});
  change("bug", t0 - HOUR, { stage: "backlog", type: "bug" });
  change("bug", t0 - 2 * HOUR, { stage: "building" });
  change("bug", t0 - 2 * HOUR - MIN, { note: "working" }); // no step change
  change("bug", t0 - 3 * HOUR, { investigation: found });
  change("bug", t0 - 5 * HOUR, { stage: "verifying", checks: [check("review", "pending")] });
  change("bug", t0 - 6 * HOUR, { checks: [check("review", "fail"), check("ci", "pass")] });
  change("bug", t0 - 6.5 * HOUR, { stage: "building", attempts: 1, checks: [] });
  change("bug", t0 - 8 * HOUR, { stage: "verifying", checks: [check("review", "pending")] });
  change("bug", t0 - 9 * HOUR, { checks: [check("review", "pass"), check("ci", "pending")] });
  change("bug", t0 - 10 * HOUR, { checks: [check("review", "pass"), check("ci", "pass")] });
  change("bug", t0 - 11 * HOUR, { stage: "merged" });

  change("feature", 2 * DAY, { stage: "backlog", type: "feature" });
  change("feature", 2 * DAY - 30 * MIN, {
    stage: "building",
    builderSessionId: "builder",
    sessionIds: ["builder"],
  });
  change("feature", 2 * DAY - 2 * HOUR, { investigation: { ...found, kind: "analysis" } });
  change("feature", DAY, {
    stage: "verifying",
    reviewerSessionId: "reviewer",
    sessionIds: ["builder", "reviewer"],
  });

  change("docs", 3 * HOUR, { stage: "backlog", type: "docs" });
  change("docs", 2 * HOUR, { stage: "building" });
  change("docs", HOUR, {
    stage: "verifying",
    checks: [check("review", "skipped"), check("ci", "pending")],
  });

  change("waited", 8 * DAY, { stage: "backlog", type: "feature" });
  change("waited", 6 * DAY, { stage: "building" });
  change("waited", 6 * DAY - HOUR, { stage: "rejected" });

  // 1 h in Analyze, then a turn across the step change (15 min each side).
  session("builder", [
    [2 * DAY - 30 * MIN, 2 * DAY - 90 * MIN],
    [2 * DAY - 105 * MIN, 2 * DAY - 135 * MIN],
  ]);
  // 20 min in review a day ago, and a turn running for the last 10 minutes.
  session("reviewer", [
    [DAY, DAY - 20 * MIN],
    [10 * MIN, null],
  ]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  database = openDatabase(":memory:");
  events = new EventStore(database.db);
  items.clear();
  script();
});

afterEach(() => {
  database.close();
  vi.useRealTimers();
});

describe("factory time per step", () => {
  it("records each stay, and rebuilds the same stays from the log", () => {
    const rows = () =>
      database.db
        .select()
        .from(factoryItemSteps)
        .orderBy(asc(factoryItemSteps.id))
        .all()
        .map(({ id: _id, ...row }) => row);
    const live = rows();
    expect(live.filter((r) => r.itemId === "bug").map((r) => r.step)).toEqual([
      "intake",
      "queued",
      "reproduce",
      "implement",
      "review",
      "revise",
      "review",
      "checks",
      "merge",
      "done",
    ]);
    // The current stays are open; a stay is closed when the next one opens.
    expect(live.filter((r) => r.leftAt === null).map((r) => [r.itemId, r.step])).toEqual([
      ["bug", "done"],
      ["feature", "review"],
      ["docs", "checks"],
      ["waited", "stopped"],
    ]);
    // An upgrade fills the table from the log once; then it never runs again.
    database.db.delete(factoryItemSteps).run();
    expect(fillStepSpans(database.db)).toBe(22);
    expect(rows()).toEqual(live);
    expect(fillStepSpans(database.db)).toBe(0);
  });

  it("sums each step per item: entered and left, re-entered after a revise round", () => {
    const bug = pipeline(report("all"), "bug");
    expect(bug?.items).toBe(1);
    expect(bug?.steps.map((s) => [s.step, s.elapsed.totalMs / MIN, s.items])).toEqual([
      ["queued", 60, 1],
      ["reproduce", 60, 1],
      ["implement", 120, 1],
      // Two reviews of an hour each: one item, two hours.
      ["review", 120, 1],
      // The failed review waiting for the builder (30 min), then the revise round itself (1.5 h).
      ["revise", 120, 1],
      ["checks", 60, 1],
      ["merge", 60, 1],
    ]);
    expect(step(bug, "review").elapsed).toEqual({
      totalMs: 2 * HOUR,
      averageMs: 2 * HOUR,
      medianMs: 2 * HOUR,
    });
  });

  it("counts a step still under way until now, with its agents' turns", () => {
    const feature = pipeline(report("all"), "feature");
    expect(feature?.items).toBe(2);
    const review = step(feature, "review");
    expect(review).toMatchObject({ items: 1, current: 1 });
    expect(review.elapsed.totalMs).toBe(DAY);
    // 20 minutes a day ago, and the turn running for the last 10 minutes.
    expect(review.agent.totalMs).toBe(30 * MIN);
    expect(step(feature, "analyze").agent.totalMs).toBe(75 * MIN);
    expect(step(feature, "implement").agent.totalMs).toBe(15 * MIN);
    // Two items queued: 30 minutes and 2 days.
    expect(step(feature, "queued").elapsed).toEqual({
      totalMs: 2 * DAY + 30 * MIN,
      averageMs: DAY + 15 * MIN,
      medianMs: DAY + 15 * MIN,
    });
    // A docs change skips the review; a step nobody went through is zero.
    const docs = pipeline(report("all"), "docs");
    expect(step(docs, "review").items).toBe(0);
    expect(step(docs, "review").elapsed).toEqual({ totalMs: 0, averageMs: null, medianMs: null });
    expect(step(docs, "checks")).toMatchObject({ items: 1, current: 1 });
    expect(step(docs, "checks").elapsed.totalMs).toBe(HOUR);
  });

  it("keeps to the range, counting a stay that began before it from its start", () => {
    const week = report("7d");
    expect(week.since).toBe(ago(7 * DAY));
    // The bug finished 10 days ago.
    expect(pipeline(week, "bug")?.items).toBe(0);
    expect(step(pipeline(week, "bug"), "review").elapsed.totalMs).toBe(0);
    // Queued from 8 to 6 days ago: one day of it is in the range.
    const queued = step(pipeline(week, "feature"), "queued");
    expect(queued.items).toBe(2);
    expect(queued.elapsed.totalMs).toBe(DAY + 30 * MIN);
    expect(pipeline(report("30d"), "bug")?.items).toBe(1);
    expect(report("all").since).toBeNull();
  });

  it("breaks one item's time down by step", () => {
    const feature = items.get("feature") as FactoryItem;
    const breakdown = buildItemStepTimes(
      { db: database.db, store: { items: () => [] }, now: () => NOW },
      feature,
    );
    expect(breakdown.steps.map((s) => [s.step, s.visits, s.current, s.agentMs / MIN])).toEqual([
      ["queued", 1, false, 0],
      ["analyze", 1, false, 75],
      ["implement", 1, false, 15],
      ["review", 1, true, 30],
    ]);
  });
});
