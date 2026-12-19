import { waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { deferred, mockApi } from "./test/api";
import { homeApi } from "./test/fixtures";

/**
 * main.tsx is the program's entry point: it runs on import. So each test sets up the HTML
 * the browser would have received, then imports it afresh.
 */
async function boot() {
  vi.resetModules();
  await import("./main");
}

const settled = () => waitFor(() => expect(window.__APP_SETTLED__).toBe(true), { timeout: 4000 });

/** Static copy of a page, as scripts/prerender.mjs saves it: the rendered root plus a marker. */
function prerenderedShell(inner = '<h1 data-testid="static">Готова сторінка</h1>') {
  document.body.innerHTML = `<div id="root" data-prerendered>${inner}</div>`;
}

describe("main — an ordinary page", () => {
  it("renders the app straight into #root, and reports when the page has its data", async () => {
    mockApi(homeApi());
    document.body.innerHTML = '<div id="root"></div>';

    await boot();
    await settled();

    expect(document.querySelectorAll("#root")).toHaveLength(1);
    expect(document.querySelector("#root h1")).toHaveTextContent("Збираємось за столом");
  });
});

describe("main — a prerendered page", () => {
  it("keeps showing the static page while the live app loads off-screen", async () => {
    const hold = deferred<unknown>();
    mockApi({ ...homeApi(), "GET /game-systems": () => hold.promise });
    prerenderedShell();

    await boot();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(document.querySelector('[data-testid="static"]')).toBeInTheDocument();
    const live = document.querySelector<HTMLElement>('[aria-hidden="true"]')!;
    expect(live).toHaveStyle({ visibility: "hidden", position: "fixed" });
    expect(live.querySelector("h1")).toHaveTextContent("Збираємось за столом"); // it is rendering, just not visible
    expect(window.__APP_SETTLED__).toBeUndefined();

    hold.resolve({ systems: [] });
    await settled();
  });

  it("swaps in the live page once it has its data, leaving a single clean #root", async () => {
    mockApi(homeApi());
    prerenderedShell();

    await boot();
    await settled();

    expect(document.querySelector("[data-prerendered]")).toBeNull();
    expect(document.querySelector('[data-testid="static"]')).toBeNull();
    const roots = document.querySelectorAll("#root");
    expect(roots).toHaveLength(1);
    expect(roots[0]).not.toHaveAttribute("aria-hidden");
    expect(roots[0]).not.toHaveAttribute("style");
    expect(roots[0].querySelector("h1")).toHaveTextContent("Збираємось за столом");
  });

  it("shows the live page with its data already in, not with loading dots", async () => {
    mockApi(homeApi());
    prerenderedShell();

    await boot();
    await settled();

    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(document.querySelector("#root")).toHaveTextContent("200+");
  });

  it("carries over a FAQ answer or menu the visitor opened while it was loading", async () => {
    mockApi(homeApi());
    // As many <details> as the live home page has: the mobile menu and the ten FAQ items.
    prerenderedShell(Array.from({ length: 11 }, (_, i) => `<details data-n="${i}"><summary>q</summary>a</details>`).join(""));
    const staticDetails = document.querySelectorAll<HTMLDetailsElement>("#root details");
    staticDetails[3].open = true;
    staticDetails[7].open = true;

    await boot();
    await settled();

    const open = [...document.querySelectorAll<HTMLDetailsElement>("#root details")].map((d) => d.open);
    expect(open).toHaveLength(11);
    expect(open.filter(Boolean)).toHaveLength(2);
    expect(open[3] && open[7]).toBe(true);
  });

  it("writes the page's title and canonical link only after the swap", async () => {
    mockApi(homeApi());
    document.title = "Те, що вже в HTML";
    prerenderedShell();

    await boot();
    expect(document.title).toBe("Те, що вже в HTML");

    await settled();
    await waitFor(() => expect(document.title).toBe("Настільні рольові ігри та D&D у Вінниці | DnA Club"));
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute("href", "https://dnaclub.com.ua/");
  });
});
