import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva } from 'class-variance-authority';
import type { VariantProps } from 'class-variance-authority';

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 max-w-full whitespace-normal text-center sm:whitespace-nowrap rounded-md text-sm font-semibold transition-colors ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0" +
  " hover-elevate active-elevate-2",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground border border-primary-border hover:bg-primary/90",
        destructive:
          "bg-destructive text-destructive-foreground border border-destructive-border hover:bg-destructive/90",
        outline:
          // Shows the background color of whatever card / sidebar / accent background it is inside of.
          // Inherits the current text color.
          "border [border-color:var(--button-outline)] hover:bg-secondary/60",
        secondary: "bg-secondary text-secondary-foreground border border-secondary-border",
        // Add a transparent border so that when someone toggles a border on later, it doesn't shift layout/size.
        ghost: "border border-transparent hover:bg-secondary/60",
      },
      // Hauteurs minimales : un libellé long agrandit le bouton au lieu de déborder.
      // `tactile` : 44 px sous le doigt (PRODUCT.md), plus compact à la souris.
      size: {
        default: "min-h-9 px-4 py-1.5 tactile:min-h-11 tactile:min-w-11",
        sm: "min-h-8 px-3 py-1 text-xs tactile:min-h-11 tactile:min-w-11",
        lg: "min-h-12 px-4 py-2.5 text-base sm:px-6",
        icon: "h-9 w-9 shrink-0 tactile:h-11 tactile:w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  },
)
Button.displayName = "Button"

export { Button, buttonVariants }
