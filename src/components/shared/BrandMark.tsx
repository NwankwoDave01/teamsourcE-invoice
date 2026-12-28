import { BrandLogo } from "@/components/shared/BrandLogo";

type Variant = "tenant" | "admin" | "auth";
type Size = "sm" | "md";

interface BrandMarkProps {
  variant?: Variant;
  size?: Size;
  /** Set to false in narrow spaces to show only the TS letters. */
  showText?: boolean;
  subtitle?: string;
}

export function BrandMark({ variant = "tenant", size = "sm", showText = true, subtitle }: BrandMarkProps) {
  if (!showText) return <BrandLogo shape="mark" className="h-5 w-auto" />;
  const sub = subtitle ?? (variant === "admin" ? "Platform Console" : undefined);
  return (
    <span className="flex flex-col items-start gap-1.5">
      <BrandLogo className={size === "md" ? "h-8 w-auto" : "h-7 w-auto"} />
      {sub && <span className="text-xs leading-none text-muted-foreground">{sub}</span>}
    </span>
  );
}
