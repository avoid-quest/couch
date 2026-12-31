import { KeyboardSensor, PointerSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { GripVertical } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Button } from "@avoid.quest/ui";
export { applyIdOrder, reorderedIds } from "./order";

// One sensor set for every sortable surface: pointer and touch need a drag
// distance or hold so clicks pass through, and the keyboard sensor keeps
// reordering usable from the TV remote's directional keys.
export function useDndSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

export type RowDrag = {
  setNodeRef: (node: HTMLElement | null) => void;
  style: CSSProperties;
  handle: ReactNode;
  isDragging: boolean;
};

// Render-prop wrapper so each surface keeps its own row markup and only adds
// the ref, transform style and a keyboard-reachable drag handle.
export function SortableRow({
  id,
  label,
  pageFirst = false,
  children,
}: {
  id: string;
  label: string;
  /** Its handle is where the page starts. */
  pageFirst?: boolean;
  children: (drag: RowDrag) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  return (
    <>
      {children({
        setNodeRef,
        isDragging,
        style: {
          transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
          transition,
          zIndex: isDragging ? 20 : undefined,
        },
        handle: (
          <Button
            variant="ghost"
            size="icon"
            className="cursor-grab touch-none text-muted-foreground hover:text-foreground"
            aria-label={label}
            data-page-first={pageFirst || undefined}
            {...attributes}
            {...listeners}
          >
            <GripVertical aria-hidden="true" />
          </Button>
        ),
      })}
    </>
  );
}
