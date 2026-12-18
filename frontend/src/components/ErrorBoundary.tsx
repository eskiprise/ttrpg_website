import { Component, type ErrorInfo, type ReactNode } from "react";
import i18n from "../i18n";
import { PageShell } from "./PageShell";

interface Props {
  children: ReactNode;
  /** When this changes (the route, say), a boundary that has caught an error tries its children again. */
  resetKey?: string;
}

interface State {
  failed: boolean;
}

/**
 * Catches an error thrown while a page renders, instead of letting React unmount the whole
 * app into a blank screen. The usual causes: a bug on one page, or a lazily loaded page
 * whose file is gone because the site was redeployed since this tab was opened — which
 * reloading fixes, hence the button.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("A page failed to render", error, info.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <PageShell>
        <div role="alert">
          <h1 className="page-title">{i18n.t("crash.title")}</h1>
          <p className="mt-4 text-lg text-ink-muted">{i18n.t("crash.body")}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <button type="button" onClick={() => window.location.reload()}>
              {i18n.t("crash.reload")}
            </button>
            {/* A plain link, not <Link>: it is the way out when the router itself is what broke. */}
            <a href="/" className="inline-block hover:no-underline">
              <button type="button" className="secondary">
                {i18n.t("crash.home")}
              </button>
            </a>
          </div>
        </div>
      </PageShell>
    );
  }
}
