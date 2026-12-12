import { describe, expect, it } from "vitest";
import type { TestModule, TestSpecification, Vitest } from "vitest/node";

import { SnapshotReporter } from "../src/snapshot-reporter.js";
import type { WatchSnapshot } from "../src/types.js";

function moduleWithTests(
  states: Array<"passed" | "failed" | "skipped">,
): TestModule {
  const tests = states.map((state, index) => ({
    fullName: `suite > test ${index}`,
    module: {
      project: { name: "unit" },
      relativeModuleId: "test/example.test.ts",
    },
    result: () => ({
      state,
      errors:
        state === "failed"
          ? [
              Object.assign(new Error("expected true"), {
                name: "AssertionError",
              }),
            ]
          : undefined,
    }),
  }));
  return {
    project: { name: "unit" },
    relativeModuleId: "test/example.test.ts",
    ok: () => !states.includes("failed"),
    state: () => (states.includes("failed") ? "failed" : "passed"),
    errors: () => [],
    children: {
      allSuites: function* () {},
      allTests: function* () {
        yield* tests;
      },
    },
  } as unknown as TestModule;
}

describe("SnapshotReporter", () => {
  it("ignores a late old run while a restarted server is attaching", () => {
    let current: WatchSnapshot = { state: "checking" };
    const module = moduleWithTests(["passed"]);
    const vitest = {
      state: { getTestModules: () => [module] },
    } as unknown as Vitest;
    const reporter = new SnapshotReporter((snapshot) => {
      current = snapshot;
    });
    reporter.onInit(vitest);
    reporter.onTestRunEnd([module], [], "passed");
    expect(current).toMatchObject({ state: "passed" });
    reporter.onServerRestart();
    reporter.onTestRunEnd([module], [], "passed");
    expect(current).toEqual({ state: "checking" });
    reporter.onInit(vitest);
    reporter.onTestRunStart([]);
    reporter.onTestRunEnd([module], [], "passed");
    expect(current).toMatchObject({
      state: "passed",
      counts: { passed: 1, failed: 0, skipped: 0 },
    });
  });

  it("does not restore a removed file from a late collection, but accepts its recreation", () => {
    let current: WatchSnapshot = { state: "checking" };
    const removedPath = "/fixture/a.test.ts";
    const removed = Object.assign(moduleWithTests(["failed"]), {
      moduleId: removedPath,
    });
    const retained = Object.assign(moduleWithTests(["passed"]), {
      moduleId: "/fixture/b.test.ts",
    });
    let modules = [removed, retained];
    const reporter = new SnapshotReporter((snapshot) => {
      current = snapshot;
    });
    reporter.onInit({
      state: { getTestModules: () => modules },
    } as unknown as Vitest);
    reporter.onTestRunEnd(modules, [], "failed");
    reporter.onTestRunStart([]);
    reporter.onTestRemoved(removedPath);
    expect(current).toEqual({ state: "checking" });
    // The worker finishes after removal and Vitest has reinserted its stale module.
    reporter.onTestRunEnd([removed, retained], [], "failed");
    expect(current).toMatchObject({
      state: "passed",
      counts: { passed: 1, failed: 0, skipped: 0 },
      failures: [],
    });
    const recreated = Object.assign(moduleWithTests(["passed"]), {
      moduleId: removedPath,
    });
    reporter.onTestRunStart([
      { moduleId: removedPath } as unknown as TestSpecification,
    ]);
    modules = [recreated, retained];
    reporter.onTestRunEnd([recreated], [], "passed");
    expect(current).toMatchObject({
      state: "passed",
      counts: { passed: 2, failed: 0, skipped: 0 },
      failures: [],
    });
  });

  it("keeps checking when a file is removed during a run", () => {
    let current: WatchSnapshot = { state: "checking" };
    let modules = [moduleWithTests(["failed"])];
    const reporter = new SnapshotReporter((snapshot) => {
      current = snapshot;
    });
    reporter.onInit({
      state: { getTestModules: () => modules },
    } as unknown as Vitest);
    reporter.onTestRunEnd(modules, [], "failed");
    reporter.onTestRunStart([]);
    modules = [];
    reporter.onTestRemoved("/fixture/a.test.ts");
    expect(current).toEqual({ state: "checking" });
    reporter.onTestRunEnd([], [], "passed");
    expect(current).toMatchObject({
      state: "passed",
      counts: { passed: 0, failed: 0, skipped: 0 },
      failures: [],
    });
  });

  it.each(["failed", "interrupted"] as const)(
    "keeps an unexplained %s run failed after a file is removed",
    (reason) => {
      let current: WatchSnapshot = { state: "checking" };
      let modules = [moduleWithTests(["passed"])];
      const reporter = new SnapshotReporter((snapshot) => {
        current = snapshot;
      });
      reporter.onInit({
        state: { getTestModules: () => modules },
      } as unknown as Vitest);
      reporter.onTestRunEnd(modules, [], reason);
      modules = [];
      reporter.onTestRemoved("/fixture/a.test.ts");
      expect(current).toMatchObject({
        state: "failed",
        counts: { passed: 0, failed: 0, skipped: 0 },
        failures: [],
      });
    },
  );

  it("replaces settled state with checking when another check begins", () => {
    let current: WatchSnapshot = { state: "checking" };
    const reporter = new SnapshotReporter((snapshot) => {
      current = snapshot;
    });

    reporter.onTestRunEnd([moduleWithTests(["passed"])], [], "passed");
    expect(current).toMatchObject({ state: "passed" });

    reporter.onWatcherRerun();
    expect(current).toEqual({ state: "checking" });
  });

  it("summarizes failures without adding daemon metadata", () => {
    let current: WatchSnapshot = { state: "checking" };
    const reporter = new SnapshotReporter((snapshot) => {
      current = snapshot;
    });

    reporter.onTestRunEnd(
      [moduleWithTests(["passed", "failed", "skipped"])],
      [],
      "failed",
    );

    expect(current).toMatchObject({
      state: "failed",
      counts: { passed: 1, failed: 1, skipped: 1 },
      failures: [
        {
          project: "unit",
          file: "test/example.test.ts",
          test: "suite > test 1",
          errors: [{ name: "AssertionError", message: "expected true" }],
        },
      ],
      unhandledErrors: [],
    });
    expect(Object.keys(current)).not.toContain("pid");
    expect(Object.keys(current)).not.toContain("version");
  });
});
