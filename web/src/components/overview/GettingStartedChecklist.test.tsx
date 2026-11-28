import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { gettingStartedSteps, type GettingStartedInput } from "@/lib/gettingStarted";
import { GettingStartedChecklist } from "./GettingStartedChecklist";

function renderChecklist(input: GettingStartedInput) {
  return render(
    <MemoryRouter>
      <GettingStartedChecklist guide={gettingStartedSteps(input)} />
    </MemoryRouter>,
  );
}

describe("GettingStartedChecklist", () => {
  it("shows the progress as done out of total", () => {
    renderChecklist({ questionSetCount: 2, usableRows: 5, modelCount: 0 });

    expect(screen.getByText("2 of 7 done")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("splits the steps into the decision model and the agent gateway", () => {
    renderChecklist({});

    const decision = screen.getByRole("region", { name: /decision model/i });
    const gateway = screen.getByRole("region", { name: /agent gateway/i });
    expect(within(decision).getAllByRole("listitem")).toHaveLength(5);
    expect(within(gateway).getAllByRole("listitem")).toHaveLength(2);
    expect(within(gateway).getByText(/needs a loaded model/i)).toBeInTheDocument();
  });

  it("states each step's status in text, not color only", () => {
    renderChecklist({ questionSetCount: 1, usableRows: 0 });

    const items = screen.getAllByRole("listitem");
    expect(within(items[0]).getByText("Done")).toBeInTheDocument();
    expect(within(items[1]).getByText("Next step")).toBeInTheDocument();
    expect(within(items[2]).getByText("To do")).toBeInTheDocument();
  });

  it("tags optional steps and links each step to its page", () => {
    renderChecklist({});

    const evaluate = screen.getByText("Evaluate with cases").closest("li")!;
    expect(within(evaluate).getByText("optional")).toBeInTheDocument();
    expect(within(evaluate).getByRole("link", { name: /evaluate a model/i })).toBeInTheDocument();
  });
});
