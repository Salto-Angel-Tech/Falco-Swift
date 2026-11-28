import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { EndpointSnippets } from "./EndpointSnippets";

describe("EndpointSnippets", () => {
  it("shows curl first and switches language", async () => {
    const user = userEvent.setup();
    render(<EndpointSnippets baseUrl="https://api.example.com" slug="router" mode="route" />);

    expect(screen.getByLabelText(/curl example/i)).toHaveTextContent("https://api.example.com/v1/endpoints/router");
    await user.click(screen.getByRole("tab", { name: /python/i }));

    expect(screen.getByLabelText(/python example/i)).toHaveTextContent("requests.post(");
  });

  it("copies the shown snippet", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<EndpointSnippets baseUrl="http://x" slug="m" mode="decide" />);

    await user.click(screen.getByRole("button", { name: /copy/i }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("curl -X POST"));
    expect(await screen.findByRole("button", { name: /copied/i })).toBeInTheDocument();
  });
});
