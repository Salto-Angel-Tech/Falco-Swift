import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "./AppSidebar";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

describe("AppSidebar", () => {
  it("draws one active indicator, behind the current page's link", () => {
    const { container } = renderAt("/swift/training");

    const indicators = container.querySelectorAll("[data-slot=nav-indicator]");
    expect(indicators).toHaveLength(1);
    expect(indicators[0].closest("li")).toContainElement(screen.getByRole("link", { name: /falco-swift/i }));
  });

  it("follows nested routes to their section", () => {
    const { container } = renderAt("/jobs/abc123");

    const indicator = container.querySelector("[data-slot=nav-indicator]");
    expect(indicator?.closest("li")).toContainElement(screen.getByRole("link", { name: /jobs/i }));
  });
});
