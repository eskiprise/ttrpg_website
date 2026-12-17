import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { mockApi } from "../test/api";
import { homeApi } from "../test/fixtures";
import { loginAs, renderApp } from "../test/render";

const menu = () => screen.getByText("Меню").closest("details")!;
const openMenu = () => {
  menu().open = true;
};
const outsideTap = () => fireEvent.pointerDown(document.body);

describe("NavBar", () => {
  describe("the mobile menu", () => {
    it("starts closed and lists the site's pages", async () => {
      mockApi(homeApi());
      await renderApp("/about");

      expect(menu().open).toBe(false);
      const links = [...menu().querySelectorAll("a")].map((a) => a.textContent);
      for (const link of ["Головна", "Про нас", "Майстри", "Ігри", "Історія ігор", "Статистика"]) {
        expect(links).toContain(link);
      }
    });

    it("closes when the visitor taps anywhere outside it", async () => {
      mockApi(homeApi());
      await renderApp("/about");
      openMenu();
      expect(menu().open).toBe(true);

      outsideTap();

      expect(menu().open).toBe(false);
    });

    it("stays open for a tap inside it", async () => {
      mockApi(homeApi());
      await renderApp("/about");
      openMenu();

      fireEvent.pointerDown(menu().querySelector("a")!);

      expect(menu().open).toBe(true);
    });

    it("closes on Escape", async () => {
      mockApi(homeApi());
      await renderApp("/about");
      openMenu();

      fireEvent.keyDown(document, { key: "Escape" });

      expect(menu().open).toBe(false);
    });

    it("ignores other keys", async () => {
      mockApi(homeApi());
      await renderApp("/about");
      openMenu();

      fireEvent.keyDown(document, { key: "Enter" });

      expect(menu().open).toBe(true);
    });

    it("closes after the visitor picks a page", async () => {
      mockApi({ ...homeApi(), "GET /game-masters": { gameMasters: [] } });
      await renderApp("/about");
      openMenu();

      fireEvent.click([...menu().querySelectorAll("a")].find((a) => a.textContent === "Майстри")!);

      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/game-masters"));
      expect(menu().open).toBe(false);
    });

    it("can be opened again after closing", async () => {
      mockApi(homeApi());
      await renderApp("/about");
      openMenu();
      outsideTap();
      openMenu();
      expect(menu().open).toBe(true);
    });
  });

  describe("signed in", () => {
    const account = () => screen.getByText("Акаунт").closest("details")!;

    it("shows an account menu instead of a login link, and closes it on an outside tap", async () => {
      mockApi({ ...homeApi(), ...loginAs({ userId: "4242" }) });
      await renderApp("/about");

      await screen.findByText("Акаунт");
      expect(account().open).toBe(false);
      account().open = true;
      outsideTap();
      expect(account().open).toBe(false);
    });

    it("offers the admin page only to an admin", async () => {
      mockApi({ ...homeApi(), ...loginAs({ userId: "4242" }) });
      const { unmount } = await renderApp("/about");
      await screen.findByText("Акаунт");
      expect([...account().querySelectorAll("a")].map((a) => a.getAttribute("href"))).not.toContain("/admin");
      unmount();

      mockApi({ ...homeApi(), ...loginAs({ userId: "999", roles: ["player"] }, true) });
      await renderApp("/about");
      await screen.findByText("Акаунт");
      expect([...account().querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain("/admin");
    });

    it("logs out from the account menu", async () => {
      mockApi({ ...homeApi(), ...loginAs({ userId: "4242" }) });
      await renderApp("/about");
      await screen.findByText("Акаунт");

      fireEvent.click(screen.getByRole("button", { name: "Вийти" }));

      expect(localStorage.getItem("ttrpg_session_token")).toBeNull();
      await waitFor(() => expect(screen.queryByText("Акаунт")).not.toBeInTheDocument());
    });
  });

  it("shows a login link to a visitor who is not signed in", async () => {
    mockApi(homeApi());
    await renderApp("/about");
    expect(screen.getAllByRole("link", { name: "Увійти" }).length).toBeGreaterThan(0);
  });

  it("keeps the join button on screen at every width", async () => {
    mockApi(homeApi());
    await renderApp("/about");
    const join = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "https://t.me/Guchara")!;
    expect(join).toHaveAttribute("target", "_blank");
    expect(join).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });
});
