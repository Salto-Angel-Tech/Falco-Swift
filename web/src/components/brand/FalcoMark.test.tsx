import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FalcoMark } from "./FalcoMark";

const shapes = (container: HTMLElement) => container.querySelectorAll("svg path, svg circle").length;

describe("FalcoMark", () => {
  it("draws the same shapes whether animated or not", () => {
    const still = render(<FalcoMark />);
    const animated = render(<FalcoMark animated />);

    expect(shapes(animated.container)).toBe(shapes(still.container));
    expect(shapes(animated.container)).toBe(4);
  });

  it("ends fully visible when animated", async () => {
    const { container } = render(<FalcoMark animated />);

    for (const shape of container.querySelectorAll<SVGElement>("path, circle")) {
      await expect.poll(() => shape.style.opacity || "1").toBe("1");
    }
  });
});
