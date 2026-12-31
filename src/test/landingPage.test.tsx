import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Compliance } from "@/components/landing/Compliance";
import { Hero360 } from "@/components/landing/Hero360";
import { HomeFooter, HomeHeader, Modules } from "@/components/landing/HomeSections";
import { ProductTour } from "@/components/landing/ProductTour";
import { TryInvoice } from "@/components/landing/TryInvoice";
import { certifications } from "@/data/certifications";
import { BrandMark } from "@/components/shared/BrandMark";

const show = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Home page", () => {
  it("lets a visitor pick a step in the opening story, which pauses it", () => {
    show(<Hero360 />);
    expect(screen.getByRole("link", { name: /Create your workspace/ })).toHaveAttribute("href", "/auth/signup");
    expect(screen.getByRole("button", { name: "Win the deal" })).toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", { name: "See it in the books" }));
    expect(screen.getByRole("button", { name: "See it in the books" })).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(screen.getByText("Example using sample data.")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Nigeria Revenue Service" })).toBeInTheDocument();
  });

  it("works out VAT, signs the sample invoice and shows balanced entries", () => {
    vi.useFakeTimers();
    show(<TryInvoice />);
    expect(screen.getByText("₦623,500")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add one Laser printer" }));
    expect(screen.getByText("₦956,750")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign invoice" }));
    expect(screen.getByRole("button", { name: "Add one Laser printer" })).toBeDisabled();
    for (let i = 0; i < 3; i += 1) act(() => { vi.advanceTimersByTime(500); });
    const books = within(screen.getByRole("table"));
    expect(books.getByText("₦956,750")).toBeInTheDocument();
    expect(books.getByText("₦890,000")).toBeInTheDocument();
    expect(books.getByText("₦66,750")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(screen.getByRole("button", { name: "Sign invoice" })).toBeEnabled();
  });

  it("does not let an empty invoice be signed", () => {
    show(<TryInvoice />);
    for (let i = 0; i < 4; i += 1) fireEvent.click(screen.getByRole("button", { name: "Remove one Office chair" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove one Standing desk" }));
    expect(screen.getByRole("button", { name: "Sign invoice" })).toBeDisabled();
  });

  describe("while in view", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("IntersectionObserver", class {
        constructor(private tell: IntersectionObserverCallback) {}
        observe(target: Element) { this.tell([{ target, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
        unobserve() {} disconnect() {}
      });
    });
    const wait = (steps: number, ms = 400) => { for (let i = 0; i < steps; i += 1) act(() => { vi.advanceTimersByTime(ms); }); };

    it("plays the sample invoice by itself, then hands it over on the first click", () => {
      show(<TryInvoice />);
      wait(18);
      expect(screen.getByText("Signed")).toBeInTheDocument();
      expect(screen.getAllByText("₦956,750").length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole("button", { name: "Add one Office chair" }));
      expect(screen.getByLabelText("5 of Office chair")).toBeInTheDocument();
      expect(screen.queryByText("Signed")).not.toBeInTheDocument();
      wait(30);
      expect(screen.getByLabelText("5 of Office chair")).toBeInTheDocument();
    });

    it("lets a visitor take over with the button and replay the example", () => {
      show(<TryInvoice />);
      wait(18);
      fireEvent.click(screen.getByRole("button", { name: "Try it yourself" }));
      expect(screen.queryByText("Signed")).not.toBeInTheDocument();
      wait(30);
      expect(screen.queryByText("Signed")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Watch the example" }));
      expect(screen.getByText("₦623,500")).toBeInTheDocument();
    });

    it("moves the product screens until they are paused", () => {
      const { container } = show(<ProductTour />);
      const board = () => container.querySelector(".deals")!.getAttribute("data-at");
      expect(board()).toBe("1");
      wait(2, 700);
      expect(board()).toBe("2");
      fireEvent.click(screen.getAllByRole("button", { name: "Pause the product examples" })[0]);
      wait(8, 700);
      expect(board()).toBe("2");
      fireEvent.click(screen.getAllByRole("button", { name: "Play the product examples" })[0]);
      wait(4, 700);
      expect(board()).toBe("3");
    });
  });

  it("gives every on-page link a section to land on", () => {
    const { container } = show(<><HomeHeader /><Hero360 /><ProductTour /><TryInvoice /><Modules /><Compliance /><section id="resources" /><HomeFooter /></>);
    const targets = [...container.querySelectorAll('a[href^="#"]')].map((link) => link.getAttribute("href")!.slice(1));
    expect(targets.length).toBeGreaterThan(5);
    for (const id of targets) expect(container.querySelectorAll(`[id="${id}"]`), id).toHaveLength(1);
  });

  it("names Teamsource as the certificate holder and explains each certificate", () => {
    show(<Compliance />);
    expect(screen.getByRole("img", { name: "Teamsource" })).toBeInTheDocument();
    expect(certifications[0].name).toBe("NRS");
    fireEvent.click(screen.getByRole("button", { name: "NRS e-invoicing" }));
    expect(screen.getByRole("button", { name: "NRS e-invoicing" })).toHaveAttribute("aria-pressed", "true");
    for (const [name, detail] of [["Accredited by NITDA", /System Integrator/], ["ISO 27001 certified", /information security/], ["NDPC compliant", /Data Protection Commission/]] as const) {
      const button = screen.getByRole("button", { name });
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-pressed", "true");
      expect(certifications.find((item) => item.title === name)?.detail).toMatch(detail);
      expect(certifications.find((item) => item.title === name)?.detail).toMatch(/^Teamsource is/);
    }
  });

  it("opens and closes the phone menu", () => {
    show(<HomeHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: "Close menu" }), { key: "Escape" });
    expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).toBeNull();
  });

  it("shows the TS360 logo, and only the TS letters when space is narrow", () => {
    const { rerender } = render(<BrandMark subtitle="A line below" />);
    expect(screen.getByRole("img", { name: "TS360" })).toHaveAttribute("viewBox", "16 18 883 210");
    expect(screen.getByText("A line below")).toBeInTheDocument();
    rerender(<BrandMark showText={false} />);
    expect(screen.getByRole("img", { name: "TS360" })).toHaveAttribute("viewBox", "16 18 324 210");
  });
});
