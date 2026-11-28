import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CatalogModel } from "@/api/types";
import { ModelSelect } from "./ModelSelect";

const models: CatalogModel[] = [
  { id: "gpt-5", label: "GPT-5", source: "catalog" },
  { id: "gpt-5-mini", label: "GPT-5 mini", source: "catalog" },
  { id: "o9-preview", label: "o9-preview", source: "live" },
];

function Controlled(props: Partial<React.ComponentProps<typeof ModelSelect>>) {
  const [value, setValue] = useState(props.value ?? "gpt-5");
  return (
    <ModelSelect
      aria-label="Model"
      models={models}
      defaultId="gpt-5"
      {...props}
      value={value}
      onChange={(next) => {
        setValue(next);
        props.onChange?.(next);
      }}
    />
  );
}

const trigger = () => screen.getByRole("combobox", { name: "Model" });

describe("ModelSelect", () => {
  it("shows the selected model on a button trigger, not a text input", () => {
    render(<Controlled />);
    expect(trigger().tagName).toBe("BUTTON");
    expect(trigger()).toHaveTextContent("gpt-5");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("lists every model with its label and tags the default", async () => {
    render(<Controlled />);
    await userEvent.click(trigger());
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.getAttribute("data-value"))).toEqual(["gpt-5", "gpt-5-mini", "o9-preview"]);
    expect(within(options[0]).getByText("default")).toBeInTheDocument();
    expect(within(options[1]).getByText("GPT-5 mini")).toBeInTheDocument();
    expect(options[0]).toHaveAttribute("aria-selected", "true");
  });

  it("selecting an option sets the value and closes the list", async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await userEvent.click(trigger());
    await userEvent.click(screen.getByRole("option", { name: /gpt-5-mini/ }));
    expect(onChange).toHaveBeenCalledWith("gpt-5-mini");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(trigger()).toHaveTextContent("gpt-5-mini");
  });

  it("search only filters: typing never becomes the value", async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await userEvent.click(trigger());
    await userEvent.type(screen.getByRole("searchbox", { name: "Search models" }), "mini");
    expect(screen.getAllByRole("option").map((o) => o.getAttribute("data-value"))).toEqual(["gpt-5-mini"]);
    await userEvent.type(screen.getByRole("searchbox", { name: "Search models" }), "-nothing{Enter}");
    expect(screen.getByText("No models match.")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("is keyboard accessible", async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    trigger().focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("searchbox", { name: "Search models" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith("gpt-5-mini");
    expect(trigger()).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("keeps a value missing from the catalog as a tagged option", async () => {
    render(<Controlled value="my-old-model" />);
    expect(trigger()).toHaveTextContent("my-old-model");
    await userEvent.click(trigger());
    const option = screen.getByRole("option", { name: /my-old-model/ });
    expect(within(option).getByText("not in catalog")).toBeInTheDocument();
    expect(option).toHaveAttribute("aria-selected", "true");
  });

  it("shows the source badge, the warning and a refresh button", async () => {
    const onRefresh = vi.fn();
    const { rerender } = render(
      <ModelSelect
        aria-label="Model"
        value="gpt-5"
        onChange={vi.fn()}
        models={models}
        live={false}
        warning="OPENAI_API_KEY is not set"
        onRefresh={onRefresh}
      />,
    );
    expect(screen.getByText("catalog")).toBeInTheDocument();
    expect(screen.getByText("OPENAI_API_KEY is not set")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(<ModelSelect aria-label="Model" value="gpt-5" onChange={vi.fn()} models={models} live />);
    expect(screen.getByText("live")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh models" })).not.toBeInTheDocument();
  });

  it("can be disabled and shows a loading state", () => {
    render(<ModelSelect aria-label="Model" value="" onChange={vi.fn()} models={[]} loading disabled />);
    expect(trigger()).toBeDisabled();
    expect(trigger()).toHaveTextContent("Loading models...");
  });
});
