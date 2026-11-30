import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';

type ErrorBoundaryProps = {
  children: ReactNode;
  /** Headline shown if the wrapped view throws. */
  title?: string;
  /** Short explanation under the headline. */
  message?: string;
  retryLabel?: string;
  /** Optional secondary action, e.g. navigating back to a known-good tab. */
  extraAction?: { label: string; onClick: () => void };
  onReset?: () => void;
};

type ErrorBoundaryState = { error: Error | null };

/**
 * Catches render/lifecycle errors in a single view so a bad saved value can
 * never blank the whole app. The fallback offers a retry (the boundary resets
 * its own state) and an optional way back to a safe page.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[ErrorBoundary] view crashed:', error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const {
      title = 'Something went wrong on this page',
      message = 'Your club data is safe. Retry the page, or head back and keep playing.',
      retryLabel = 'Try again',
      extraAction,
    } = this.props;
    return <section className="view-error-fallback" role="alert">
      <span className="view-error-icon" aria-hidden="true"><TriangleAlert size={26} /></span>
      <div className="view-error-copy">
        <h2>{title}</h2>
        <p>{message}</p>
      </div>
      <div className="view-error-actions">
        {extraAction && <button type="button" className="outline-button" onClick={extraAction.onClick}>{extraAction.label}</button>}
        <button type="button" className="primary-button" onClick={this.reset}>{retryLabel}</button>
      </div>
    </section>;
  }
}
