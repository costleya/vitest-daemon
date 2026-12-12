import { watchCase } from "./watch-case.js";

watchCase("shared", process.env.PROJECT_RESULT === "pass");
