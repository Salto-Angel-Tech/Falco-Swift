import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AgentReady } from "./AgentReady";

const renderReady = (props: Partial<Parameters<typeof AgentReady>[0]> = {}) => {
  const handlers = { onOpen: vi.fn(), onDismiss: vi.fn() };
  render(
    <MemoryRouter>
      <AgentReady name="billing" hasKey={false} documents={0} keyEnv="OPENAI_API_KEY" {...handlers} {...props} />
    </MemoryRouter>,
  );
  return handlers;
};

describe("AgentReady", () => {
  it("lists the next steps with what is still to do", () => {
    renderReady();
    expect(screen.getByRole("heading", { name: "Your agent billing is ready" })).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText(/add an api key/i)).toBeInTheDocument();
    expect(within(items[0]).getByText(/OPENAI_API_KEY/)).toBeInTheDocument();
    expect(within(items[1]).getByText(/add documents/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /create a graph/i })).toHaveAttribute("href", "/graphs/new");
  });

  it("opens the key and knowledge tabs", async () => {
    const user = userEvent.setup();
    const { onOpen } = renderReady();
    await user.click(screen.getByRole("button", { name: /store a key/i }));
    expect(onOpen).toHaveBeenCalledWith("key");
    await user.click(screen.getByRole("button", { name: /upload documents/i }));
    expect(onOpen).toHaveBeenCalledWith("knowledge");
  });

  it("marks finished items as done", () => {
    renderReady({ hasKey: true, documents: 2 });
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]).getByText("(done)")).toBeInTheDocument();
    expect(within(items[1]).getByText(/2 documents/)).toBeInTheDocument();
  });

  it("can be dismissed", async () => {
    const user = userEvent.setup();
    const { onDismiss } = renderReady();
    await user.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(onDismiss).toHaveBeenCalled();
  });
});
