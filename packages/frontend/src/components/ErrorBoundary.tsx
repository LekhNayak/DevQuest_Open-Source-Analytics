import React from 'react';
import { AlertCircle } from 'lucide-react';

interface Props {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export default class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="flex flex-col items-center justify-center py-24 px-4 text-center">
            <div className="h-14 w-14 rounded-[12px] border-2 border-black bg-surface neo-shadow flex items-center justify-center mb-4">
              <AlertCircle className="h-7 w-7 text-black" />
            </div>
            <p className="text-black font-black font-display mb-1">Something went wrong</p>
            <p className="text-sm text-gray-500 font-body mb-4 max-w-sm">
              {this.state.error?.message ?? 'An unexpected error occurred.'}
            </p>
            <button
              onClick={() => this.setState({ hasError: false, error: undefined })}
              className="text-sm font-bold text-brand hover:underline"
            >
              Try again
            </button>
          </div>
        )
      );
    }
    return this.props.children;
  }
}
