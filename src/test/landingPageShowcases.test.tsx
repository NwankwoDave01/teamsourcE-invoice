import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ProductShowcases } from '@/components/landing/ProductShowcases';
import { CertificationStrip } from '@/components/landing/CertificationStrip';

beforeAll(() => {
  class MockIntersectionObserver {
    private callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
    }
    observe = (target: Element) => {
      this.callback(
        [{ isIntersecting: true, target } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver
      );
    };
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
});

describe('Landing page redesigned showcases', () => {
  it('renders the redesigned Invoice Management section with preserved content and interactive tabs', async () => {
    render(
      <MemoryRouter>
        <ProductShowcases />
      </MemoryRouter>
    );

    expect(screen.getByText('Every invoice, in one place.')).toBeInTheDocument();
    expect(screen.getByText(/Build an invoice from customer details and line items/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create your workspace/i })).toHaveAttribute('href', '/auth/signup');

    expect(screen.getByText('NRS Workflow')).toBeInTheDocument();
    expect(screen.getByText('INV-2026-00124')).toBeInTheDocument();
    expect(screen.getByText('NRS Confirmed')).toBeInTheDocument();
    expect(screen.getByText('Total Invoices')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('437')).toBeInTheDocument(), { timeout: 2500 });

    const detailsTab = screen.getByRole('button', { name: 'Invoice details' });
    fireEvent.click(detailsTab);
    expect(detailsTab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Invoice details · Demo workspace')).toBeInTheDocument();
  });

  it('renders the five-stage NRS Compliance workflow and official NRS logo', () => {
    render(
      <MemoryRouter>
        <ProductShowcases />
        <CertificationStrip />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /Transmit Your Invoices to NRS With Ease/i })).toBeInTheDocument();
    expect(screen.getByText('TS-Flow e-Invoicing Workflow')).toBeInTheDocument();

    for (const stage of [
      'Upload / Integrate',
      'Process & Validate',
      'Digitally Sign',
      'Transmit to NRS',
      'Confirmation',
    ]) {
      expect(screen.getByText(stage)).toBeInTheDocument();
    }

    expect(screen.getByText('Compliant')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Get Started With e-Invoicing/i })).toHaveAttribute('href', '/auth/signup');
    expect(screen.getByRole('link', { name: /Learn More/i })).toHaveAttribute('href', '/api-docs');

    const nrsLogos = screen.getAllByAltText(/Nigeria Revenue Service/i);
    expect(nrsLogos.length).toBeGreaterThanOrEqual(3);
    for (const logo of nrsLogos) {
      expect(logo).toHaveAttribute('src', '/images/nrs-official-logo.png');
    }

    // Security & Compliance section remains preserved
    expect(screen.getByText('The right access. A clear record.')).toBeInTheDocument();
  });
});
