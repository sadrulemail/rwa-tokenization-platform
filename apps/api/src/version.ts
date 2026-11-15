import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The API's release version, read from package.json next to src/ and dist/. */
export const VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as { version: string }).version;
  } catch {
    return "unknown";
  }
})();
