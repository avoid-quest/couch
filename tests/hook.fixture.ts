import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

Object.assign(globalThis, {
  window: globalThis,
  IS_REACT_ACT_ENVIRONMENT: true,
});

function emptyPage(): Element {
  const body = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
  });
  const page = Object.assign(new EventTarget(), {
    nodeType: 9,
    body,
    activeElement: body,
  });
  const view = { document: page, HTMLIFrameElement: class {} };
  const element: unknown = Object.assign(body, {
    ownerDocument: Object.assign(page, { defaultView: view }),
  });
  // oxlint-disable-next-line typescript/consistent-type-assertions -- React asks for a whole element, and a hook that draws nothing needs only this much of one.
  return element as Element;
}

export function renderHook<Props>(
  useHook: (props: Props) => unknown,
  first: Props,
  within = (hook: ReactNode) => hook
) {
  const root = createRoot(emptyPage());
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
