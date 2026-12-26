import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const directory = join(__dirname, "locales");
const files = readdirSync(directory).filter((name) => name.endsWith(".json"));

describe("New Year message translations", () => {
  it.each(files)("has the title, message and signature in %s", (file) => {
    const { newYear } = JSON.parse(readFileSync(join(directory, file), "utf8"));
    expect(newYear.title).toBeTruthy();
    expect(newYear.message).toMatch(/❤️$/);
    expect(newYear.role).toContain("Sofi");
  });
});
