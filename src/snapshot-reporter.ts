import type {
  Reporter,
  SerializedError,
  TestCase,
  TestModule,
  TestRunEndReason,
  TestSpecification,
  Vitest,
} from "vitest/node";

import type { SnapshotError, SnapshotFailure, WatchSnapshot } from "./types.js";

type SnapshotSink = (snapshot: WatchSnapshot) => void;

function serializeError(error: unknown): SnapshotError {
  if (error instanceof Error) {
    return {
      ...(error.name ? { name: error.name } : {}),
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  if (typeof error === "object" && error !== null) {
    const candidate = error as {
      name?: unknown;
      message?: unknown;
      stack?: unknown;
    };
    return {
      ...(typeof candidate.name === "string" ? { name: candidate.name } : {}),
      message:
        typeof candidate.message === "string"
          ? candidate.message
          : JSON.stringify(error),
      ...(typeof candidate.stack === "string"
        ? { stack: candidate.stack }
        : {}),
    };
  }
  return { message: String(error) };
}

function testFailure(test: TestCase): SnapshotFailure {
  return {
    ...(test.module.project.name
      ? { project: String(test.module.project.name) }
      : {}),
    file: test.module.relativeModuleId,
    test: test.fullName,
    errors: (test.result().errors ?? []).map(serializeError),
  };
}

function moduleFailure(
  module: TestModule,
  sourceErrors: ReadonlyArray<SerializedError> = module.errors(),
): SnapshotFailure | undefined {
  const errors = sourceErrors.map(serializeError);
  if (errors.length === 0) return undefined;
  return {
    ...(module.project.name ? { project: String(module.project.name) } : {}),
    file: module.relativeModuleId,
    errors,
  };
}

export class SnapshotReporter implements Reporter {
  readonly #sink: SnapshotSink;
  readonly #onRestart: () => void;
  #vitest?: Vitest;
  #unhandledErrors: ReadonlyArray<SerializedError> = [];
  #checking = true;
  #restarting = false;
  #unexplainedFailure = false;
  readonly #removed = new Set<string>();

  constructor(sink: SnapshotSink, onRestart: () => void = () => {}) {
    this.#sink = sink;
    this.#onRestart = onRestart;
  }

  onInit(vitest: Vitest): void {
    this.#vitest = vitest;
    this.#unhandledErrors = [];
    this.#unexplainedFailure = false;
    this.#restarting = false;
    this.#removed.clear();
  }

  onServerRestart(): void {
    this.#checking = true;
    this.#restarting = true;
    this.#removed.clear();
    this.#sink({ state: "checking" });
    this.#onRestart();
  }

  onTestRemoved(trigger?: string): void {
    if (this.#restarting) return;
    if (trigger) this.#removed.add(trigger);
    if (!this.#checking) this.#publish([], this.#unhandledErrors);
  }

  onWatcherRerun(): void {
    if (this.#restarting) return;
    this.#checking = true;
    this.#sink({ state: "checking" });
  }

  onTestRunStart(specifications: ReadonlyArray<TestSpecification> = []): void {
    if (this.#restarting) return;
    for (const specification of specifications) {
      this.#removed.delete(specification.moduleId);
    }
    this.#checking = true;
    this.#sink({ state: "checking" });
  }

  onTestRunEnd(
    modules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
    reason: TestRunEndReason,
  ): void {
    if (this.#restarting) return;
    this.#checking = false;
    this.#unhandledErrors = unhandledErrors;
    this.#unexplainedFailure =
      reason === "interrupted" ||
      (reason === "failed" &&
        unhandledErrors.length === 0 &&
        !modules.some((module) => !module.ok()));
    this.#publish(modules, unhandledErrors);
  }

  #publish(
    modules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
  ): void {
    const counts = { passed: 0, failed: 0, skipped: 0 };
    const failures: SnapshotFailure[] = [];
    let failedModule = false;

    for (const module of this.#vitest?.state.getTestModules() ?? modules) {
      if (this.#removed.has(module.moduleId)) continue;
      if (module.state() === "failed") failedModule = true;
      const collectionFailure = moduleFailure(module);
      if (collectionFailure) failures.push(collectionFailure);

      for (const suite of module.children.allSuites()) {
        const suiteFailure = moduleFailure(module, suite.errors());
        if (suiteFailure) failures.push(suiteFailure);
      }

      for (const test of module.children.allTests()) {
        const state = test.result().state;
        if (state === "passed") counts.passed += 1;
        else if (state === "failed") {
          counts.failed += 1;
          failures.push(testFailure(test));
        } else if (state === "skipped") counts.skipped += 1;
      }
    }

    const serializedUnhandledErrors = unhandledErrors.map(serializeError);
    this.#sink({
      state:
        !this.#unexplainedFailure &&
        !failedModule &&
        failures.length === 0 &&
        serializedUnhandledErrors.length === 0
          ? "passed"
          : "failed",
      counts,
      failures,
      unhandledErrors: serializedUnhandledErrors,
    });
  }
}
