/** Marca do CodeRoom (mesmo desenho de `src/app/icon.svg`). */
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M26 20 14 32l12 12" />
      <path d="M38 20l12 12-12 12" />
    </svg>
  );
}
