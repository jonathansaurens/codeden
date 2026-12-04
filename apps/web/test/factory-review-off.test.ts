import { FactoryTuning, REVIEWS_OFF_HINT } from "@codeden/contracts";
import { describe, expect, it } from "vitest";
import { reviewStepOff } from "@/components/factory/meta";
import { withReviewRounds, withReviews } from "@/components/factory/review-tuning";
import { sceneAgents } from "@/components/factory-view/scene/agents";
import { inputs, prEntry, prRef, running, status, w } from "./scene-fixtures";

/** Optional agent reviews (§10.1): the diagrams' greyed-out review steps and the settings' switch. */

describe("reviewStepOff", () => {
  const on = FactoryTuning.parse({});

  it("greys out the bug and feature review steps while reviews are off", () => {
    for (const off of [{ reviews: false }, { maxReviewRounds: 0 }]) {
      const tuning = FactoryTuning.parse(off);
      for (const lane of ["bug", "feature"] as const) {
        const step = reviewStepOff("review", lane, tuning);
        expect(step?.title).toBe(REVIEWS_OFF_HINT);
        expect(step?.title).toBe("Reviews have been disabled in the settings.");
        expect(step?.hint).toMatch(/^Reviews have been disabled in the settings\. /);
        expect(step?.revise).toMatch(/still goes back to the builder/);
      }
      // The docs lane's step is its checks, and the other steps never review.
      expect(reviewStepOff("review", "docs", tuning)).toBeNull();
      expect(reviewStepOff("implement", "bug", tuning)).toBeNull();
      expect(reviewStepOff("merge", "feature", tuning)).toBeNull();
    }
  });

  it("leaves every step alone while reviews are on", () => {
    expect(reviewStepOff("review", "bug", on)).toBeNull();
    expect(reviewStepOff("review", "feature", on)).toBeNull();
  });
});

describe("the floor's review desk", () => {
  // PR #20 waits on its checks with no reviewer: the builder's session is idle beside it.
  const at = (agentReview: boolean | null) =>
    sceneAgents(
      inputs(
        status({
          tuning: FactoryTuning.parse({ reviews: agentReview !== false }),
          inProgress: [
            w("a", 1, {
              stage: "verifying",
              step: "review",
              pr: prRef(20),
              sessionId: "b1",
              activeSessionId: "b1",
              agentReview,
            }),
          ],
          pullRequests: [prEntry("a", 20, { state: "checking" })],
        }),
        new Map([["b1", { ...running(null, 1), status: "idle" as const }]]),
      ),
    ).find((a) => a.card?.item.id === "a");

  it("never shows work without a review waiting for a reviewer", () => {
    const agent = at(false);
    expect(agent).toMatchObject({ status: "blocked", blockedOn: "ci", sessionId: null });
    expect(agent?.step).toBe("watching_ci");
    // Reviewed work still waits for its reviewer to start.
    expect(at(true)).toMatchObject({ status: "blocked", blockedOn: "agent" });
  });
});

describe("the review switch and the review rounds", () => {
  const draft = { reviews: true, maxReviewRounds: 3, maxFixAttempts: 2 };

  it("turns reviews off at 0 rounds, as the switch does", () => {
    expect(withReviewRounds(draft, 0)).toEqual({ ...draft, reviews: false, maxReviewRounds: 0 });
    expect(withReviewRounds(draft, 1)).toEqual({ ...draft, maxReviewRounds: 1 });
    expect(withReviews(draft, false)).toEqual({ ...draft, reviews: false });
  });

  it("brings the default rounds back when switched on from 0", () => {
    const zero = { ...draft, reviews: false, maxReviewRounds: 0 };
    expect(withReviews(zero, true)).toEqual({ ...draft, reviews: true, maxReviewRounds: 3 });
    expect(withReviews({ ...draft, reviews: false }, true)).toEqual(draft);
  });
});
