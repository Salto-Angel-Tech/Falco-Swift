import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { percent } from "@/lib/format";
import { AnimatedNumber } from "./AnimatedNumber";

describe("AnimatedNumber", () => {
  it("settles on the formatted value", async () => {
    render(<AnimatedNumber value={0.5} format={percent} />);

    expect(await screen.findByText("50.0%")).toBeInTheDocument();
  });

  it("moves to a new value when it changes", async () => {
    const { rerender } = render(<AnimatedNumber value={0.5} format={percent} />);
    await screen.findByText("50.0%");

    rerender(<AnimatedNumber value={0.8} format={percent} />);

    expect(await screen.findByText("80.0%")).toBeInTheDocument();
  });

  it("formats integers without decimals by default", async () => {
    render(<AnimatedNumber value={1234} />);

    expect(await screen.findByText((1234).toLocaleString())).toBeInTheDocument();
  });
});
