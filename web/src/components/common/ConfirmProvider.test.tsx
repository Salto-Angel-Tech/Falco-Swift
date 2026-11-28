import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { type ConfirmOptions, useConfirm } from "@/hooks/confirm";
import { ConfirmProvider } from "./ConfirmProvider";

const OPTIONS: ConfirmOptions = {
  title: "Delete graph?",
  description: 'Delete graph "g1"?',
  confirmLabel: "Delete",
  destructive: true,
};

/** Asks on click and shows the answer, the way call sites use the hook. */
function Asker({ options = OPTIONS }: { options?: ConfirmOptions }) {
  const confirm = useConfirm();
  const [answer, setAnswer] = useState("none");
  return (
    <>
      <button type="button" onClick={async () => setAnswer(String(await confirm(options)))}>
        Ask
      </button>
      <output>{answer}</output>
    </>
  );
}

function setup() {
  render(
    <ConfirmProvider>
      <Asker />
    </ConfirmProvider>,
  );
}

async function ask() {
  await userEvent.click(screen.getByRole("button", { name: "Ask" }));
  return screen.findByRole("dialog", { name: "Delete graph?" });
}

describe("useConfirm", () => {
  it("shows the title and description of the request", async () => {
    setup();
    const dialog = await ask();
    expect(dialog).toHaveAccessibleDescription('Delete graph "g1"?');
  });

  it("resolves true when the user confirms", async () => {
    setup();
    await ask();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("true"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("resolves false when the user cancels", async () => {
    setup();
    await ask();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("false"));
  });

  it("resolves false when the user presses Escape", async () => {
    setup();
    await ask();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("false"));
  });

  it("resolves a pending request as false when a new one replaces it", async () => {
    const { result } = renderHook(() => useConfirm(), { wrapper: ConfirmProvider });
    const first = result.current(OPTIONS);
    const second = result.current({ title: "Discard unsaved changes?", confirmLabel: "Discard" });

    await expect(first).resolves.toBe(false);
    await userEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await expect(second).resolves.toBe(true);
  });

  it("throws a clear error outside <ConfirmProvider>", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useConfirm())).toThrow("useConfirm must be used inside <ConfirmProvider>");
    vi.restoreAllMocks();
  });
});
