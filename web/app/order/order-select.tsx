"use client";

import { Select } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";
import { useId, type RefObject } from "react";

export default function OrderSelect<Value extends string>({ label, accessibleLabel, descriptionId, options, value, onChange, portalContainer, hideLabel }: {
  label: string;
  accessibleLabel?: string;
  descriptionId?: string;
  options: readonly { value: Value; label: string }[];
  value: Value;
  onChange: (value: Value) => void;
  portalContainer?: RefObject<HTMLElement | null>;
  hideLabel?: boolean;
}) {
  const id = useId();

  return <div className="settings-group">
    <label id={`${id}-label`} className={hideLabel ? "sr-only" : "field-label"} htmlFor={id}>{label}</label>
    <Select.Root<Value> items={options} value={value} onValueChange={(next) => { if (next !== null) onChange(next); }}>
      <Select.Trigger id={id} className="order-select-trigger" aria-label={accessibleLabel}
        aria-labelledby={accessibleLabel ? undefined : `${id}-label`} aria-describedby={descriptionId}>
        <Select.Value className="order-select-value" />
        <Select.Icon className="order-select-icon"><ChevronsUpDown size={16} aria-hidden="true" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal container={portalContainer}>
        <Select.Positioner className="order-select-positioner" align="start" alignItemWithTrigger={false} sideOffset={6}>
          <Select.Popup className="order-select-popup">
            <Select.List className="order-select-list">
              {options.map(({ value, label }) => <Select.Item key={value} value={value} className="order-select-item">
                <Select.ItemText>{label}</Select.ItemText>
                <Select.ItemIndicator><Check size={16} aria-hidden="true" /></Select.ItemIndicator>
              </Select.Item>)}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  </div>;
}
