import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge } from "./StatusBadge";

describe("StatusBadge", () => {
  it("shows the status", () => {
    render(<StatusBadge status="queued" />);

    expect(screen.getByText("queued")).toBeInTheDocument();
  });

  it("swaps to the new status and drops the old one", async () => {
    const { rerender } = render(<StatusBadge status="running" />);

    rerender(<StatusBadge status="succeeded" />);

    expect(await screen.findByText("succeeded")).toBeInTheDocument();
    await expect.poll(() => screen.queryByText("running")).toBeNull();
  });
});
