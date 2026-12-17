import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PRERENDER_SWAPPED_EVENT } from "../lib/settle";
import { useSeo } from "./useSeo";

type Seo = Parameters<typeof useSeo>[0];

function Page(props: Seo) {
  useSeo(props);
  return null;
}

const meta = (selector: string) => document.querySelector(selector)?.getAttribute("content") ?? null;
const canonical = () => document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null;

const SEO: Seo = { title: "Про клуб — DnA Club", description: "Опис сторінки", path: "/about" };

describe("useSeo", () => {
  it("sets the title, description, Open Graph tags and canonical link", () => {
    render(<Page {...SEO} />);

    expect(document.title).toBe("Про клуб — DnA Club");
    expect(meta('meta[name="description"]')).toBe("Опис сторінки");
    expect(meta('meta[property="og:title"]')).toBe("Про клуб — DnA Club");
    expect(meta('meta[property="og:description"]')).toBe("Опис сторінки");
    expect(meta('meta[property="og:url"]')).toBe("https://dnaclub.com.ua/about");
    expect(canonical()).toBe("https://dnaclub.com.ua/about");
  });

  it("always points at the production domain, whatever host the page is served from", () => {
    render(<Page {...SEO} path="/" />);
    expect(canonical()).toBe("https://dnaclub.com.ua/");
  });

  it("updates the existing tags in place rather than adding duplicates", () => {
    const { rerender } = render(<Page {...SEO} />);
    rerender(<Page {...SEO} title="Інша" description="Інший опис" path="/game-log" />);

    expect(document.title).toBe("Інша");
    expect(document.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(document.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(meta('meta[name="description"]')).toBe("Інший опис");
    expect(canonical()).toBe("https://dnaclub.com.ua/game-log");
  });

  it("marks a page noindex when asked, and lifts it again on the next page", () => {
    const { rerender } = render(<Page {...SEO} noindex />);
    expect(meta('meta[name="robots"]')).toBe("noindex");

    rerender(<Page {...SEO} />);
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("is indexable by default", () => {
    render(<Page {...SEO} />);
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
  });

  describe("on a prerendered page", () => {
    it("leaves the head alone until the live page takes over, then writes it", () => {
      document.title = "Те, що вже в HTML";
      document.body.innerHTML = '<div id="root" data-prerendered></div>';

      render(<Page {...SEO} />);
      expect(document.title).toBe("Те, що вже в HTML"); // not overwritten while the static copy is on screen

      document.body.innerHTML = ""; // main.tsx removes the static copy…
      window.dispatchEvent(new Event(PRERENDER_SWAPPED_EVENT)); // …and announces it
      expect(document.title).toBe("Про клуб — DnA Club");
      expect(canonical()).toBe("https://dnaclub.com.ua/about");
    });

    it("does not leave a listener behind if the page goes away first", () => {
      document.body.innerHTML = '<div id="root" data-prerendered></div>';
      const { unmount } = render(<Page {...SEO} />);
      unmount();
      document.body.innerHTML = "";
      window.dispatchEvent(new Event(PRERENDER_SWAPPED_EVENT));
      expect(document.title).toBe("");
    });

    it("applies right away when the page is not prerendered", () => {
      render(<Page {...SEO} />);
      expect(document.title).toBe("Про клуб — DnA Club");
    });
  });
});
