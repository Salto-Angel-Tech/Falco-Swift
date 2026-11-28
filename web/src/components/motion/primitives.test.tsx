import { render, screen } from "@testing-library/react";
import { AnimatePresence } from "motion/react";
import { describe, expect, it } from "vitest";
import { Table } from "@/components/ui/table";
import { MotionTableBody, MotionTableRow, Reveal } from "./primitives";

function Rows({ names }: { names: string[] }) {
  return (
    <Table>
      <MotionTableBody>
        <AnimatePresence>
          {names.map((name) => (
            <MotionTableRow key={name}>
              <td>{name}</td>
            </MotionTableRow>
          ))}
        </AnimatePresence>
      </MotionTableBody>
    </Table>
  );
}

describe("motion primitives", () => {
  it("reveals content fully once mounted", () => {
    render(<Reveal>hello</Reveal>);

    expect(screen.getByText("hello")).toBeVisible();
  });

  it("keeps the table row styling", () => {
    render(<Rows names={["a"]} />);

    expect(screen.getByText("a").closest("tr")).toHaveAttribute("data-slot", "table-row");
  });

  it("removes a row once its exit animation ends", async () => {
    const { rerender } = render(<Rows names={["a", "b"]} />);

    rerender(<Rows names={["a"]} />);

    await expect.poll(() => screen.queryByText("b")).toBeNull();
    expect(screen.getByText("a")).toBeVisible();
  });
});
