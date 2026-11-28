import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Rabbit, Turtle } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { ChoiceCards } from "./ChoiceCards";

const OPTIONS = [
  { value: "fast", title: "Fast", description: "Quick try.", icon: Rabbit, recommended: true },
  { value: "slow", title: "Slow", description: "Careful.", icon: Turtle },
];

describe("ChoiceCards", () => {
  it("renders a labelled radio group with the selected card checked", () => {
    render(<ChoiceCards label="Speed" options={OPTIONS} value="slow" onChange={vi.fn()} />);
    expect(screen.getByRole("radiogroup", { name: "Speed" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /slow/i })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: /fast/i })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Recommended")).toBeInTheDocument();
  });

  it("selects on click and with the arrow keys", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ChoiceCards label="Speed" options={OPTIONS} value="fast" onChange={onChange} />);
    await user.click(screen.getByRole("radio", { name: /slow/i }));
    expect(onChange).toHaveBeenCalledWith("slow");

    screen.getByRole("radio", { name: /fast/i }).focus();
    await user.keyboard("{ArrowRight}");
    expect(onChange).toHaveBeenLastCalledWith("slow");
  });

  it("keeps one tab stop on the checked card", () => {
    render(<ChoiceCards label="Speed" options={OPTIONS} value={null} onChange={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /fast/i })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: /slow/i })).toHaveAttribute("tabindex", "-1");
  });
});
