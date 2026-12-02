import { Fragment } from "react";
import { searchLocation } from "@/search";
import { ContentLink } from "./ContentLink";

/**
 * Names (a show's styles, its host) in one comma-joined line, each a link that searches everything for it. Each comma
 * stays with the name before it, so a wrapped line never starts with one.
 */
export function SearchNames({ names }: { names: readonly string[] }) {
  const unique = [...new Set(names)];
  return unique.map((name, index) => (
    <Fragment key={name}>
      <span className="whitespace-nowrap">
        <ContentLink
          href={searchLocation({ query: name, source: "All" })}
          title={`Search for ${name}`}
          // A touch's target reaches above and below the line without spacing wrapped lines apart.
          className="whitespace-normal touch:relative touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-3"
        >
          {name}
        </ContentLink>
        {index < unique.length - 1 && ","}
      </span>
      {index < unique.length - 1 && " "}
    </Fragment>
  ));
}
