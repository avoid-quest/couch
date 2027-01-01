import { useRef, useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@avoid.quest/ui";
import { cn } from "@/lib/utils";
import { focusPageControl } from "@/navigation";
import { searchEverywhere, type PageField } from "@/page-field";
import { isLink } from "@/search-route";
import { isTouch, isTvPresentation } from "@/session/presentation";
import { ClearField, SearchToken } from "./SearchFieldParts";

/** The field on a page that holds a lot: it looks there. Its tag, or Backspace while it is empty, makes it look everywhere. */
export function HereSearch({
  page: { label, value: found, onChange, onEnter },
  className,
}: {
  page: PageField;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  // What the page looks for comes back by its address, a moment later: meanwhile the field keeps what is typed, and its caret.
  const [typed, setTyped] = useState<string>();
  const value = typed ?? found;
  const change = (next: string) => {
    if (typed !== undefined) setTyped(next);
    onChange(next);
  };
  return (
    <form
      role="search"
      aria-label={`Search in ${label}`}
      className={cn("min-w-0", className)}
      onSubmit={(event) => {
        event.preventDefault();
        onEnter?.();
        if (isTouch()) input.current?.blur();
      }}
    >
      <InputGroup className="glass pr-0">
        <InputGroupAddon className="shrink-0 pl-1.5">
          <SearchToken
            label={label}
            hint="Search everywhere"
            isReached={isTvPresentation()}
            onRemove={() => searchEverywhere()}
          />
        </InputGroupAddon>
        <InputGroupInput
          ref={input}
          id="media-search"
          data-remote-field="find"
          type="search"
          aria-label={`Search in ${label}`}
          placeholder="Search here"
          autoComplete="off"
          maxLength={200}
          className="h-full min-w-0 [&::-webkit-search-cancel-button]:hidden"
          value={value}
          onFocus={() => setTyped(found)}
          onBlur={() => setTyped(undefined)}
          // A link is no word of this page's: everywhere it plays.
          onChange={({ target }) =>
            isLink(target.value) ? searchEverywhere(target.value) : change(target.value)
          }
          onKeyDown={(event) => {
            const { selectionStart, form } = event.currentTarget;
            // A remote's arrows leave the text at either end, for the tag and for Clear, and go on to the page.
            const buttons = [...(form?.querySelectorAll("button") ?? [])];
            const beside =
              (event.key === "ArrowLeft" && selectionStart === 0 && buttons[0]) ||
              (event.key === "ArrowRight" &&
                value &&
                selectionStart === value.length &&
                buttons[1]);
            if (isTvPresentation() && beside) {
              event.preventDefault();
              beside.focus();
            } else if (event.key === "ArrowDown") {
              const page = document.querySelector<HTMLElement>("[data-page]");
              if (!page) return;
              event.preventDefault();
              focusPageControl(page);
            } else if (event.key === "Backspace" && !value) {
              event.preventDefault();
              searchEverywhere();
            } else if (event.key === "Escape" && !isTvPresentation()) {
              event.preventDefault();
              if (value) change("");
              else input.current?.blur();
            }
          }}
        />
        {value && <ClearField onClear={() => (change(""), input.current?.focus())} />}
      </InputGroup>
    </form>
  );
}
