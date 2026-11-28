import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Glossary } from "./Glossary";

describe("Glossary", () => {
  it("is collapsed until opened and defines every term", async () => {
    render(<Glossary />);

    const toggle = screen.getByText(/glossary/i);
    expect(screen.getByText("router")).not.toBeVisible();
    await userEvent.click(toggle);

    for (const term of ["state", "question", "teacher", "dataset", "case", "agent", "router", "graph"]) {
      expect(screen.getByText(term)).toBeVisible();
    }
  });
});
