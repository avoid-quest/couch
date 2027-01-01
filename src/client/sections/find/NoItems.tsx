import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@avoid.quest/ui";

export const filterAfter = 20;

export function NoItems({
  filter,
  onClear,
}: {
  filter: string;
  onClear: () => void;
}) {
  return (
    <Empty className="my-6">
      <EmptyHeader>
        <EmptyTitle>
          {filter ? "No matching items" : "No items available"}
        </EmptyTitle>
        <EmptyDescription>
          {filter
            ? "Try another name or clear the filter to see this list."
            : "This collection has no available items."}
        </EmptyDescription>
      </EmptyHeader>
      {filter && (
        <Button variant="ghost" onClick={onClear}>
          Clear filter
        </Button>
      )}
    </Empty>
  );
}
