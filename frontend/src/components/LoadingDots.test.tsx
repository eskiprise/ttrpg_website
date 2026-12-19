import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LoadingDots } from "./LoadingDots";

describe("LoadingDots", () => {
  it("is announced to screen readers as loading", () => {
    render(<LoadingDots />);
    expect(screen.getByRole("status", { name: "Завантаження…" })).toBeInTheDocument();
  });

  it("draws three dots, which take the text colour and size of where they are used", () => {
    render(<LoadingDots className="text-3xl text-ink-muted" />);
    const status = screen.getByRole("status");
    expect(status.querySelectorAll(".loading-dot")).toHaveLength(3);
    expect(status).toHaveClass("text-3xl", "text-ink-muted");
  });
});
