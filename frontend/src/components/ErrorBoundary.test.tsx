import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fail, mockApi } from "../test/api";
import { renderApp } from "../test/render";
import { ErrorBoundary } from "./ErrorBoundary";

function Bomb({ explode = true }: { explode?: boolean }) {
  if (explode) throw new Error("render failed");
  return <p>Усе гаразд</p>;
}

describe("ErrorBoundary", () => {
  it("shows what it is given when nothing goes wrong", () => {
    render(
      <ErrorBoundary>
        <Bomb explode={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText("Усе гаразд")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("replaces a page that throws while rendering with a message, a reload button and a way home", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Щось пішло не так");
    expect(alert).toHaveTextContent("Зазвичай допомагає оновити її");
    expect(screen.getByRole("button", { name: "Оновити сторінку" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "На головну" }).closest("a")).toHaveAttribute("href", "/");
  });

  it("logs the error, so it isn't lost", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    expect(log.mock.calls.some(([message]) => message === "A page failed to render")).toBe(true);
  });

  it("tries its children again when the reset key changes — moving to another page", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { rerender } = render(
      <ErrorBoundary resetKey="/broken">
        <Bomb />
      </ErrorBoundary>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();

    rerender(
      <ErrorBoundary resetKey="/fine">
        <Bomb explode={false} />
      </ErrorBoundary>
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Усе гаразд")).toBeInTheDocument();
  });

  it("stays on the message while the reset key is the same", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { rerender } = render(
      <ErrorBoundary resetKey="/broken">
        <Bomb />
      </ErrorBoundary>
    );
    rerender(
      <ErrorBoundary resetKey="/broken">
        <Bomb explode={false} />
      </ErrorBoundary>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

describe("a page that crashes, inside the app", () => {
  const brokenGame = {
    pollId: "p1",
    questionText: "Оцінка (D&D: Шахти)",
    createdAt: "2026-09-10T10:00:00.000Z",
    gmDisplayName: "Марія Майстер",
    averageScore: 8,
    voters: undefined, // the page reads voters.length: this crashes it
  };

  it("leaves the header and footer working, instead of a blank screen", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockApi({ "GET /game-log/p1": { game: brokenGame }, "GET /game-log/p1/comments": { comments: [] } });

    await renderApp("/game-log/p1");

    expect(await screen.findByRole("alert")).toHaveTextContent("Щось пішло не так");
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });

  it("recovers when the visitor goes to another page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockApi({
      "GET /game-log/p1": { game: brokenGame },
      "GET /game-log/p1/comments": { comments: [] },
      "GET /media": { items: [] },
    });
    const view = await renderApp("/game-log/p1");
    await screen.findByRole("alert");

    await view.navigate("/about");

    expect(await screen.findByRole("heading", { level: 1, name: "Про нас" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not turn an ordinary API error into a crash", async () => {
    mockApi({ "GET /game-log/p1": () => fail(404, "Game not found"), "GET /game-log/p1/comments": { comments: [] } });
    await renderApp("/game-log/p1");
    expect(await screen.findByText("Game not found")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
