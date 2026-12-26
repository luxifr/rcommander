import type { ComponentProps } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { SegmentedControl, SegmentedControlItem } from "@ui-sdk/react/segmented-control";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectList, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/react/slider";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";

// EVA-UI ships these controls as markup and styles for the ui-sdk primitives, not as components.
interface Control<T> { label: string; value: T; change: (value: T) => void; disabled?: boolean }
export interface Option { value: string; label: string }

export function EvaSwitch({ label, value, change, disabled }: Control<boolean>) {
  return <Switch className="eu-switch" aria-label={label} checked={value} onCheckedChange={change} disabled={disabled}>
    <SwitchThumb className="eu-switch-thumb" />
  </Switch>;
}

export function EvaCheckbox(props: ComponentProps<typeof Checkbox>) {
  return <Checkbox {...props} className="eu-check-box">
    <CheckboxIndicator className="eu-check-ind"><Check /></CheckboxIndicator>
  </Checkbox>;
}

export function EvaSegments({ label, value, change, disabled, options }: Control<string> & { options: Option[] }) {
  return <SegmentedControl className="eu-seg" aria-label={label} value={value} disabled={disabled}
    onValueChange={next => { if (next !== null) change(next); }}>
    {options.map(o => <SegmentedControlItem className="eu-seg-item" key={o.value} value={o.value}>{o.label}</SegmentedControlItem>)}
  </SegmentedControl>;
}

export function EvaSelect({ label, value, change, disabled, options }: Control<string> & { options: Option[] }) {
  return <Select items={options} value={value} disabled={disabled}
    onValueChange={next => { if (next !== null) change(next); }}>
    <SelectTrigger className="eu-select-trigger" aria-label={label}><SelectValue /><ChevronDown /></SelectTrigger>
    <SelectContent className="eu-select-content" collisionPadding={8}>
      <SelectList className="eu-select-list">
        {options.map(o => <SelectItem className="eu-select-item" key={o.value} value={o.value}>
          <SelectItemIndicator className="eu-select-ind">■</SelectItemIndicator>
          <SelectItemText>{o.label}</SelectItemText>
        </SelectItem>)}
      </SelectList>
    </SelectContent>
  </Select>;
}

export interface Range { min: number; max: number; step?: number; format?: (value: number) => string }
export function EvaSlider({ label, value, change, disabled, min, max, step, format = String }: Control<number> & Range) {
  return <div className="slider">
    <Slider<number> className="eu-slider" value={value} min={min} max={max} step={step} format={format}
      onValueChange={change} disabled={disabled}>
      <SliderControl className="eu-slider-ctrl">
        <SliderTrack className="eu-slider-track">
          <SliderIndicator className="eu-slider-fill" />
          <SliderThumb className="eu-slider-thumb" aria-label={label} />
        </SliderTrack>
      </SliderControl>
    </Slider>
    <output className="eu-ctrl-val">{format(value)}</output>
  </div>;
}
