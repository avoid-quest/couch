import {
  Component,
  lazy,
  Suspense,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { DidntLoad } from "./Problem";

/** How to make the part ready for a next try, by the error it failed with. */
const renewals = new WeakMap<Error, () => void>();

/**
 * Loads a part of the page on demand, inside a LoadBoundary. React.lazy keeps a failure forever, so the part is renewed,
 * but only once the boundary has the error: React first draws again by itself, and would ask Core without end.
 * `lateParts` (vite.config.ts) makes Safari ask again too.
 */
function lazyComponent<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let resolved: ComponentType<Props> | undefined;
  let loading: Promise<{ default: ComponentType<Props> }> | undefined;
  const fetchPart = () =>
    (loading ??= load().then(
      (component) => {
        resolved = component;
        return { default: component };
      },
      (cause: unknown) => {
        loading = undefined;
        const error = new Error(
          "This didn't load. Check that you're on the same Wi-Fi, then try again.",
          { cause },
        );
        renewals.set(error, () => {
          Current = lazy(fetchPart);
        });
        throw error;
      },
    ));
  let Current = lazy(fetchPart);
  function LazyPart(props: Props) {
    // Once preloaded or loaded before, render synchronously so a press or focus never waits a frame.
    const Loaded = resolved ?? Current;
    return <Loaded {...props} />;
  }
  LazyPart.preload = () => {
    if (!resolved) void fetchPart().catch(() => {});
  };
  return LazyPart;
}

export function lazyPart<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  return lazyComponent(() => load().then((loaded) => loaded.default));
}

export function lazyNamed<Module, Props extends object>(
  load: () => Promise<Module>,
  pick: (loaded: Module) => ComponentType<Props>,
) {
  return lazyComponent(() => load().then(pick));
}

type BoundaryProps = {
  title: string;
  page?: boolean;
  fallback?: ReactNode;
  /** Wraps the failure message inside a panel's own surface when needed. */
  wrapError?: (content: ReactNode) => ReactNode;
  /** Handles the failure elsewhere (for example, a notice line when a dialog couldn't open) instead of drawing inline. */
  onError?: (error: unknown) => void;
  children: ReactNode;
};

/** Catches a part that failed to load (offline, or after an update) and lets the user try again without losing the page. */
export class LoadBoundary extends Component<BoundaryProps, { error: unknown }> {
  override state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    renewals.get(error)?.();
    this.props.onError?.(error);
  }
  override render() {
    if (this.state.error) {
      if (this.props.onError) return null;
      const message = (
        <DidntLoad
          page={this.props.page}
          title={this.props.title}
          error={this.state.error}
          onRetry={() => this.setState({ error: null })}
        />
      );
      return this.props.wrapError ? this.props.wrapError(message) : message;
    }
    return <Suspense fallback={this.props.fallback ?? null}>{this.props.children}</Suspense>;
  }
}
