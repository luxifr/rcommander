import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";
import { createTooltipController, Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";

const Controller = createContext(createTooltipController<string>());

// One tooltip shared by every tip below it. Dialogs need their own, as they make the rest of the page inert.
export function TipProvider({ children, toggleable = false }: { children: ReactNode; toggleable?: boolean }) {
  const [controller] = useState(() => createTooltipController<string>());
  return <Controller value={controller}>
    {children}
    <Tooltip controller={controller} delay={300} toggleable={toggleable}>
      <TooltipContent<string> className="eu-tooltip tip" sideOffset={8} collisionPadding={8}>
        {state => state.payload}
      </TooltipContent>
    </Tooltip>
  </Controller>;
}

type Props = Omit<ComponentProps<typeof TooltipTrigger>, "controller" | "payload"> & { tip: string };

// For buttons with their own text. The tip only adds a description.
export function TipButton({ tip, ...props }: Props) {
  return <TooltipTrigger aria-description={tip} {...props} controller={useContext(Controller)} payload={tip} />;
}

// The tip is also the name, as an icon has none.
export function IconButton({ tip, ...props }: Props) {
  return <TooltipTrigger aria-label={tip} {...props} controller={useContext(Controller)} payload={tip} />;
}
