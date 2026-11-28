import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnimatedBar } from "./AnimatedBar";

const fill = (container: HTMLElement) => container.querySelector("[data-slot=bar-fill]") as HTMLElement;

describe("AnimatedBar", () => {
  it("fills to the given ratio", async () => {
    const { container } = render(<AnimatedBar value={0.4} />);

    await expect.poll(() => fill(container).style.width).toBe("40%");
  });

  it("clamps values outside 0..1", async () => {
    const { container, rerender } = render(<AnimatedBar value={1.7} />);
    await expect.poll(() => fill(container).style.width).toBe("100%");

    rerender(<AnimatedBar value={-1} />);

    await expect.poll(() => fill(container).style.width).toBe("0%");
  });
});
