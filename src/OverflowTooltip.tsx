import { useState } from "react";
import { createTooltipController, Tooltip, TooltipContent } from "@ui-sdk/react/tooltip";

function truncated(event?: Event) {
  const trigger = event?.target instanceof Element ? event.target.closest("button") : null;
  return trigger && (!!trigger.querySelector("[data-clipped], [data-partial]") ||
    Array.from(trigger.querySelectorAll<HTMLElement>("[data-truncate]"))
      .some(label => label.scrollWidth > label.clientWidth));
}

export function useOverflowTooltip({ toggleable = false } = {}) {
  const [controller] = useState(() => createTooltipController<string>());
  const content = <Tooltip controller={controller} delay={300} toggleable={toggleable}
    onOpenChange={(open, details) => {
      if (open && !truncated(details.event)) details.cancel();
    }}
    onPayloadChange={(_, details) => {
      if (controller.isOpen() && !truncated(details.event)) controller.close();
    }}>
    <TooltipContent<string> className="eu-tooltip overflow-tooltip" align="start" sideOffset={8} collisionPadding={8}>
      {state => state.payload}
    </TooltipContent>
  </Tooltip>;
  return { controller, content };
}
