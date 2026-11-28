import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { GRAPHS_PATH } from "@/components/layout/nav";
import { gettingStartedSteps } from "@/lib/gettingStarted";
import { NextStepCard } from "./NextStepCard";

function renderCard(next: ReturnType<typeof gettingStartedSteps>["next"], loading = false) {
  return render(
    <MemoryRouter>
      <NextStepCard next={next} loading={loading} />
    </MemoryRouter>,
  );
}

describe("NextStepCard", () => {
  it("shows the next step with its reason and a call to action", () => {
    const { next } = gettingStartedSteps({ questionSetCount: 0 });
    renderCard(next);

    expect(screen.getByRole("heading", { name: "Write questions" })).toBeInTheDocument();
    expect(screen.getByText(next!.why)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /write questions/i })).toHaveAttribute("href", next!.to);
  });

  it("celebrates when everything is done and points to evaluate and graphs", () => {
    renderCard(null);

    expect(screen.getByRole("heading", { name: /you're all set/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /evaluate/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /graphs playground/i })).toHaveAttribute("href", GRAPHS_PATH);
  });

  it("shows a placeholder while the project loads", () => {
    renderCard(null, true);

    expect(screen.queryByText(/you're all set/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/loading your next step/i)).toBeInTheDocument();
  });
});
