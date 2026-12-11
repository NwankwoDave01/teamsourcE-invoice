import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Mfa from "@/pages/auth/Mfa";

const mocks = vi.hoisted(() => ({
  mfaListFactors: vi.fn(), mfaEnroll: vi.fn(), mfaChallenge: vi.fn(), mfaVerify: vi.fn(), mfaUnenroll: vi.fn(), refreshSession: vi.fn(),
  mfaRequired: true,
  qrCode: "data:image/svg+xml;utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E",
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({
  user: { id: "user-a", email: "user@example.com" }, loading: false,
  mfa: { enforcement_required: true, requires_mfa: true, has_verified_totp: false, aal: "aal1", aal2: false, session_active: true },
  mfaRequired: mocks.mfaRequired, refreshSession: mocks.refreshSession,
}) }));
vi.mock("@/lib/authSession", () => ({
  mfaListFactors: mocks.mfaListFactors, mfaEnroll: mocks.mfaEnroll,
  mfaChallenge: mocks.mfaChallenge, mfaVerify: mocks.mfaVerify, mfaUnenroll: mocks.mfaUnenroll,
}));

beforeEach(() => {
  mocks.mfaRequired = true;
  mocks.mfaListFactors.mockReset().mockResolvedValue([]);
  mocks.mfaEnroll.mockReset().mockResolvedValue({ factor: { id: "factor-a" }, qrCode: mocks.qrCode, secret: "setup-key", challengeId: "challenge-a" });
  mocks.mfaChallenge.mockReset().mockResolvedValue("challenge-a");
  mocks.mfaVerify.mockReset().mockResolvedValue({});
  mocks.mfaUnenroll.mockReset().mockResolvedValue({});
  mocks.refreshSession.mockReset().mockResolvedValue({ id: "user-a" });
});
afterEach(cleanup);

function open() {
  render(<MemoryRouter initialEntries={["/auth/mfa"]}><Routes>
    <Route path="/auth/mfa" element={<Mfa />} />
    <Route path="/app/dashboard" element={<div>Verified workspace</div>} />
  </Routes></MemoryRouter>);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("required authenticator screen", () => {
  it("does not offer enrollment while factor status is still loading", async () => {
    const factors = deferred<Array<{ id: string; friendly_name: string; status: string; created_at: string; updated_at: string }>>();
    mocks.mfaListFactors.mockReturnValue(factors.promise);
    open();

    expect(await screen.findByRole("status")).toHaveTextContent("Loading your authenticators");
    expect(screen.queryByRole("button", { name: "Set up authenticator" })).not.toBeInTheDocument();
    expect(mocks.mfaEnroll).not.toHaveBeenCalled();

    factors.resolve([]);
    expect(await screen.findByRole("button", { name: "Set up authenticator" })).toBeInTheDocument();
  });

  it("shows a single error alert when factor loading fails", async () => {
    mocks.mfaListFactors.mockRejectedValue(new Error("factor service unavailable"));
    open();

    expect(await screen.findByText("factor service unavailable")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Set up authenticator" })).not.toBeInTheDocument();
  });

  it("challenges the primary factor and offers the verified backup after factors load", async () => {
    const factors = deferred<Array<{ id: string; friendly_name: string; status: string; created_at: string; updated_at: string }>>();
    mocks.mfaListFactors.mockReturnValue(factors.promise);
    open();

    expect(await screen.findByRole("status")).toBeInTheDocument();
    factors.resolve([
      { id: "factor-primary", friendly_name: "Primary authenticator", status: "verified", created_at: "", updated_at: "" },
      { id: "factor-backup", friendly_name: "Backup authenticator", status: "verified", created_at: "", updated_at: "" },
    ]);

    await waitFor(() => expect(mocks.mfaChallenge).toHaveBeenCalledExactlyOnceWith("factor-primary"));
    expect(await screen.findByRole("button", { name: "Backup authenticator" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set up authenticator" })).not.toBeInTheDocument();
    expect(mocks.mfaEnroll).not.toHaveBeenCalled();
  });

  it("lets a required user with no factor start TOTP enrollment", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Set up authenticator" }));
    expect(await screen.findByRole("img", { name: "Authenticator enrollment QR code" })).toHaveAttribute("src", mocks.qrCode);
    expect(screen.getByLabelText("Manual setup key")).toHaveValue("setup-key");
    expect(mocks.mfaEnroll).toHaveBeenCalledExactlyOnceWith("TS-Flow authenticator");
  });

  it("starts only one enrollment when the setup action is clicked repeatedly", async () => {
    let completeEnrollment!: (value: { factor: { id: string }; qrCode: string; secret: string; challengeId: string }) => void;
    mocks.mfaEnroll.mockReturnValue(new Promise((resolve) => { completeEnrollment = resolve; }));
    open();
    const setup = await screen.findByRole("button", { name: "Set up authenticator" });

    fireEvent.click(setup);
    fireEvent.click(setup);

    expect(mocks.mfaEnroll).toHaveBeenCalledExactlyOnceWith("TS-Flow authenticator");
    completeEnrollment({ factor: { id: "factor-a" }, qrCode: mocks.qrCode, secret: "setup-key", challengeId: "challenge-a" });
    expect(await screen.findByRole("img", { name: "Authenticator enrollment QR code" })).toBeInTheDocument();
  });

  it("verifies the primary TOTP before refreshing the authenticated session", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Set up authenticator" }));
    fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and enable" }));

    await waitFor(() => expect(mocks.mfaVerify).toHaveBeenCalledWith("factor-a", "challenge-a", "123456"));
    expect(mocks.refreshSession).toHaveBeenCalledWith(true);
  });

  it("treats an abandoned unverified factor as pending enrollment, not as a backup", async () => {
    mocks.mfaRequired = false;
    mocks.mfaListFactors.mockResolvedValue([
      { id: "pending-factor", friendly_name: "Abandoned setup", status: "unverified", created_at: "", updated_at: "" },
    ]);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Set up authenticator" }));
    expect(mocks.mfaEnroll).toHaveBeenCalledExactlyOnceWith("TS-Flow authenticator");
    expect(await screen.findByRole("img", { name: "Authenticator enrollment QR code" })).toHaveAttribute("src", mocks.qrCode);
  });

  it("enrolls and verifies a second TOTP factor as a backup authenticator", async () => {
    mocks.mfaRequired = false;
    mocks.mfaListFactors.mockResolvedValue([
      { id: "factor-a", friendly_name: "Primary device", status: "verified", created_at: "", updated_at: "" },
    ]);
    mocks.mfaEnroll.mockResolvedValue({ factor: { id: "factor-b" }, qrCode: mocks.qrCode, secret: "backup-key", challengeId: "challenge-b" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Add backup authenticator" }));
    expect(mocks.mfaEnroll).toHaveBeenCalledWith("Backup authenticator");
    expect(await screen.findByLabelText("Manual setup key")).toHaveValue("backup-key");
    fireEvent.change(screen.getByLabelText("Six-digit code"), { target: { value: "654321" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and enable" }));

    await waitFor(() => expect(mocks.mfaVerify).toHaveBeenCalledWith("factor-b", "challenge-b", "654321"));
    expect(mocks.refreshSession).toHaveBeenCalledWith(true);
  });

  it("offers a second enrolled factor when starting the first challenge fails", async () => {
    const factors = [
      { id: "factor-a", friendly_name: "Phone", status: "verified", created_at: "", updated_at: "" },
      { id: "factor-b", friendly_name: "Backup device", status: "verified", created_at: "", updated_at: "" },
    ];
    mocks.mfaListFactors.mockResolvedValue(factors);
    mocks.mfaChallenge.mockRejectedValueOnce(new Error("Challenge failed"));
    open();
    await waitFor(() => expect(mocks.mfaChallenge).toHaveBeenCalledWith("factor-a"));
    fireEvent.click(await screen.findByRole("button", { name: "Backup device" }));
    await waitFor(() => expect(mocks.mfaChallenge).toHaveBeenCalledWith("factor-b"));
  });
});
