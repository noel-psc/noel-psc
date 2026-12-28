// Keep each article's marginal illustration stable across visits and theme changes.
const KINDS = ["furina", "sandrone", "columbina"] as const;

function ornamentFor(code: string) {
  let hash = 0;
  for (const char of code) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return KINDS[hash % KINDS.length];
}

function Furina() {
  // Tilted top hat, falling droplets, ripples on still water.
  return (
    <svg viewBox="0 0 180 150" className="ornament-svg">
      <g transform="rotate(-9 92 52)">
        <ellipse cx="92" cy="72" rx="44" ry="8" />
        <path d="M66 70 L70 26 Q92 20 114 26 L118 70" />
        <path d="M68.5 56 Q92 51 115.5 56" className="ornament-accent" />
        <path d="M69.2 49 Q92 44 114.8 49" className="ornament-accent" />
        <path d="M108 53Q126 43 128 13Q116 18 113 30L117 29Q109 37 108 53Z" />
        <path className="ornament-faint" d="M109 53Q115 38 123 24M75 32L72 46M71 61L70 66M57 72Q76 78 121 74" />
        <path className="ornament-accent" d="M102 45l4 6-4 6-4-6z" />
      </g>
      <g className="ornament-drops">
        <path d="M70 92 q-4 7 0 10 q4 -3 0 -10z" />
        <path d="M100 100 q-3 5 0 7.5 q3 -2.5 0 -7.5z" />
        <path d="M122 88 q-2.5 4 0 6 q2.5 -2 0 -6z" />
      </g>
      <path className="ornament-faint" d="M24 117h28m7 0h9m54 5h33M39 88q3-1 4-8 1 7 4 8-3 1-4 8-1-7-4-8Z" />
      <ellipse cx="96" cy="132" rx="54" ry="6" className="ornament-faint" />
      <ellipse cx="96" cy="132" rx="32" ry="3.6" />
      <ellipse cx="96" cy="132" rx="12" ry="1.4" className="ornament-accent" />
    </svg>
  );
}

function gearPath(cx: number, cy: number, r: number, teeth: number): string {
  const outer = r + 5;
  const parts: string[] = [];
  for (let i = 0; i < teeth; i++) {
    const a0 = (i / teeth) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / teeth * 0.28;
    const a2 = a0 + (Math.PI * 2) / teeth * 0.5;
    const a3 = a0 + (Math.PI * 2) / teeth * 0.78;
    const p = (rad: number, a: number) => `${(cx + rad * Math.cos(a)).toFixed(2)} ${(cy + rad * Math.sin(a)).toFixed(2)}`;
    parts.push(`${i === 0 ? "M" : "L"}${p(r, a0)} L${p(outer, a1)} L${p(outer, a2)} L${p(r, a3)}`);
  }
  return parts.join(" ") + "Z";
}

const BIG_GEAR = gearPath(70, 72, 34, 12);
const SMALL_GEAR = gearPath(121, 104, 22, 8);

function Sandrone() {
  // Two meshing gears and a wind-up key.
  return (
    <svg viewBox="0 0 180 150" className="ornament-svg">
      <g className="ornament-gear-cw">
        <path d={BIG_GEAR} />
        <circle cx="70" cy="72" r="20" className="ornament-faint" />
        <circle cx="70" cy="72" r="5" className="ornament-accent" />
        <path d="M70 52 V92 M50 72 H90" className="ornament-faint" />
      </g>
      <g className="ornament-gear-ccw">
        <path d={SMALL_GEAR} />
        <circle cx="121" cy="104" r="13" className="ornament-faint" />
        <circle cx="121" cy="104" r="4" />
        <path d="M121 91v9m-13 4h9m4 4v9m4-13h9" className="ornament-faint" />
      </g>
      <path className="ornament-faint" d="M26 84a46 46 0 0 0 56 32M53 29a46 46 0 0 1 47 8M104 133a33 33 0 0 0 48-40" />
      <path d="M26 84v12m-6-6h12M155 79v8m-4-4h8" className="ornament-accent" />
      <g transform="rotate(32 138 40)">
        <path d="M138 52 V24" />
        <path d="M138 24 q-11 -2 -11 -9 q0 -7 11 -3 q11 -4 11 3 q0 7 -11 9z" />
        <path d="M134 44 h8 M134 48 h8" className="ornament-accent" />
      </g>
    </svg>
  );
}

function Columbina() {
  // Crescent moon, two birds in flight, a scatter of stars.
  return (
    <svg viewBox="0 0 180 150" className="ornament-svg">
      <path d="M98 28 a40 40 0 1 0 34 66 a32 32 0 1 1 -34 -66z" />
      <path d="M104 40 a30 30 0 0 0 4 48M62 117Q102 118 150 95M22 112C63 116 125 102 153 70" className="ornament-faint" />
      <path d="M79 50v10m-5-5h10M119 109v18m-4-5 4 8 4-8" />
      <g className="ornament-birds">
        <path d="M30 70 q8 -8 14 0 q6 -8 14 0" />
        <path d="M54 98 q5 -5 9 0 q4 -5 9 0" className="ornament-faint" />
      </g>
      <g className="ornament-accent">
        <path d="M150 34 v8 M146 38 h8" />
        <circle cx="38" cy="36" r="1.4" />
        <circle cx="152" cy="118" r="1.2" />
      </g>
      <circle cx="160" cy="70" r="1" />
      <circle cx="26" cy="124" r="1" />
    </svg>
  );
}

export function MarginOrnament({ code }: { code: string }) {
  const kind = ornamentFor(code);
  return (
    <div className={`margin-ornament is-${kind}`} aria-hidden="true">
      {kind === "furina" ? <Furina /> : kind === "sandrone" ? <Sandrone /> : <Columbina />}
    </div>
  );
}
