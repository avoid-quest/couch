import { memo } from "react";
import { ToggleGroup, ToggleGroupItem } from "@avoid.quest/ui";
import { choiceTabIndex } from "@/components/ChoiceGroup";
import { underlined } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { canReturn, houseSource, type SearchKind } from "@/search";
import { chipScopes, chooseScope, isChosen, type SearchScope } from "@/search-palette";
import { sourceOrder } from "./search-groups";

const everywhere = "All";

/**
 * What the results are narrowed to, as one row that never changes with what is found: the source, then the kinds, each
 * pressed again to take it back.
 */
export const SearchFilters = memo(
  function SearchFilters({
    scope,
    onChange,
  }: {
    scope: SearchScope;
    onChange: (scope: SearchScope) => void;
  }) {
    const kinds = chipScopes(scope).flatMap((item) =>
      item.kind ? [{ ...item, value: item.kind }] : [],
    );
    const chosen = kinds.find((item) => isChosen(scope, item));
    const choose = (value?: SearchKind) => {
      const item = kinds.find((kind) => kind.value === (value ?? scope.kind));
      if (item) onChange(chooseScope(scope, item));
    };
    return (
      <div
        data-nav-row
        role="group"
        aria-label="Narrow the results"
        className="flex min-w-0 items-center gap-2"
      >
        <FilterSelect
          label="Source"
          value={scope.source}
          onChange={(source) => onChange({ kind: scope.kind, source })}
          options={[
            { value: everywhere, label: "All sources" },
            ...[houseSource, ...sourceOrder]
              .filter((source) => canReturn(source, scope.kind))
              .map((source) => ({ value: source, label: source })),
          ]}
          className="shrink-0"
        />
        {/* Its padding keeps the focus' outline clear of the clip. */}
        <ToggleGroup
          aria-label="Kind"
          spacing={1}
          loopFocus={false}
          value={chosen ? [chosen.value] : []}
          onValueChange={([next]) => choose(next)}
          className="-my-1 min-w-0 flex-nowrap overflow-x-auto py-1 [scrollbar-width:none]"
        >
          {kinds.map((kind) => (
            <ToggleGroupItem
              key={kind.value}
              value={kind.value}
              tabIndex={choiceTabIndex(kinds, chosen?.value ?? "", kind.value)}
              className={underlined}
            >
              {kind.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
    );
  },
  (before, after) =>
    before.scope.kind === after.scope.kind &&
    before.scope.source === after.scope.source &&
    before.onChange === after.onChange,
);
