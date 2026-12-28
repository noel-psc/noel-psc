export function DeskSketch({ kind }: { kind: "board" | "letter" }) {
  return (
    <svg className="desk-sketch" viewBox="0 0 84 60" fill="none" aria-hidden="true"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {kind === "board" ? (
        <g transform="rotate(-9 42 30)">
          <rect x="11" y="10" width="62" height="41" rx="4" fill="var(--primary-soft)" />
          <rect x="6" y="23" width="13" height="15" rx="1.5" fill="var(--surface-low)" />
          <path d="M10 27v7m20-16h19m-19 24h19M24 12v4m6-4v4m6-4v4m6-4v4m6-4v4m6-4v4m6-4v4" />
          <g stroke="var(--primary)">
            <path d="M19 28h6l5-5h19l6 6h8m-44 4h6l5 5h19l6-5h3l6 6M33 26v-5m6 5v-5m6 5v-5m-12 13v5m6-5v5m6-5v5" />
            <circle cx="65" cy="29" r="2" /><circle cx="65" cy="40" r="2" />
          </g>
          <rect x="30" y="23" width="18" height="15" rx="1.5" fill="var(--surface-low)" />
          <circle cx="34" cy="27" r="1.3" fill="var(--primary)" stroke="none" />
          <path d="M24 45h28m15-30v3m-8 27h3" />
        </g>
      ) : (
        <g transform="rotate(7 42 30)">
          <path d="M13 25 39 6q3-2 6 0l26 19v28H13Z" fill="var(--primary-soft)" />
          <g transform="rotate(-13 40 30)">
            <path d="M22 40V11h38v30" fill="var(--surface-low)" />
            <path d="M29 19h22m-22 6h16" stroke="var(--ink-muted)" strokeWidth="1.35" />
            <path d="M51 27q-3-4-5-1t6 9q8-7 5-10t-6 2" fill="var(--primary)" stroke="none" />
          </g>
          <path d="M13 25 42 42 71 25v27q0 2-2 2H15q-2 0-2-2Z" fill="var(--surface)" />
          <path d="m14 53 21-15m35 15L49 38" />
          <path d="M7 19 1 16m12-3L8 6m13 3-1-6" stroke="var(--primary)" />
        </g>
      )}
    </svg>
  );
}
