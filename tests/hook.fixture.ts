import "./dom.fixture";
import { act, createElement, type ReactNode } from "react";

const { createRoot } = await import("react-dom/client");

export function renderHook<Props>(
  useHook: (props: Props) => unknown,
  first: Props,
  within = (hook: ReactNode) => hook
) {
  const root = createRoot(document.createElement("div"));
  const Probe = ({ props }: { props: Props }) => {
    useHook(props);
    return null;
  };
  const render = (props: Props) => {
    act(() => {
      root.render(within(createElement(Probe, { props })));
    });
  };
  render(first);
  return {
    render,
    end: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}
