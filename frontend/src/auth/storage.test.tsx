import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fail, mockApi } from "../test/api";
import { blockStorage } from "../test/blockedStorage";
import { AuthProvider, useAuth } from "./AuthContext";

const TOKEN = "ttrpg_session_token";
const LOGIN = { token: "fresh-token", user: { userId: "4242", firstName: "Олена", lastName: "", roles: ["player"] }, isAdmin: false };

function Probe() {
  const { loading, userId, loginWithTelegram, logout } = useAuth();
  return (
    <div>
      <span data-testid="who">{loading ? "loading" : (userId ?? "guest")}</span>
      <button type="button" onClick={() => void loginWithTelegram({ id: 4242 })}>
        увійти
      </button>
      <button type="button" onClick={logout}>
        вийти
      </button>
    </div>
  );
}
const show = () => render(<AuthProvider><Probe /></AuthProvider>);
const who = () => screen.getByTestId("who");

describe("the session in the browser's storage", () => {
  it("is kept on login, and used on the next visit", async () => {
    const api = mockApi({ "POST /auth/telegram": LOGIN, "GET /me": { user: LOGIN.user, isAdmin: false } });
    const first = show();
    await waitFor(() => expect(who()).toHaveTextContent("guest"));
    await userEvent.click(screen.getByRole("button", { name: "увійти" }));
    await waitFor(() => expect(who()).toHaveTextContent("4242"));
    expect(localStorage.getItem(TOKEN)).toBe("fresh-token");
    first.unmount();

    show();
    await waitFor(() => expect(who()).toHaveTextContent("4242"));
    expect(api.requests()).toContain("GET /me");
  });

  it("is forgotten on logout", async () => {
    localStorage.setItem(TOKEN, "old-token");
    mockApi({ "GET /me": { user: LOGIN.user, isAdmin: false } });
    show();
    await waitFor(() => expect(who()).toHaveTextContent("4242"));

    await userEvent.click(screen.getByRole("button", { name: "вийти" }));

    expect(who()).toHaveTextContent("guest");
    expect(localStorage.getItem(TOKEN)).toBeNull();
  });

  it("is dropped when the API no longer accepts it", async () => {
    localStorage.setItem(TOKEN, "stale-token");
    mockApi({ "GET /me": () => fail(401, "Invalid or expired session") });
    show();
    await waitFor(() => expect(who()).toHaveTextContent("guest"));
    expect(localStorage.getItem(TOKEN)).toBeNull();
  });

  it("is still ended in memory when the browser won't let it be removed from storage", async () => {
    localStorage.setItem(TOKEN, "stale-token");
    mockApi({ "GET /me": () => fail(401, "Invalid or expired session") });
    const removeItem = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    try {
      show();
      await waitFor(() => expect(who()).toHaveTextContent("guest"));
    } finally {
      removeItem.mockRestore();
    }
  });

  describe("when the browser refuses the page its storage", () => {
    it("opens as a guest instead of crashing, and doesn't ask the API who it is", async () => {
      const api = mockApi({ "GET /me": { user: LOGIN.user, isAdmin: false } });
      const lift = blockStorage();
      try {
        show();
        await waitFor(() => expect(who()).toHaveTextContent("guest"));
      } finally {
        lift();
      }
      expect(api.requests()).not.toContain("GET /me");
    });

    it("lets them log in anyway — the session just lasts until the page is closed", async () => {
      mockApi({ "POST /auth/telegram": LOGIN });
      const lift = blockStorage();
      try {
        show();
        await waitFor(() => expect(who()).toHaveTextContent("guest"));

        await userEvent.click(screen.getByRole("button", { name: "увійти" }));

        await waitFor(() => expect(who()).toHaveTextContent("4242"));
      } finally {
        lift();
      }
      expect(localStorage.getItem(TOKEN)).toBeNull(); // nothing was kept
    });

    it("lets them log out", async () => {
      mockApi({ "POST /auth/telegram": LOGIN });
      const lift = blockStorage();
      try {
        show();
        await userEvent.click(await screen.findByRole("button", { name: "увійти" }));
        await waitFor(() => expect(who()).toHaveTextContent("4242"));

        await userEvent.click(screen.getByRole("button", { name: "вийти" }));

        expect(who()).toHaveTextContent("guest");
      } finally {
        lift();
      }
    });

    it("ends the session in memory when the API turns it down, without a storage to clean", async () => {
      mockApi({ "POST /auth/telegram": LOGIN });
      const lift = blockStorage();
      try {
        show();
        await userEvent.click(await screen.findByRole("button", { name: "увійти" }));
        await waitFor(() => expect(who()).toHaveTextContent("4242"));

        window.dispatchEvent(new Event("auth:expired"));

        await waitFor(() => expect(who()).toHaveTextContent("guest"));
      } finally {
        lift();
      }
    });
  });
});
