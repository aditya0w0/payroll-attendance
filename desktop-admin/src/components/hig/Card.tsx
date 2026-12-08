import React from "react";

interface CardProps {
  children: React.ReactNode;
  className?: string;
  padding?: "none" | "sm" | "md" | "lg";
}

const PAD = {
  none: "",
  sm: "p-4",
  md: "p-5",
  lg: "p-6",
};

export function Card({ children, className = "", padding = "md" }: CardProps) {
  return (
    <div
      className={`bg-[var(--hig-surface)] border border-[var(--hig-border)] rounded-2xl ${PAD[padding]} ${className}`}
    >
      {children}
    </div>
  );
}
