import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FalcoLockup } from "./FalcoLockup";

describe("FalcoLockup", () => {
  it("renders the mark as an inline svg, not a bitmap", () => {
    const { container } = render(<FalcoLockup />);

    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("hides the mark from assistive tech when the wordmark is shown", () => {
    const { container } = render(<FalcoLockup />);

    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Falco")).toBeInTheDocument();
  });

  it("labels the mark when it stands alone", () => {
    render(<FalcoLockup wordmark={false} />);

    expect(screen.getByRole("img", { name: "Falco" })).toBeInTheDocument();
  });
});
