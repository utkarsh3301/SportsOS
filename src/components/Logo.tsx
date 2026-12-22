import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  showText?: boolean;
  /** mark = icon + wordmark. full = the TwinOxis logo artwork. */
  variant?: "mark" | "full";
}

export const Logo = ({ className, showText = true, variant = "mark" }: LogoProps) => {
  if (variant === "full") {
    return (
      <img
        src="/twinoxis-logo.png"
        alt="TwinOxis"
        className={cn("h-28 w-28 rounded-[22%] object-contain shadow-glow", className)}
      />
    );
  }

  return (
    <div className={cn("flex items-center gap-2 min-w-0", className)}>
      <img src="/icon-192.png" alt="" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
      {showText && (
        <span className="font-display text-lg font-semibold tracking-tight text-foreground truncate">
          TwinOxis
          <span className="ml-1.5 text-xs font-semibold text-primary-glow tracking-wide">SportsOS</span>
        </span>
      )}
    </div>
  );
};
