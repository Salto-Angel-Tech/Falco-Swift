import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PredictionView } from "./PredictionView";

describe("PredictionView", () => {
  it("shows the confidence of a yes/no answer when the server sends it", () => {
    render(
      <PredictionView
        decision={{
          angry: { type: "noul", noul: 0.8, distribution: { sí: 0.8, no: 0.2 }, confidence: 0.28 },
        }}
      />,
    );

    expect(screen.getByText("conf. 28.0%")).toBeInTheDocument();
  });

  it("still renders a yes/no answer from an older server without confidence", () => {
    render(<PredictionView decision={{ angry: { type: "noul", noul: 0.8 } }} />);

    expect(screen.queryByText(/conf\./)).toBeNull();
    expect(screen.getByText("true")).toBeInTheDocument();
  });

  it("shows how spread out a score is", () => {
    render(
      <PredictionView
        decision={{
          urgency: {
            type: "score",
            score: 0.5,
            distribution: { low: 0.5, high: 0.5 },
            confidence: 0,
            spread: 1,
          },
        }}
      />,
    );

    expect(screen.getByText("spread 100.0%")).toBeInTheDocument();
  });
});
