import { beforeAll, describe, test } from "vitest";

describe("outer", () => {
  describe("inner", () => {
    beforeAll(() => {
      throw new Error("nested hook failure");
    });
    test("blocked", () => {});
  });
});
