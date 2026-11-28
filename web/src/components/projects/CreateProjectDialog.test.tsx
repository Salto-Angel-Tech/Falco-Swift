import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CreateProjectDialog } from "./CreateProjectDialog";

function setup(props: Partial<Parameters<typeof CreateProjectDialog>[0]> = {}) {
  const onCreate = vi.fn();
  render(<CreateProjectDialog open onOpenChange={vi.fn()} onCreate={onCreate} {...props} />);
  return { onCreate, submit: screen.getByRole("button", { name: "Create project" }) };
}

describe("CreateProjectDialog", () => {
  it("explains when to make a project, with examples", () => {
    setup();
    expect(screen.getByText(/one project per client or product/i)).toBeInTheDocument();
  });

  it("asks only for a name and submits it trimmed, leaving the id to the server", async () => {
    const { onCreate, submit } = setup();

    expect(screen.queryByLabelText("Project id")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Name"), "  Acme Corp ");
    await userEvent.click(submit);

    expect(onCreate).toHaveBeenLastCalledWith({ name: "Acme Corp" });
  });

  it("previews the id the server will generate from the name", async () => {
    setup();

    await userEvent.type(screen.getByLabelText("Name"), "Café Niño!");

    expect(screen.getByTestId("project-id-preview")).toHaveTextContent("cafe-nino");
  });

  it("cannot submit without a name", async () => {
    const { onCreate, submit } = setup();

    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Name"), "   ");
    expect(submit).toBeDisabled();
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("shows the error of the last attempt", () => {
    setup({ error: "project 'acme' already exists" });

    expect(screen.getByText("project 'acme' already exists")).toBeInTheDocument();
  });
});
