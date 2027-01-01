import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "@tanstack/react-router";
import { NowPlayingBar } from "@avoid.quest/ui";
import { returnLostFocus } from "./bottom-bar";
import { useNotice, type Shown } from "./NoticeLine";

/** The one bar at the foot of every page, for whatever plays. What Couch has to say stands in the title's place. */
export function BarFrame({
  news,
  onOpen,
  title,
  children,
  ...props
}: Omit<ComponentProps<typeof NowPlayingBar>, "notice" | "render" | "children"> & {
  /** Its controls in the middle; who only listens has none. */
  children?: ReactNode;
  news?: Shown;
  /** What a press on the picture and the title does. */
  onOpen: () => void;
}) {
  const router = useRouter();
  const notice = useNotice(news);
  // React focus events include this bar's portalled popovers and sheets.
  const focusWithin = useRef(false);
  // Stop removes the focused bar; the player hides it as it opens.
  useLayoutEffect(
    () => () => {
      if (focusWithin.current) returnLostFocus(router);
    },
    [router],
  );
  return (
    <NowPlayingBar
      {...props}
      data-now-playing
      className="px-(--gutter)"
      title={title}
      notice={notice}
      render={<button type="button" aria-label={`Open player: ${title}`} onClick={onOpen} />}
      onFocusCapture={() => void (focusWithin.current = true)}
      onBlurCapture={() => void (focusWithin.current = false)}
    >
      {children}
    </NowPlayingBar>
  );
}

/** Its picture, as large on every page, whole. */
export const barPicture =
  "rounded-sm [--cover-h:3rem] [--cover-w:4.75rem] @xl/now-playing-bar:[--cover-h:3.5rem] @xl/now-playing-bar:[--cover-w:6.25rem]";
