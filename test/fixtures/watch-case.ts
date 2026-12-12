import { access } from "node:fs/promises";
import { expect, test } from "vitest";

export function watchCase(
  name: string,
  passing: boolean,
  gate?: string | null,
  marker?: string,
) {
  test(
    name,
    async () => {
      if (marker) console.log(marker);
      if (gate) {
        console.log(`${gate}-started`);
        while (true) {
          try {
            await access(new URL(gate, import.meta.url));
            break;
          } catch {
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
        }
      }
      expect(true).toBe(passing);
    },
    15_000,
  );
}
