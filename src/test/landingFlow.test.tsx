import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowHero } from "@/components/landing/FlowHero";
import { PlatformBento } from "@/components/landing/PlatformBento";

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Landing page: first two sections", () => {
  it("lets a visitor pick a step, which pauses the tour", () => {
    render(<MemoryRouter><FlowHero /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /Create your workspace/ })).toHaveAttribute("href", "/auth/signup");
    expect(screen.getByRole("button", { name: /Win the deal/ })).toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", { name: /See it in your books/ }));
    expect(screen.getByRole("button", { name: /See it in your books/ })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: "Play the tour" })).toBeInTheDocument();
    expect(screen.getByText("Example using sample data")).toBeInTheDocument();
  });

  it("separates what is available from what is coming, and keeps every menu link target", () => {
    const { container } = render(<PlatformBento />);
    const coming = screen.getByRole("heading", { name: "Coming next" }).parentElement!;
    for (const name of ["Inventory", "Banking", "Human Resources"]) expect(coming).toHaveTextContent(name);
    for (const name of ["E-invoicing", "Sales and CRM", "Accounting"]) expect(coming).not.toHaveTextContent(name);
    for (const id of ["products", "e-invoicing", "sales", "accounting", "inventory", "banking", "human-resources"]) expect(container.querySelector(`#${id}`)).not.toBeNull();
  });
});
