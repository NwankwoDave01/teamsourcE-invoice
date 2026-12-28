import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NrsListsCard } from "@/components/nrs/NrsListsCard";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, warning: mocks.warning, error: mocks.error } }));

function open() {
  const client = new QueryClient();
  const refresh = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><NrsListsCard companyId="co-1" /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Update NRS lists" }));
  return refresh;
}

describe("Update NRS lists", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("does nothing until it is pressed", () => {
    render(<QueryClientProvider client={new QueryClient()}><NrsListsCard companyId="co-1" /></QueryClientProvider>);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("updates for the active company, shows the counts and refreshes the forms", async () => {
    mocks.invoke.mockResolvedValue({ data: { results: [{ type: "states", status: "success", count: 37 }] }, error: null });
    const refresh = open();
    expect(await screen.findByText("37 loaded")).toBeInTheDocument();
    expect(mocks.invoke).toHaveBeenCalledWith("nrs-sync", { body: { company_id: "co-1" } });
    expect(mocks.success).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith({ queryKey: ["nrs-master-data"] });
  });

  it("says which list failed", async () => {
    mocks.invoke.mockResolvedValue({ data: { results: [
      { type: "states", status: "success", count: 37 }, { type: "unit-codes", status: "failed" }] }, error: null });
    open();
    expect(await screen.findByText("Not updated")).toBeInTheDocument();
    expect(mocks.warning).toHaveBeenCalled();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("shows the server's reason when it is refused", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { context: new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }) } });
    open();
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("NRS lists not updated", { description: "Forbidden" }));
  });
});
