import {
  Button,
  ButtonLink,
  Pagination,
  PaginationContent,
  PaginationItem,
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@avoid.quest/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { SelectList } from "@/components/SelectList";
import { plainClick } from "@/detail-navigation";

export function BrowsePagination({
  page,
  pages,
  previous,
  next,
  disabled,
  onNavigate,
  onSelectPage,
}: {
  page: number;
  pages?: number;
  previous?: string;
  next?: string;
  disabled: boolean;
  onNavigate: (href: string) => void;
  onSelectPage: (page: number) => void;
}) {
  if (pages ? pages < 2 : page < 2 && !next) return null;
  const step = (href: string | undefined, label: string, icon: ReactNode) => (
    <PaginationItem>
      {href && !disabled ? (
        <ButtonLink
          variant="ghost"
          size="icon"
          href={href}
          aria-label={label}
          onClick={plainClick(() => onNavigate(href))}
        >
          {icon}
        </ButtonLink>
      ) : (
        <Button variant="ghost" size="icon" disabled aria-label={label}>
          {icon}
        </Button>
      )}
    </PaginationItem>
  );
  return (
    <Pagination aria-label="Browse pages" className="mx-0 w-auto justify-start">
      <PaginationContent>
        {step(previous, "Previous page", <ChevronLeft aria-hidden="true" />)}
        <PaginationItem>
          <Select
            value={page}
            onValueChange={(value) => value && onSelectPage(value)}
            disabled={disabled || !pages}
          >
            <SelectTrigger
              aria-label="Page"
              // oxlint-disable-next-line shadcn/no-restyle -- The page one is on is said quietly between two arrows; kit has no quiet trigger.
              className="text-muted-foreground w-auto border-0"
            >
              <SelectValue>
                {pages ? `Page ${page} of ${pages}` : `Page ${page}`}
              </SelectValue>
            </SelectTrigger>
            <SelectList>
              {Array.from({ length: pages ?? page }, (_, index) => (
                <SelectItem key={index} value={index + 1}>
                  Page {index + 1}
                  {pages ? ` of ${pages}` : ""}
                </SelectItem>
              ))}
            </SelectList>
          </Select>
        </PaginationItem>
        {step(next, "Next page", <ChevronRight aria-hidden="true" />)}
      </PaginationContent>
    </Pagination>
  );
}
