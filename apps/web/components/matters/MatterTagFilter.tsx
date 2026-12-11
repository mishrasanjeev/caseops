"use client";

import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/Button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";

type TagOption = { id: string; name: string; slug: string };

type MatterTagFilterProps = {
  /** Selected tag ids (stable across a rename, unlike slugs). */
  value: string[];
  onChange: (next: string[]) => void;
  tags: TagOption[];
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
};

export function tagFilterLabel(value: string[], tags: TagOption[]): string {
  if (value.length === 0) return "All tags";
  if (value.length === 1) {
    return tags.find((tag) => tag.id === value[0])?.name ?? "1 tag";
  }
  return `${value.length} tags`;
}

/**
 * Multi-select tag filter for the Matters list. A Matter matches when it
 * carries any selected tag (GET /api/matters/?tags=<id>,<id>). The menu always
 * says why it has no options instead of opening empty.
 */
export function MatterTagFilter({
  value,
  onChange,
  tags,
  isPending,
  isError,
  onRetry,
}: MatterTagFilterProps) {
  const selected = new Set(value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full min-w-0 justify-between font-normal"
          aria-label="Tag filter"
          data-testid="matter-tag-filter"
        >
          <span className="truncate">{tagFilterLabel(value, tags)}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-64 bg-white p-1 text-[var(--color-ink)]"
        data-testid="matter-tag-filter-menu"
      >
        {isPending ? (
          <DropdownMenuItem disabled>Loading tags…</DropdownMenuItem>
        ) : isError ? (
          <DropdownMenuItem onSelect={onRetry}>
            Could not load tags. Try again
          </DropdownMenuItem>
        ) : tags.length === 0 ? (
          <p className="px-2.5 py-2 text-sm text-[var(--color-mute)]" data-testid="matter-tag-filter-empty">
            No tags yet. Owners and admins create them under Manage tags or while
            editing a matter.
          </p>
        ) : (
          <>
            <div
              className="max-h-[13.5rem] overflow-y-auto overscroll-contain scrollbar-none"
              data-testid="matter-tag-filter-list"
            >
              {tags.map((tag) => (
                <DropdownMenuCheckboxItem
                  key={tag.id}
                  checked={selected.has(tag.id)}
                  // Keep the menu open so several tags can be chosen.
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked
                        ? [...value, tag.id]
                        : value.filter((id) => id !== tag.id),
                    )
                  }
                >
                  {tag.name}
                </DropdownMenuCheckboxItem>
              ))}
            </div>
            {value.length > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onChange([])}>Clear tags</DropdownMenuItem>
              </>
            ) : null}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
