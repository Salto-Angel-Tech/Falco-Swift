import { describe, expect, it } from "vitest";
import { cn, matchesName } from "./utils";

describe("cn", () => {
  it("keeps custom font-size tokens next to text colors", () => {
    expect(cn("text-body", "text-muted-foreground")).toBe("text-body text-muted-foreground");
    expect(cn("font-mono text-code-sm", "text-primary")).toBe("font-mono text-code-sm text-primary");
  });

  it("lets a later custom font-size replace an earlier one", () => {
    expect(cn("text-body", "text-caption")).toBe("text-caption");
  });

  it("still merges conflicting colors", () => {
    expect(cn("text-muted-foreground", "text-primary")).toBe("text-primary");
  });
});

describe("matchesName", () => {
  it("matches every name when the filter is blank", () => {
    expect(matchesName("Billing agent", "")).toBe(true);
    expect(matchesName("Billing agent", "   ")).toBe(true);
  });

  it("matches a case-insensitive substring of the trimmed filter", () => {
    expect(matchesName("Billing agent", " BILL ")).toBe(true);
    expect(matchesName("Billing agent", "agent")).toBe(true);
    expect(matchesName("Billing agent", "refund")).toBe(false);
  });
});
