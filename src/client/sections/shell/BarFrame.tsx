import { NowPlayingBar } from "@avoid.quest/ui";
import { useRouter } from "@tanstack/react-router";
import {
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";

import { returnLostFocus } from "./bottom-bar";
import { useNotice, type Shown } from "./NoticeLine";

export function BarFrame({
  news,
  onOpen,
  title,
  children,
  ...props
}: Omit<
  ComponentProps<typeof NowPlayingBar>,
  "notice" | "render" | "children"
> & {
  children?: ReactNode;
  news?: Shown;
  onOpen: () => void;
}) {
  const router = useRouter();
  const notice = useNotice(news);
  const focusWithin = useRef(false);
  // oxlint-disable-next-line avoid/no-unreasoned-state-sync -- A bar that goes with the focus in it gives the focus to the page.
  useLayoutEffect(
    () => () => {
      if (focusWithin.current) returnLostFocus(router);
    },
    [router]
  );
  return (
    <NowPlayingBar
      {...props}
      data-now-playing
      className="px-(--gutter)"
      title={title}
      notice={notice}
      render={
        <button
          type="button"
          aria-label={`Open player: ${title}`}
          onClick={onOpen}
        />
      }
      onFocusCapture={() => void (focusWithin.current = true)}
      onBlurCapture={() => void (focusWithin.current = false)}
    >
      {children}
    </NowPlayingBar>
  );
}

export const barPicture =
  "rounded-sm [--cover-h:3rem] [--cover-w:4.75rem] @xl/now-playing-bar:[--cover-h:3.5rem] @xl/now-playing-bar:[--cover-w:6.25rem]";
