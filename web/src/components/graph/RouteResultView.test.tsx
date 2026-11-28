import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AdkRoute } from "@/api/types";
import { RouteResultView } from "./RouteResultView";

const route: AdkRoute = {
  decisions: [
    {
      router_node_id: "router-1",
      chosen_node_id: "fallback-1",
      chosen_option: "fallback",
      distribution: { "agent-1": 0.45, "agent-2": 0.55 },
      confidence: 0.1,
      top_probability: 0.55,
      fell_back: true,
      low_confidence: true,
    },
  ],
  node_id: "fallback-1",
  kind: "fallback",
  agent_id: null,
  fell_back: true,
};

const labels: Record<string, string> = { "router-1": "Triage", "agent-1": "Billing", "agent-2": "Tech", "fallback-1": "Fallback" };
const label = (id: string) => labels[id] ?? id;

describe("RouteResultView", () => {
  it("shows each router decision as labelled bars with its badges", () => {
    render(<RouteResultView route={route} label={label} />);
    const decision = screen.getByRole("region", { name: "Router Triage" });
    expect(within(decision).getByText("Billing")).toBeInTheDocument();
    expect(within(decision).getByText("55.0%")).toBeInTheDocument();
    expect(within(decision).getByText("fell back")).toBeInTheDocument();
    expect(within(decision).getByText("low confidence")).toBeInTheDocument();
    expect(within(decision).getByText(/conf\. 10\.0%/)).toBeInTheDocument();
    expect(screen.getByText(/Ended on/)).toHaveTextContent("Ended on Fallback");
  });

  it("shows the answer, sources and latency of an invoke", () => {
    render(
      <RouteResultView
        route={{ ...route, decisions: [], node_id: "agent-1", kind: "agent", agent_id: "a1", fell_back: false }}
        label={label}
        result={{
          route,
          agent_id: "a1",
          answer: "Refunds take 5 days.",
          sources: [{ chunk_id: "c1", document_id: "d1", document_name: "faq.md", text: "5 days", score: 0.9 }],
          latency_ms: 812.4,
        }}
      />,
    );
    expect(screen.getByText("Refunds take 5 days.")).toBeInTheDocument();
    expect(screen.getByText("faq.md")).toBeInTheDocument();
    expect(screen.getByText("812 ms")).toBeInTheDocument();
  });
});
