import { stageLinkPlan } from "@/services/roadmap/stage-link";

const task = {
  projectId: "p1",
  isMilestone: false,
  roadmapStageId: null as string | null,
};
const stage = { ...task, isMilestone: true };

describe("stageLinkPlan: setting the link", () => {
  it("takes a stage id for a task in a project, to be checked against the database", () => {
    expect(stageLinkPlan(task, { roadmapStageId: "s1" })).toEqual({
      setStage: "s1",
      freeSteps: false,
      checkStage: "s1",
      refusal: null,
    });
  });

  it("refuses a task that is itself a stage (no chains)", () => {
    expect(stageLinkPlan(stage, { roadmapStageId: "s1" }).refusal).toMatch(
      /stage cannot sit under/i
    );
    // ... also when the same write makes it one
    expect(
      stageLinkPlan(task, { isMilestone: true, roadmapStageId: "s1" }).refusal
    ).toMatch(/stage cannot sit under/i);
  });

  it("refuses a task without a project", () => {
    expect(
      stageLinkPlan({ ...task, projectId: null }, { roadmapStageId: "s1" })
        .refusal
    ).toMatch(/needs a project/i);
    expect(
      stageLinkPlan(task, { projectId: null, roadmapStageId: "s1" }).refusal
    ).toMatch(/needs a project/i);
  });

  it("lets a task move and join a stage of the new project in one write", () => {
    const plan = stageLinkPlan(
      { ...task, roadmapStageId: "old" },
      { projectId: "p2", roadmapStageId: "new" }
    );
    expect(plan.setStage).toBe("new");
    expect(plan.checkStage).toBe("new");
  });

  it("writes nothing when a client echoes the link the task already has", () => {
    const plan = stageLinkPlan(
      { ...task, roadmapStageId: "s1" },
      { roadmapStageId: "s1" }
    );
    expect(plan.setStage).toBeUndefined();
    expect(plan.checkStage).toBeNull();
  });

  it("takes the task out of its stage on null, and does nothing when it has none", () => {
    expect(
      stageLinkPlan({ ...task, roadmapStageId: "s1" }, { roadmapStageId: null })
        .setStage
    ).toBeNull();
    expect(
      stageLinkPlan(task, { roadmapStageId: null }).setStage
    ).toBeUndefined();
  });
});

describe("stageLinkPlan: what clears the link", () => {
  const linked = { ...task, roadmapStageId: "s1" };

  it("moving the task to another project clears it", () => {
    expect(stageLinkPlan(linked, { projectId: "p2" }).setStage).toBeNull();
    expect(stageLinkPlan(linked, { projectId: null }).setStage).toBeNull();
  });

  it("a write that keeps the project leaves it alone", () => {
    expect(stageLinkPlan(linked, { projectId: "p1" }).setStage).toBeUndefined();
    expect(stageLinkPlan(linked, {}).setStage).toBeUndefined();
  });

  it("making the task a stage clears its own link", () => {
    expect(stageLinkPlan(linked, { isMilestone: true }).setStage).toBeNull();
  });

  it("a stage that is un-marked or moved frees its steps", () => {
    expect(stageLinkPlan(stage, { isMilestone: false }).freeSteps).toBe(true);
    expect(stageLinkPlan(stage, { projectId: "p2" }).freeSteps).toBe(true);
    expect(stageLinkPlan(stage, {}).freeSteps).toBe(
      false
    );
    expect(stageLinkPlan(task, { projectId: "p2" }).freeSteps).toBe(false);
  });
});
