import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AGENTS_PATH, SWIFT_PATH } from "@/components/layout/nav";
import { OverviewHero } from "./OverviewHero";

describe("OverviewHero", () => {
  it("says what Falco does", () => {
    render(
      <MemoryRouter>
        <OverviewHero />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/small, fast, calibrated decision model/i)).toBeInTheDocument();
  });

  it("presents both pillars with a link each", () => {
    render(
      <MemoryRouter>
        <OverviewHero />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "Falco-Swift" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Falco ADK" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /open falco-swift/i })).toHaveAttribute("href", SWIFT_PATH);
    expect(screen.getByRole("link", { name: /open agents/i })).toHaveAttribute("href", AGENTS_PATH);
  });
});
