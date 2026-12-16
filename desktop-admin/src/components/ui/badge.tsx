import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-tight tabular-nums whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "bg-pill text-muted",
        green: "bg-success-tint text-success",
        orange: "bg-warning-tint text-warning",
        red: "bg-danger-tint text-danger",
        blue: "bg-accent-tint text-accent",
        purple: "bg-purple-500/15 text-purple-700 dark:text-purple-300",
      },
    },
    defaultVariants: {
      tone: "neutral",
    },
  }
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, tone, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

export { Badge, badgeVariants };
