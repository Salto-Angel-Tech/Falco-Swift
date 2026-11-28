import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ApiKey } from "@/api/gatewayTypes";
import { ApiKeysList } from "./ApiKeysList";

const NOW = "2026-06-01T00:00:00.000000Z";

const key = (overrides: Partial<ApiKey>): ApiKey => ({
  id: "k1",
  project_id: "default",
  name: "ci",
  prefix: "abcd1234",
  scopes: ["*"],
  created_at: "2026-01-01T00:00:00.000000Z",
  expires_at: null,
  revoked_at: null,
  last_used_at: null,
  ...overrides,
});

const keys = [
  key({ id: "a", name: "forever" }),
  key({ id: "b", name: "partner", scopes: ["e1"], expires_at: "2026-09-01T00:00:00.000000Z" }),
  key({ id: "c", name: "old", revoked_at: "2026-02-01T00:00:00.000000Z" }),
  key({ id: "d", name: "lapsed", expires_at: "2026-03-01T00:00:00.000000Z" }),
];

function cards() {
  return within(screen.getByRole("list", { name: /api keys/i })).getAllByRole("listitem");
}

describe("ApiKeysList", () => {
  it("shows each key as a stacked card for small screens", () => {
    render(<ApiKeysList keys={keys} slugs={{ e1: "router" }} now={NOW} onRevoke={() => {}} />);

    const [forever, partner, old, lapsed] = cards();
    expect(within(forever).getByText("forever")).toBeInTheDocument();
    expect(within(forever).getByText("flk_abcd1234_…")).toBeInTheDocument();
    expect(within(forever).getByText("All endpoints")).toBeInTheDocument();
    expect(within(forever).getByText("Active")).toBeInTheDocument();
    expect(within(forever).getByText(/last used: never/i)).toBeInTheDocument();
    expect(within(partner).getByText("router")).toBeInTheDocument();
    expect(within(partner).getByText(/^expires /i)).toBeInTheDocument();
    expect(within(old).getByText("Revoked")).toBeInTheDocument();
    expect(within(lapsed).getByText("Expired")).toBeInTheDocument();
  });

  it("keeps Revoke visible on each live key's card, and none on a revoked one", async () => {
    const onRevoke = vi.fn();
    render(<ApiKeysList keys={keys} slugs={{}} now={NOW} onRevoke={onRevoke} />);

    const [forever, , old] = cards();
    expect(within(old).queryByRole("button", { name: /revoke/i })).not.toBeInTheDocument();
    await userEvent.click(within(forever).getByRole("button", { name: /revoke/i }));

    expect(onRevoke).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
  });

  it("keeps the table for wider screens", () => {
    render(<ApiKeysList keys={keys} slugs={{}} now={NOW} onRevoke={() => {}} />);

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(5);
    expect(within(table).getByRole("columnheader", { name: /last used/i })).toBeInTheDocument();
  });
});
