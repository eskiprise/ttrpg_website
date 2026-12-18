import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { deferred, fail, mockApi } from "../test/api";
import { homeApi } from "../test/fixtures";
import { loginAs, renderApp } from "../test/render";

const quiet = { ...homeApi(), "GET /media": { items: [] } };
const TOKEN = "ttrpg_session_token";

describe("a session the API ends", () => {
  it("signs the visitor out wherever they are, when any request with their token gets a 401", async () => {
    mockApi({
      ...quiet,
      ...loginAs({ userId: "4242" }),
      "GET /game-log/p1": () => fail(401, "You are no longer in the club chat"),
      "GET /game-log/p1/comments": { comments: [] },
    });
    await renderApp("/game-log/p1"); // a public page: the token is sent so a member gets real names

    await waitFor(() => expect(localStorage.getItem(TOKEN)).toBeNull());
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Увійти" }).length).toBeGreaterThan(0));
    expect(screen.queryByText("Акаунт")).not.toBeInTheDocument();
  });

  it("sends them from a members-only page to the login page", async () => {
    let meCalls = 0;
    mockApi({
      ...quiet,
      "GET /me": () => {
        meCalls += 1;
        // fine at startup, rejected the next time (the second read is the profile page's own)
        return meCalls === 1 ? { user: { userId: "4242", firstName: "Олена", lastName: "", roles: ["player"] }, isAdmin: false } : fail(401, "You are no longer in the club chat");
      },
    });
    localStorage.setItem(TOKEN, "test-token");

    await renderApp("/profile");

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/login"));
    expect(localStorage.getItem(TOKEN)).toBeNull();
  });

  it("keeps the session on any other failure — a server error is not a verdict on who they are", async () => {
    mockApi({
      ...quiet,
      ...loginAs({ userId: "4242" }),
      "GET /game-log/p1": () => fail(500, "Internal server error"),
      "GET /game-log/p1/comments": { comments: [] },
    });
    await renderApp("/game-log/p1");
    await screen.findByText("Internal server error");

    expect(localStorage.getItem(TOKEN)).toBe("test-token");
    expect(screen.getByText("Акаунт")).toBeInTheDocument();
  });

  it("keeps a visitor who was never signed in exactly as they were", async () => {
    mockApi({ ...quiet, "GET /game-log/p1": () => fail(401, "whatever"), "GET /game-log/p1/comments": { comments: [] } });
    await renderApp("/game-log/p1");
    await screen.findByText("whatever");
    expect(screen.getAllByRole("link", { name: "Увійти" }).length).toBeGreaterThan(0);
  });
});

describe("restoring a stored session at start-up", () => {
  it("signs in with a token the API accepts", async () => {
    mockApi({ ...quiet, ...loginAs({ userId: "4242" }) });
    await renderApp("/about");
    expect(await screen.findByText("Акаунт")).toBeInTheDocument();
  });

  it("forgets a token the API rejects", async () => {
    mockApi({ ...quiet, "GET /me": () => fail(401, "Invalid or expired session") });
    localStorage.setItem(TOKEN, "stale");
    await renderApp("/about");
    await waitFor(() => expect(localStorage.getItem(TOKEN)).toBeNull());
  });

  it("does not forget a token just because the page was closed before the answer came", async () => {
    const hold = deferred<unknown>();
    const api = mockApi({ ...quiet, "GET /me": () => hold.promise });
    localStorage.setItem(TOKEN, "test-token");

    const view = await renderApp("/about");
    await waitFor(() => expect(api.requests()).toContain("GET /me"));
    view.unmount(); // the provider goes away with the request still out

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(localStorage.getItem(TOKEN)).toBe("test-token");
    expect(api.fetch.mock.calls.find(([url]) => String(url).endsWith("/me"))![1].signal.aborted).toBe(true);
  });
});
