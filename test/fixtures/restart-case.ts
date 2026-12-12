import { watchCase } from "./watch-case.js";

watchCase(
  "B",
  true,
  process.env.RUN_MARKER === "config-restarted" ? "config-restarted" : null,
);
