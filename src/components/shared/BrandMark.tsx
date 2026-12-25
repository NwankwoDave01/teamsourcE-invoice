import { BrandLogo } from "@/components/shared/BrandLogo";

type Variant = "tenant" | "admin" | "auth";
type Size = "sm" | "md";

interface BrandMarkProps {
  /** "tenant" and "admin" sit on the dark sidebar; "auth" sits on a light page. */
  variant?: Variant;
  size?: Size;
  /** Set to false in narrow spaces to show only the TS letters. */
  showText?: boolean;
  subtitle?: string;
}

export function BrandMark({ variant = "tenant", size = "sm", showText = true, subtitle }: BrandMarkProps) {
  const light = variant === "auth";
  const tone = light ? "color" : "white";
  if (!showText) return <BrandLogo shape="mark" tone={tone} className="h-5 w-auto" />;
  const sub = subtitle ?? (variant === "admin" ? "Platform Console" : undefined);
  return (
    <span className="flex flex-col items-start gap-1.5">
      <BrandLogo tone={tone} className={size === "md" ? "h-8 w-auto" : "h-7 w-auto"} />
      {sub && <span className={`text-xs leading-none ${light ? "text-muted-foreground" : "text-sidebar-foreground/70"}`}>{sub}</span>}
    </span>
  );
}
