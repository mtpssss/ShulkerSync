import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Application section failed to render:', error, errorInfo);
  }

  private retry = () => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <main className="flex min-h-screen items-center justify-center bg-bg-primary p-6">
        <section className="w-full max-w-lg rounded-2xl border border-border-primary bg-bg-secondary p-6 shadow-2xl">
          <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-semantic-warning/10 text-semantic-warning">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold text-text-primary">This section could not be displayed</h1>
          <p className="mt-2 text-sm text-text-secondary">
            ShulkerSync hit an unexpected rendering error. Your saved server data has not been changed.
          </p>
          <pre className="mt-4 max-h-32 overflow-auto rounded-lg bg-bg-primary p-3 text-xs text-text-muted">
            {this.state.error.message}
          </pre>
          <Button className="mt-5" onClick={this.retry} leftIcon={<RefreshCw className="h-4 w-4" />}>
            Try again
          </Button>
        </section>
      </main>
    );
  }
}
