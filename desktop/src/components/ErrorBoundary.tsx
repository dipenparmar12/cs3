import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './ui';
import { rendererFailure } from '../utils/rendererFailure';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Unhandled UI Error caught by ErrorBoundary:', error, errorInfo);
    const { stack, errorName } = rendererFailure(error);
    void window.cloudstream?.reportRendererError('react_boundary', stack, errorName).catch(() => undefined);
    this.setState({ errorInfo });
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: '2rem',
            margin: '2rem auto',
            maxWidth: '600px',
            background: 'var(--bg-card)',
            border: '1px solid var(--status-error)',
            borderRadius: 'var(--radius-md)',
            color: 'var(--text-main)',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <AlertTriangle size={28} style={{ color: '#ef4444' }} />
            <h2 style={{ fontSize: '1.2rem', fontWeight: 700, margin: 0 }}>
              {this.props.fallbackTitle || 'Something went wrong loading this view'}
            </h2>
          </div>

          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted, #94a3b8)', margin: 0 }}>
            An unexpected rendering error occurred. You can reset the view or switch tabs.
          </p>

          {this.state.error && (
            <div
              style={{
                background: 'var(--surface-sunken)',
                padding: '0.75rem 1rem',
                borderRadius: '8px',
                fontFamily: 'monospace',
                fontSize: '0.78rem',
                color: 'var(--status-error)',
                overflowX: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {this.state.error.toString()}
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
            <Button variant="prominent" icon={RefreshCw} onClick={this.handleReset} ><span>Try Again</span></Button>
            <button
              onClick={() => {
                if (window.cloudstream?.reloadApp) {
                  window.cloudstream.reloadApp();
                } else {
                  window.location.reload();
                }
              }}
              className="btn btn-secondary"
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
            >
              <RefreshCw size={16} />
              <span>Reload App (F5)</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
