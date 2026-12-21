import { act, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import * as authSession from "@/lib/authSession";
import * as tenantAdmin from "@/lib/tenantAdmin";

vi.mock("@/lib/authSession", () => ({
  getCurrentUser: vi.fn(),
  signOutFromSession: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/tenantAdmin", () => ({
  loadActiveMembership: vi.fn(),
  loadUserRoles: vi.fn(),
}));

const user = { id: "user-1", email: "user@example.com" };

function render(ui: Parameters<typeof rtlRender>[0]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function AuthProbe() {
  const auth = useAuth();
  return (
    <>
      <div>Company: {auth.companyId ?? "none"}</div>
      <div>Roles: {auth.roles.join(",") || "none"}</div>
      <button onClick={() => void auth.signOut()}>Sign out</button>
      <button onClick={() => void auth.refreshMembership()}>Refresh membership</button>
    </>
  );
}

function renderProtected() {
  return render(
    <MemoryRouter initialEntries={["/app/dashboard"]}>
      <AuthProvider>
        <Routes>
          <Route element={<ProtectedRoute />}>
            <Route path="/app/dashboard" element={<><div>Protected Dashboard Content</div><AuthProbe /></>} />
          </Route>
          <Route path="/auth/login" element={<div>Login Page</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

async function waitForDashboard() {
  await waitFor(() => expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument());
}

describe("AuthContext tab focus behavior", () => {
  beforeEach(() => {
    vi.mocked(authSession.getCurrentUser).mockReset();
    vi.mocked(authSession.signOutFromSession).mockReset().mockResolvedValue(undefined);
    vi.mocked(tenantAdmin.loadActiveMembership).mockReset().mockResolvedValue({ companyId: "comp-1" } as never);
    vi.mocked(tenantAdmin.loadUserRoles).mockReset().mockResolvedValue([
      { companyId: "comp-1", role: "company_admin" },
    ] as never);
    vi.mocked(authSession.getCurrentUser).mockResolvedValue(user as never);
  });

  it("keeps protected content mounted during a successful focus refresh", async () => {
    renderProtected();
    await waitForDashboard();
    fireEvent.focus(window);
    expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();
    await waitFor(() => expect(authSession.getCurrentUser).toHaveBeenCalledTimes(2));
    expect(tenantAdmin.loadActiveMembership).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Login Page")).not.toBeInTheDocument();
  });

  it("redirects to login when focus confirms that the session is invalid", async () => {
    renderProtected();
    await waitForDashboard();
    vi.mocked(authSession.getCurrentUser).mockResolvedValueOnce(null);
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByText("Login Page")).toBeInTheDocument());
    expect(screen.queryByText("Protected Dashboard Content")).not.toBeInTheDocument();
    expect(screen.queryByText("Company: comp-1")).not.toBeInTheDocument();
    expect(screen.queryByText("Roles: company_admin")).not.toBeInTheDocument();
  });

  it("preserves authenticated content after a transient silent refresh failure", async () => {
    renderProtected();
    await waitForDashboard();
    vi.mocked(authSession.getCurrentUser).mockRejectedValueOnce(new TypeError("network unavailable"));

    fireEvent.focus(window);

    expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/current session is still available/i));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Login Page")).not.toBeInTheDocument();
  });

  it("recovers on a later retry without requiring sign-in again", async () => {
    renderProtected();
    await waitForDashboard();
    vi.mocked(authSession.getCurrentUser).mockRejectedValueOnce(new TypeError("temporary network error"));
    fireEvent.focus(window);
    await waitFor(() => expect(screen.getByRole("status")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.getByText("Company: comp-1")).toBeInTheDocument();
  });

  it("deduplicates rapid overlapping focus refreshes", async () => {
    renderProtected();
    await waitForDashboard();
    let resolve!: (value: typeof user) => void;
    vi.mocked(authSession.getCurrentUser).mockImplementationOnce(() => new Promise((done) => { resolve = done; }) as never);

    fireEvent.focus(window);
    fireEvent.focus(window);

    expect(authSession.getCurrentUser).toHaveBeenCalledTimes(2);
    await act(async () => resolve(user));
    expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();
  });

  it("does not restore a user after sign-out while focus refresh is in flight", async () => {
    renderProtected();
    await waitForDashboard();
    let resolve!: (value: typeof user) => void;
    vi.mocked(authSession.getCurrentUser).mockImplementationOnce(() => new Promise((done) => { resolve = done; }) as never);
    fireEvent.focus(window);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(screen.getByText("Login Page")).toBeInTheDocument());

    await act(async () => resolve(user));

    expect(screen.getByText("Login Page")).toBeInTheDocument();
    expect(screen.queryByText("Protected Dashboard Content")).not.toBeInTheDocument();
  });

  it("preserves company and roles during a transient membership failure, then recovers", async () => {
    renderProtected();
    await waitForDashboard();
    vi.mocked(tenantAdmin.loadActiveMembership).mockRejectedValueOnce(new TypeError("network unavailable"));
    vi.mocked(tenantAdmin.loadUserRoles).mockRejectedValueOnce(new TypeError("network unavailable"));

    fireEvent.click(screen.getByRole("button", { name: "Refresh membership" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/current company access is still available/i));
    expect(screen.getByText("Company: comp-1")).toBeInTheDocument();
    expect(screen.getByText("Roles: company_admin")).toBeInTheDocument();
    expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();

    vi.mocked(tenantAdmin.loadActiveMembership).mockResolvedValueOnce({ companyId: "comp-2" } as never);
    vi.mocked(tenantAdmin.loadUserRoles).mockResolvedValueOnce([
      { companyId: "comp-2", role: "finance_officer" },
    ] as never);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("Company: comp-2")).toBeInTheDocument());
    expect(screen.getByText("Roles: finance_officer")).toBeInTheDocument();
  });

  it("surfaces genuine membership authorization failures and clears stale tenant access", async () => {
    renderProtected();
    await waitForDashboard();
    vi.mocked(tenantAdmin.loadActiveMembership).mockRejectedValueOnce(Object.assign(new Error("forbidden"), { status: 403 }));

    fireEvent.click(screen.getByRole("button", { name: "Refresh membership" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Company membership could not be loaded/i));
    expect(screen.queryByText("Protected Dashboard Content")).not.toBeInTheDocument();
    expect(screen.queryByText("Login Page")).not.toBeInTheDocument();
  });

  it("surfaces a non-transient session authorization failure instead of swallowing it", async () => {
    renderProtected();
    await waitForDashboard();
    vi.mocked(authSession.getCurrentUser).mockRejectedValueOnce(Object.assign(new Error("access denied"), { status: 403 }));

    fireEvent.focus(window);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("access denied"));
    expect(screen.queryByText("Login Page")).not.toBeInTheDocument();
  });
});
