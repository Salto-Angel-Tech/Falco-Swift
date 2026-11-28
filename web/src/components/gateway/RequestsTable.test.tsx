import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { GatewayRequest } from "@/api/gatewayTypes";
import { RequestsTable } from "./RequestsTable";

const row = (overrides: Partial<GatewayRequest>): GatewayRequest => ({
  id: "r1",
  project_id: "default",
  endpoint_id: "e1",
  endpoint_slug: "router",
  token_id: "t1",
  token_name: "ci",
  status: "succeeded",
  is_async: false,
  http_status: 200,
  latency_ms: 12.4,
  input_preview: null,
  output_preview: null,
  error: null,
  created_at: "2026-01-01T00:00:00.000000Z",
  started_at: null,
  finished_at: null,
  updated_at: "2026-01-01T00:00:00.000000Z",
  ...overrides,
});

describe("RequestsTable", () => {
  it("renders every status with its badge, endpoint, key and latency", () => {
    const rows = [
      row({ id: "a", status: "queued", http_status: null, latency_ms: null, is_async: true }),
      row({ id: "b", status: "running", http_status: null, latency_ms: null }),
      row({ id: "c", status: "succeeded", latency_ms: 1520 }),
      row({ id: "d", status: "failed", http_status: 502, token_name: null, token_id: null }),
    ];
    render(<RequestsTable rows={rows} onSelect={() => {}} />);

    const body = screen.getAllByRole("row").slice(1);
    expect(body).toHaveLength(4);
    expect(within(body[0]).getByText("queued")).toBeInTheDocument();
    expect(within(body[0]).getByText(/async/i)).toBeInTheDocument();
    expect(within(body[1]).getByText("running")).toBeInTheDocument();
    expect(within(body[2]).getByText("succeeded")).toBeInTheDocument();
    expect(within(body[2]).getByText("1.5 s")).toBeInTheDocument();
    expect(within(body[3]).getByText("failed")).toBeInTheDocument();
    expect(within(body[3]).getByText("502")).toBeInTheDocument();
    expect(within(body[3]).getByText(/studio/i)).toBeInTheDocument();
  });

  it("opens a request when its row is chosen", async () => {
    const onSelect = vi.fn();
    render(<RequestsTable rows={[row({ id: "x" })]} onSelect={onSelect} />);

    await userEvent.click(screen.getByRole("button", { name: /open request router/i }));

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "x" }));
  });

  it("shows a compact stacked row per request for small screens", async () => {
    const onSelect = vi.fn();
    const rows = [
      row({ id: "a", status: "queued", latency_ms: null, is_async: true }),
      row({ id: "b", status: "failed", latency_ms: 1520 }),
    ];
    render(<RequestsTable rows={rows} onSelect={onSelect} />);

    const items = within(screen.getByRole("list", { name: /requests/i })).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText("queued")).toBeInTheDocument();
    expect(within(items[0]).getByText("async")).toBeInTheDocument();
    expect(within(items[0]).getByText("router")).toBeInTheDocument();
    expect(within(items[1]).getByText("failed")).toBeInTheDocument();
    expect(within(items[1]).getByText("1.5 s")).toBeInTheDocument();

    await userEvent.click(within(items[1]).getByRole("button"));

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
  });

  it("leaves the slug out of the stacked rows on an endpoint's own page", () => {
    render(<RequestsTable rows={[row({})]} onSelect={() => {}} hideEndpoint />);

    const [item] = within(screen.getByRole("list", { name: /requests/i })).getAllByRole("listitem");
    expect(within(item).queryByText("router")).not.toBeInTheDocument();
  });

  it("says when there is nothing yet", () => {
    render(<RequestsTable rows={[]} onSelect={() => {}} empty="No requests yet." />);

    expect(screen.getByText("No requests yet.")).toBeInTheDocument();
  });
});
