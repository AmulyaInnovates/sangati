"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AREAS } from "@/data/ledger";

type Props = {
  selected: string[];
  onChange: (next: string[]) => void;
};

export function AreaPicker({ selected, onChange }: Props) {
  return (
    <ToggleGroup
      multiple
      value={selected}
      onValueChange={(next) => onChange([...(next as string[])])}
      className="rows flex w-full flex-col items-stretch gap-0 rounded-none"
    >
      {AREAS.map((area) => (
        <ToggleGroupItem key={area.id} value={area.id} className="row">
          <span className="mk" aria-hidden="true" />
          <span className="name">{area.name}</span>
          <span className="count">{area.tools} tools</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
