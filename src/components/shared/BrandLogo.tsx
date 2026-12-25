import { useId } from "react";
import { LOGO_PATHS as P } from "@/lib/brandLogo";
import { BRAND } from "@/lib/brand";

type Tone = "color" | "white" | "on-dark";

interface BrandLogoProps {
  /** "full" is the whole wordmark; "mark" is the TS letters, for small square spaces. */
  shape?: "full" | "mark";
  tone?: Tone;
  className?: string;
}

/** The supplied TS-360 Suite logo. Size it with a height class; the width follows. */
export function BrandLogo({ shape = "full", tone = "color", className }: BrandLogoProps) {
  const id = useId().replace(/:/g, "");
  const white = tone === "white";
  const letters = white ? "#fff" : `url(#${id}t)`;
  const blue = white ? "#fff" : "#003fca";
  return (
    <svg role="img" aria-label={BRAND.name} viewBox={shape === "full" ? "16 18 883 210" : "16 18 324 210"} className={className}>
      {!white && (
        <defs>
          <linearGradient id={`${id}t`} gradientUnits="userSpaceOnUse" x1="150" y1="18" x2="215" y2="228">
            <stop offset="0" stopColor="#1c86ca" /><stop offset=".5" stopColor="#0165ba" /><stop offset="1" stopColor="#023597" />
          </linearGradient>
          <linearGradient id={`${id}r`} gradientUnits="userSpaceOnUse" x1="485" y1="205" x2="690" y2="35">
            <stop offset="0" stopColor="#0148d0" /><stop offset=".22" stopColor="#016cee" /><stop offset=".45" stopColor="#0398fe" /><stop offset="1" stopColor="#03dcfe" />
          </linearGradient>
        </defs>
      )}
      <path fill={letters} d={P.t} />
      <path fill={letters} d={P.s} />
      {shape === "full" && (
        <>
          <path fill={blue} d={P.dash + P.three + P.zero} />
          <path fill={white ? "#fff" : `url(#${id}r)`} d={P.ribbon} />
          <path fill={white ? "#fff" : tone === "on-dark" ? "#03c3fe" : "#2a2a2b"} d={P.suite} />
        </>
      )}
    </svg>
  );
}
