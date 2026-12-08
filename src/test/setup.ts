import "@testing-library/jest-dom";

global.IntersectionObserver = class IntersectionObserver {
  root = null;
  rootMargin = "";
  scrollMargin = "";
  thresholds: number[] = [];

  constructor(_callback: IntersectionObserverCallback) {}
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
};

if (typeof Element !== "undefined") {
  Object.defineProperties(Element.prototype, {
    hasPointerCapture: { configurable: true, writable: true, value: () => false },
    setPointerCapture: { configurable: true, writable: true, value: () => {} },
    releasePointerCapture: { configurable: true, writable: true, value: () => {} },
  });
}

if (typeof window !== "undefined") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    }),
  });
}
