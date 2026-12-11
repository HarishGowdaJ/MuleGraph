/** Same artwork as /favicon.svg, with a slight animation (nodes pulse in turn, a signal runs along the path). Animation is disabled by prefers-reduced-motion. */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" role="img" aria-label="MuleHunter AI logo">
      <rect width="32" height="32" rx="8" fill="#090e18" />
      <path d="M9 22L16 10L24 21" stroke="#94a3b8" strokeWidth="1.5" fill="none" />
      <path className="logo-flow" d="M9 22L16 10L24 21" stroke="#00f0ff" strokeWidth="1.5" fill="none" pathLength={100} />
      <circle className="logo-n logo-n1" cx="9" cy="22" r="3" fill="#00f0ff" />
      <circle className="logo-n logo-n2" cx="16" cy="10" r="3" fill="#8b5cf6" />
      <circle className="logo-n logo-n3" cx="24" cy="21" r="3" fill="#ff3b5c" />
    </svg>
  );
}
