import { render, screen } from "@testing-library/react";
import { Bot } from "lucide-react";
import { describe, expect, it } from "vitest";
import { Button } from "@/components/ui/button";
import { EmptyState } from "./EmptyState";
import { EntityGrid } from "./EntityGrid";

const empty = (
  <EmptyState icon={Bot} action={<Button>New agent</Button>}>
    No agents yet.
  </EmptyState>
);

describe("EntityGrid", () => {
  it("shows the empty state with its call to action when there are no items", () => {
    render(<EntityGrid label="Agents" empty={empty}>{[]}</EntityGrid>);

    expect(screen.getByText("No agents yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New agent" })).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("renders the items as a list", () => {
    render(
      <EntityGrid label="Agents" empty={empty}>
        {["one", "two"].map((name) => (
          <li key={name}>{name}</li>
        ))}
      </EntityGrid>,
    );

    expect(screen.getByRole("list", { name: "Agents" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByText("No agents yet.")).not.toBeInTheDocument();
  });

  it("shows placeholder cards while loading", () => {
    const { container } = render(
      <EntityGrid label="Agents" empty={empty} loading>
        {[]}
      </EntityGrid>,
    );

    expect(container.querySelectorAll("[data-slot=skeleton]").length).toBeGreaterThan(0);
    expect(screen.queryByText("No agents yet.")).not.toBeInTheDocument();
  });
});
