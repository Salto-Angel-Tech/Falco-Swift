import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiKeyPanel } from "./ApiKeyPanel";

describe("ApiKeyPanel", () => {
  it("shows whether a key is stored without ever showing it", () => {
    const { rerender } = render(<ApiKeyPanel hasKey={false} onSave={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText("no key")).toBeInTheDocument();
    expect(screen.getByLabelText("API key")).toHaveAttribute("type", "password");
    expect(screen.queryByRole("button", { name: "Clear key" })).toBeNull();
    rerender(<ApiKeyPanel hasKey onSave={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText("key stored")).toBeInTheDocument();
  });

  it("sends the typed key and clears the input", async () => {
    const onSave = vi.fn();
    render(<ApiKeyPanel hasKey onSave={onSave} onClear={vi.fn()} />);
    const input = screen.getByLabelText("API key");
    await userEvent.type(input, "sk-secret");
    await userEvent.click(screen.getByRole("button", { name: "Store key" }));
    expect(onSave).toHaveBeenCalledWith("sk-secret");
    expect(input).toHaveValue("");
  });
});
