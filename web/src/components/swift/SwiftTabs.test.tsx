import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SwiftTabs } from "./SwiftTabs";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SwiftTabs />
    </MemoryRouter>,
  );
}

describe("SwiftTabs", () => {
  it("is a navigation landmark with the four numbered steps in order", () => {
    renderAt("/swift/questions");

    const nav = screen.getByRole("navigation", { name: "Falco-Swift" });
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((link) => link.textContent)).toEqual([
      "1Questions",
      "2Datasets",
      "3Training",
      "4Models",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/swift/questions",
      "/swift/datasets",
      "/swift/training",
      "/swift/models",
    ]);
  });

  it("marks the tab of the base route as current", () => {
    renderAt("/swift/datasets");

    expect(screen.getByRole("link", { name: /datasets/i })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: /models/i })).not.toHaveAttribute("aria-current");
  });

  it("keeps the tab current on its sub-routes", () => {
    renderAt("/swift/training/train-123");

    expect(screen.getByRole("link", { name: /training/i })).toHaveAttribute("aria-current", "page");
  });
});
