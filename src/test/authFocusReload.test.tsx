import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/contexts/AuthContext";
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

describe("AuthContext tab focus behaviour", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tenantAdmin.loadActiveMembership).mockResolvedValue({ companyId: "comp-1" } as never);
    vi.mocked(tenantAdmin.loadUserRoles).mockResolvedValue([
      { companyId: "comp-1", role: "company_admin" },
    ] as never);
  });

  it("keeps protected content mounted during silent window focus refresh when session is valid", async () => {
    vi.mocked(authSession.getCurrentUser).mockResolvedValue({
      id: "user-1",
      email: "user@example.com",
    } as never);

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <AuthProvider>
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/app/dashboard" element={<div>Protected Dashboard Content</div>} />
            </Route>
            <Route path="/auth/login" element={<div>Login Page</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();
    });

    let resolveSecondCheck!: (value: authSession.SessionUser | null) => void;
    vi.mocked(authSession.getCurrentUser).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondCheck = resolve;
        })
    );

    fireEvent.focus(window);

    // Protected content must remain mounted while silent focus check is in-flight
    expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();

    await act(async () => {
      resolveSecondCheck({ id: "user-1", email: "user@example.com" } as never);
    });

    expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();
  });

  it("redirects to login on focus when the session has expired", async () => {
    vi.mocked(authSession.getCurrentUser).mockResolvedValueOnce({
      id: "user-1",
      email: "user@example.com",
    } as never);

    render(
      <MemoryRouter initialEntries={["/app/dashboard"]}>
        <AuthProvider>
          <Routes>
            <Route element={<ProtectedRoute />}>
              <Route path="/app/dashboard" element={<div>Protected Dashboard Content</div>} />
            </Route>
            <Route path="/auth/login" element={<div>Login Page</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Protected Dashboard Content")).toBeInTheDocument();
    });

    vi.mocked(authSession.getCurrentUser).mockResolvedValueOnce(null);
    fireEvent.focus(window);

    await waitFor(() => {
      expect(screen.getByText("Login Page")).toBeInTheDocument();
    });
  });
});
