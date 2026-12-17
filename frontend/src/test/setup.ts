import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import "../i18n"; // initialises i18next (Ukrainian), as main.tsx does

// jsdom has no matchMedia, and ThemeProvider reads the system colour scheme through it.
beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  // Whatever a page's useSeo wrote into <head>, and the page itself.
  document.title = "";
  document
    .querySelectorAll('meta[name="description"], meta[name="robots"], meta[property^="og:"], link[rel="canonical"]')
    .forEach((node) => node.remove());
  document.documentElement.classList.remove("dark");
  document.body.innerHTML = "";
  window.history.pushState({}, "", "/");
  delete window.__APP_SETTLED__;
  delete window.telegramSdkReady;
});
