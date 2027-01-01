import { memo } from "react";
import { FilterChoice, Strip } from "@/components/ContentFilters";
import { FilterSelect } from "@/components/FilterSelect";
import { canReturn, houseSource, type SearchKind } from "@/search-route";
import { chipScopes, chooseScope, isChosen, type SearchScope } from "@/search-scope";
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
    // A press on the chosen kind takes it back (chooseScope).
    const choose = (value: SearchKind | undefined) => {
      const item = kinds.find((kind) => kind.value === value);
      if (item) onChange(chooseScope(scope, item));
    };
    return (
      <Strip label="Narrow the results">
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
        />
        <FilterChoice
          label="Kind"
          value={chosen?.value}
          onChange={choose}
          onClear={() => choose(chosen?.value)}
          options={kinds}
        />
      </Strip>
    );
  },
  (before, after) =>
    before.scope.kind === after.scope.kind &&
    before.scope.source === after.scope.source &&
    before.onChange === after.onChange,
);
