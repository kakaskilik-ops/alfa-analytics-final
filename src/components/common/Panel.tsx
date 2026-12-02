import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

interface PanelProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
}

export default function Panel({ children, className, ...props }: PanelProps) {
  return (
    <section
      {...props}
      className={cn(
        "min-w-0 rounded-2xl border border-ink-800 bg-ink-900/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]",
        className,
      )}
    >
      {children}
    </section>
  );
}
