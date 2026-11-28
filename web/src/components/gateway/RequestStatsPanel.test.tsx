import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { RequestStats } from "@/api/gatewayTypes";
import { RequestStatsPanel } from "./RequestStatsPanel";

const stats: RequestStats = {
  hours: 24,
  total: 10,
  counts: { queued: 1, running: 1, succeeded: 6, failed: 2 },
  success_rate: 0.75,
  p50_latency_ms: 40,
  p95_latency_ms: 1800,
  buckets: Array.from({ length: 24 }, (_, i) => ({
    start: `2026-01-01T${String(i).padStart(2, "0")}:00:00.000000Z`,
    succeeded: i === 23 ? 6 : 0,
    failed: i === 23 ? 2 : 0,
  })),
};

describe("RequestStatsPanel", () => {
  it("shows the 24 h tiles", () => {
    render(<RequestStatsPanel stats={stats} />);

    expect(screen.getByText("Requests 24 h")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("1.8 s")).toBeInTheDocument();
  });

  it("draws one labelled bar per hour", () => {
    render(<RequestStatsPanel stats={stats} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(24);
    expect(screen.getByLabelText(/6 succeeded, 2 failed/)).toBeInTheDocument();
  });

  it("shows dashes before any request finished", () => {
    render(<RequestStatsPanel stats={{ ...stats, success_rate: null, p95_latency_ms: null }} />);

    expect(screen.getAllByText("—")).toHaveLength(2);
  });
});
