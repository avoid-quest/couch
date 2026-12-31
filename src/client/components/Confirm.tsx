import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import {
  Button,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@avoid.quest/ui";
import { useDesktop } from "@/useDesktop";

type Question = {
  title: ReactNode;
  description: ReactNode;
  /** What the button that does it says: Remove, never OK. */
  verb: ReactNode;
  /** It removes something, so its button is red. */
  destructive?: boolean;
  /** Why it didn't work. */
  children?: ReactNode;
};

/**
 * Asks before something that Undo can't take back, at the button that asked; from below where there is no mouse. While
 * `busy` it stays, and `onConfirm` closes it.
 */
export function Confirm({
  open,
  busy = false,
  onCancel,
  onConfirm,
  title,
  description,
  verb,
  destructive = false,
  children,
  finalFocus,
  "data-tv-local-only": tvLocalOnly,
}: Question & {
  open: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  finalFocus?: ComponentProps<typeof SheetContent>["finalFocus"];
  "data-tv-local-only"?: boolean | "";
}) {
  const desktop = useDesktop();
  const cancel = useRef<HTMLButtonElement>(null);
  // What it asks about is gone as soon as it is answered, and it still says so while it fades.
  const asked = useRef<Question | null>(null);
  if (open) asked.current = { title, description, verb, destructive, children };
  const question = asked.current;
  // The button that was pressed, or after a menu closed the one with the focus. The press comes first: Safari focuses no
  // pressed button, but the panel around it.
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    const note = ({ target }: MouseEvent) => {
      pressed.current = target instanceof Element ? target.closest("button") : null;
    };
    window.addEventListener("click", note, true);
    return () => window.removeEventListener("click", note, true);
  }, []);
  const asker = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) {
    const focused = document.activeElement;
    asker.current = pressed.current?.isConnected
      ? pressed.current
      : focused !== document.body
        ? focused
        : null;
  }
  wasOpen.current = open;

  const change = (next: boolean) => {
    if (!next && !busy) onCancel();
  };
  const surface = {
    role: "alertdialog",
    initialFocus: cancel,
    finalFocus: finalFocus ?? (() => (asker.current instanceof HTMLElement ? asker.current : true)),
    "data-tv-local-only": tvLocalOnly,
  } as const;
  const verbButton = (
    <Button
      variant={question?.destructive ? "destructive" : "default"}
      size={desktop ? "default" : "lg"}
      disabled={busy}
      onClick={onConfirm}
    >
      {question?.verb}
    </Button>
  );
  const cancelButton = (
    <Button ref={cancel} variant="secondary" size={desktop ? "default" : "lg"} disabled={busy} />
  );
  if (desktop)
    return (
      <Popover open={open} onOpenChange={change} modal="trap-focus">
        <PopoverContent
          {...surface}
          anchor={asker}
          align="start"
          collisionPadding={16}
          className="w-80 gap-4 p-4 text-body"
        >
          <div className="grid gap-1">
            <PopoverTitle className="font-semibold wrap-anywhere">{question?.title}</PopoverTitle>
            <PopoverDescription className="text-pretty">{question?.description}</PopoverDescription>
          </div>
          {question?.children}
          <div className="flex flex-wrap gap-2">
            {verbButton}
            <PopoverClose render={cancelButton}>Cancel</PopoverClose>
          </div>
        </PopoverContent>
      </Popover>
    );
  return (
    <Sheet open={open} onOpenChange={change}>
      <SheetContent
        {...surface}
        side="bottom"
        showCloseButton={false}
        className="rounded-t-lg px-(--gutter) pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-body"
      >
        <div className="grid gap-1">
          <SheetTitle className="wrap-anywhere">{question?.title}</SheetTitle>
          <SheetDescription className="text-body text-pretty">
            {question?.description}
          </SheetDescription>
        </div>
        {question?.children}
        <div className="grid grid-cols-2 gap-2">
          {verbButton}
          <SheetClose render={cancelButton}>Cancel</SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
