import { render } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Renders the whole app at `path`, exactly as main.tsx wires it (router, theme, auth),
 * with a little probe that exposes the current route as [data-testid="location"].
 *
 * Modules are re-imported for every render: Home keeps a module-level cache of its last
 * load, and the page-settled tracker is module state too — neither may leak between tests.
 * (They have to come from one fresh module graph together, or the auth context a page
 * reads would not be the one the provider supplies.)
 */
export async function renderApp(path = "/") {
  vi.resetModules();
  const [{ MemoryRouter, useLocation }, { default: App }, { AuthProvider }, { ThemeProvider }] = await Promise.all([
    import("react-router-dom"),
    import("../App"),
    import("../auth/AuthContext"),
    import("../theme/ThemeContext"),
  ]);

  function LocationProbe() {
    const { pathname } = useLocation();
    return <span data-testid="location">{pathname}</span>;
  }

  return render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <AuthProvider>
          <App />
          <LocationProbe />
        </AuthProvider>
      </ThemeProvider>
    </MemoryRouter>
  );
}

/** Pretends a member is logged in: a stored session token, accepted by GET /me. */
export function loginAs(user: { userId: string; firstName?: string; roles?: string[] }, isAdmin = false) {
  localStorage.setItem("ttrpg_session_token", "test-token");
  return {
    "GET /me": { user: { lastName: "", firstName: "Олена", roles: ["player"], ...user }, isAdmin },
  };
}
