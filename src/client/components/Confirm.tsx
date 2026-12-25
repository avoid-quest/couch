import { useRef, type ComponentProps, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@avoid.quest/ui";
import { Button } from "@/components/ui/button";
import { LayerActions } from "./Layer";

type Question = {
  title: ReactNode;
  description: ReactNode;
  /** What the button that does it says. */
  verb: ReactNode;
  destructive?: boolean;
  /** Why it didn't work. */
  children?: ReactNode;
};

/** Asks before something that Undo can't take back. While `busy` it stays, and `onConfirm` closes it. */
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
  ...props
}: Question & {
  open: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
} & Omit<ComponentProps<typeof AlertDialogContent>, "title">) {
  // What it asks about is gone as soon as it is answered, and it still says so while it fades.
  const asked = useRef<Question | null>(null);
  if (open) asked.current = { title, description, verb, destructive, children };
  const question = asked.current;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <AlertDialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md" {...props}>
        <div className="flex flex-col gap-1.5">
          <AlertDialogTitle>{question?.title}</AlertDialogTitle>
          <AlertDialogDescription>{question?.description}</AlertDialogDescription>
        </div>
        {question?.children}
        <LayerActions>
          <AlertDialogCancel variant="ghost" disabled={busy}>
            Cancel
          </AlertDialogCancel>
          <Button
            variant={question?.destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={onConfirm}
          >
            {question?.verb}
          </Button>
        </LayerActions>
      </AlertDialogContent>
    </AlertDialog>
  );
}
