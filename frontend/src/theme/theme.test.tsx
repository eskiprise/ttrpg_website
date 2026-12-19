import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { blockStorage } from "../test/blockedStorage";
import { ThemeProvider, useTheme } from "./ThemeContext";

function Probe() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme}>
      тема: {theme}
    </button>
  );
}
const show = () => render(<ThemeProvider><Probe /></ThemeProvider>);
const isDark = () => document.documentElement.classList.contains("dark");

/** The system's colour scheme, as `prefers-color-scheme` reports it. */
function systemPrefersDark(dark: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: dark, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
}

describe("the theme", () => {
  it("follows the system when nothing was chosen yet", () => {
    systemPrefersDark(true);
    show();
    expect(screen.getByRole("button")).toHaveTextContent("тема: dark");
    expect(isDark()).toBe(true);
  });

  it("starts from the theme chosen last time, whatever the system says", () => {
    systemPrefersDark(true);
    localStorage.setItem("theme", "light");
    show();
    expect(screen.getByRole("button")).toHaveTextContent("тема: light");
    expect(isDark()).toBe(false);
  });

  it("ignores a stored value that is not a theme", () => {
    localStorage.setItem("theme", "purple");
    show();
    expect(screen.getByRole("button")).toHaveTextContent("тема: light");
  });

  it("switches, and remembers the choice for next time", async () => {
    show();
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveTextContent("тема: dark");
    expect(isDark()).toBe(true);
    expect(localStorage.getItem("theme")).toBe("dark");
  });

  describe("when the browser refuses the page its storage", () => {
    it("still opens, from the system's colour scheme — it used to be a blank page", () => {
      systemPrefersDark(true);
      const lift = blockStorage();
      try {
        show();
        expect(screen.getByRole("button")).toHaveTextContent("тема: dark");
      } finally {
        lift();
      }
    });

    it("still switches, just without remembering", async () => {
      const lift = blockStorage();
      try {
        show();
        await userEvent.click(screen.getByRole("button"));
        expect(screen.getByRole("button")).toHaveTextContent("тема: dark");
        expect(isDark()).toBe(true);
      } finally {
        lift();
      }
      expect(localStorage.getItem("theme")).toBeNull();
    });
  });
});
