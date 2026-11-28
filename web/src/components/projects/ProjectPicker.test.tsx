import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Project } from "@/api/types";
import { ProjectPicker } from "./ProjectPicker";

const project = (id: string, name: string): Project => ({ id, name, settings: {}, created_at: "" });
const PROJECTS = [project("default", "Default"), project("acme-corp", "Acme Corp")];

function setup(current = "default") {
  render(<ProjectPicker projects={PROJECTS} current={current} onSelect={vi.fn()} onNew={vi.fn()} />);
  return screen.getByRole("combobox", { name: "Project" });
}

describe("ProjectPicker", () => {
  it("shows only the current project's name, never its id in parentheses", () => {
    const trigger = setup();

    expect(trigger).toHaveTextContent("Default");
    expect(trigger).not.toHaveTextContent("(default)");
  });

  it("shows the name of a project whose id differs, without the id in the trigger", () => {
    expect(setup("acme-corp")).toHaveTextContent(/^Acme Corp$/);
  });

  it("lists names and shows an id only when it differs from the name", async () => {
    await userEvent.click(setup());

    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent(/^Default$/);
    expect(options[1]).toHaveTextContent("Acme Corp");
    expect(screen.getByText("acme-corp")).toHaveClass("text-muted-foreground");
  });

  it("exposes a long name in full, as text and as a title", () => {
    const long = project("support", "Customer support");
    render(<ProjectPicker projects={[long]} current="support" onSelect={vi.fn()} onNew={vi.fn()} />);
    const trigger = screen.getByRole("combobox", { name: "Project" });

    expect(trigger).toHaveTextContent(/^Customer support$/);
    expect(trigger).toHaveAttribute("title", "Customer support");
    expect(trigger).toHaveClass("max-w-72");
  });
});
