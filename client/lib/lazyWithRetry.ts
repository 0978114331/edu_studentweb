import { Component, type ReactNode } from 'react';

export function calculateRetryDelayMs(attempt: number, baseMs = 450): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(3000, baseMs * safeAttempt);
}

export async function importWithRetry<T>(
  importer: () => Promise<T>,
  maxRetries = 3,
  baseDelayMs = 450
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      return await importer();
    } catch (err) {
      lastError = err;
      if (attempt > maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, calculateRetryDelayMs(attempt, baseDelayMs)));
    }
  }
  throw lastError;
}

interface ChunkErrorBoundaryProps {
  fallback?: ReactNode;
  children: ReactNode;
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
}

export class ChunkErrorBoundary extends Component<ChunkErrorBoundaryProps, ChunkErrorBoundaryState> {
  state: ChunkErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChunkErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch() {
    // Non-fatal boundary for optional or lazy UI chunks
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}
