import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// findBy*/waitFor give up after 1 s by default; coverage runs on a busy machine need more.
configure({ asyncUtilTimeout: 3000 });

// jsdom lacks a few browser APIs that Radix UI and recharts rely on.

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (!("ResizeObserver" in globalThis)) {
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

if (!Element.prototype.hasPointerCapture) {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
}

// Animations finish instantly in tests: assertions see final states, not mid-flight frames.
import { MotionGlobalConfig } from "motion/react";
import { vi } from "vitest";

MotionGlobalConfig.skipAnimations = true;

// Components render outside the app's LazyMotion provider in tests, where m.* would stay at
// their initial (hidden) styles. motion.* bundles every feature, so they reach their end state.
vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();
  return { ...actual, m: actual.motion };
});
