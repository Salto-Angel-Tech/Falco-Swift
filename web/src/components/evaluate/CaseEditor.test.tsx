import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CaseEditor, EMPTY_CASE } from "./CaseEditor";

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CaseEditor caseSet="default" draft={EMPTY_CASE} onDone={vi.fn()} />
    </QueryClientProvider>,
  );
}

describe("CaseEditor", () => {
  it("explains what a case is and shows an example state", () => {
    setup();
    expect(screen.getByText(/a case is one example message/i)).toBeInTheDocument();
    expect(screen.getByText(/My card was charged twice/)).toBeInTheDocument();
  });

  it("fills the state with the example on request", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: /use this example/i }));
    expect((screen.getByLabelText("State") as HTMLTextAreaElement).value).toMatch(/charged twice/);
  });
});
