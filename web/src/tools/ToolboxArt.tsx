import { NoelSignature } from "../components/NoelSignature";

// Keep each moving part in its own local plane. The front lip masks the lower edges.
function Die() {
  return (
    <g transform="translate(48 106) rotate(-12 54 46)">
      <g className="toolbox-die">
        <path fill="var(--surface-low)" d="M5 23Q1 26 2 33l5 47q1 5 6 7l39 17q6 3 11 0l39-23q5-3 5-8l-1-49q0-6-6-8L59 2q-6-2-11 0Z" />
        <path fill="var(--surface-high)" d="M2 29q1 2 6 4l43 16q6 2 6 7l2 49q-3 1-8-1L13 87q-5-2-6-7Z" />
        <path fill="var(--case-shadow)" d="M59 105l-2-49q0-5 5-8l39-22q4-2 4-6l2 53q0 5-5 8L63 104Z" />
        <path d="M11 27 50 8q4-2 8-1l36 13" className="fine" />
        <g fill="currentColor" stroke="none">
          <ellipse cx="54" cy="24" rx="8" ry="4.7" />
          <g className="toolbox-die-top">
            <ellipse cx="32" cy="25" rx="6" ry="3.4" />
            <ellipse cx="54" cy="13" rx="6" ry="3.4" />
            <ellipse cx="54" cy="35" rx="6" ry="3.4" />
            <ellipse cx="76" cy="23" rx="6" ry="3.4" />
          </g>
          <g transform="matrix(1 .4 .075 1 5 34)">
            <circle cx="25" cy="25" r="5" />
            <g className="toolbox-die-face">
              <circle cx="11" cy="11" r="4.8" /><circle cx="39" cy="11" r="4.8" />
              <circle cx="11" cy="39" r="4.8" /><circle cx="39" cy="39" r="4.8" />
            </g>
          </g>
          <g transform="matrix(.92 -.53 .035 1 57 53)">
            <circle cx="13" cy="39" r="5" /><circle cx="27" cy="25" r="5" /><circle cx="41" cy="11" r="5" />
          </g>
        </g>
      </g>
    </g>
  );
}

function Calendar() {
  return (
    <g transform="translate(144 72) rotate(-6)">
      <rect x="3" y="4" width="113" height="134" rx="5" fill="var(--case-shadow)" />
      <rect width="112" height="135" rx="5" fill="var(--surface-low)" />
      <path d="M0 26V5q0-5 5-5h102q5 0 5 5v21Z" fill="var(--primary)" />
      <g fill="var(--surface)">
        <rect x="13" y="-8" width="7" height="19" rx="3.5" />
        <rect x="39" y="-8" width="7" height="19" rx="3.5" />
        <rect x="66" y="-8" width="7" height="19" rx="3.5" />
        <rect x="92" y="-8" width="7" height="19" rx="3.5" />
      </g>
      <g className="fine">
        <path d="M11 53h90M11 70h90M11 87h90M11 104h90M29 36v85M47 36v85M65 36v85M83 36v85" />
      </g>
      <path d="M71 57h6l-5 9" />
      <path className="toolbox-date" d="M78 51c-20-5-21 24-3 21 17-3 12-26-5-21" stroke="var(--primary)" strokeWidth="3" pathLength="1" />
      <g className="toolbox-leaf">
        <path fill="var(--surface-low)" d="M0 26h112v90l-11 12H0Z" />
        <path className="fine" d="M10 52h91M10 70h91M10 88h91M10 106h91M29 36v78M47 36v78M65 36v78M83 36v78" />
        <path d="m16 59 4 4 8-12m25 28 4 4 9-12" stroke="var(--primary)" strokeWidth="3" />
        <path d="M100 128v-12h12" />
      </g>
    </g>
  );
}

function Schedule() {
  return (
    <g transform="translate(276 65) rotate(13)">
      <rect x="-4" y="3" width="103" height="138" rx="5" fill="var(--case-shadow)" />
      <rect width="105" height="137" rx="5" fill="var(--surface-low)" />
      <path d="M14 17h49m-49 7h29" />
      <path d="M14 38h78M14 58h78M14 78h78M14 98h78M14 38v78m20-78v78m20-78v78m20-78v78m18-78v78" className="fine" />
      <g fill="var(--primary)" stroke="none" className="toolbox-bars">
        <rect x="14" y="44" width="48" height="8" rx="2" />
        <rect x="31" y="64" width="47" height="8" rx="2" />
        <rect x="49" y="84" width="42" height="8" rx="2" />
      </g>
      <path d="M77 18V7c0-10 14-10 14 0v17c0 8-9 8-9 1V9" />
    </g>
  );
}

export function ToolboxArt() {
  return (
    <svg className="toolbox-art" viewBox="0 0 400 335" fill="none" aria-hidden="true"
      stroke="currentColor" strokeWidth="2.35" strokeLinejoin="round" strokeLinecap="round">
      <g className="fine">
        <path d="M13 273l30-4m-20 15 31-4m-4 13 22-3m-8 11 81-10m-66 21 292-37m-246 42 208-26m-25 9 50-6" />
      </g>
      {/* Hinged lid and handle */}
      <path d="M82 60 78 35q-1-6 6-7l79-10q7-1 8 5l4 25" strokeWidth="4" />
      <path fill="var(--case-front)" d="m91 24 62-8q5-1 6 5l1 6-71 10-1-7q0-5 3-6Z" />
      <path fill="var(--surface)" d="M29 167 12 77q-1-13 11-15l229-29q13-2 16 12l20 88Z" />
      <path fill="var(--case-front)" d="M35 165 17 77q-1-9 8-10l229-29q9-1 11 8l18 89Z" />
      <path fill="var(--case-inset)" d="M44 159 28 84q-2-8 6-9l211-27q9-1 11 8l16 76Z" />
      <path className="fine" d="m31 98 3-13q0-3 6-4l207-26M38 111l3-15m7-3-3 12m15-25-5 19m13-18-4 13m13-15-2 6" />
      <path fill="var(--case-shadow)" d="m24 166 264-34 81 48-272 40Z" />
      <path fill="var(--surface)" d="m25 167 14-2 63 44 252-33 15 5-272 40Z" />
      <path d="M31 168 17 174l67 49" className="fine" />
      <Schedule />
      <Calendar />
      <Die />
      {/* Folded metal lip, end panel and pressed front. */}
      <path fill="var(--case-deep)" d="m24 167 73 50v94l-64-42q-5-3-5-9Z" />
      <path fill="var(--case-front)" d="M97 217 369 181 365 266q0 9-9 10L104 310q-7 1-8-6Z" />
      <path fill="var(--surface-low)" d="m22 165 75 50 272-36 1 11-273 36-75-50Z" />
      <path d="M96 215v11m-69-40 61 40m17 10 252-33M30 255l58 38m18 6 250-33" className="fine" />
      <path d="m31 259 60 40m15 4 250-34m-249-32v45m249-77v57" strokeWidth="1.3" />
      <path className="fine" d="M40 202v48l37 24v-47l-37-25ZM45 216l4 33m2-28 4 31m3-26 4 31m3-24 3 27m3-21 2 20" />
      <g transform="matrix(1 -.133 0 1 123 210)">
        <g fill="var(--surface-low)">
          <rect width="24" height="28" rx="3" />
          <rect x="187" width="24" height="28" rx="3" />
        </g>
        <path d="M3 8h18M190 8h18m-16 5h14v10h-14zM5 13h14v10H5Z" />
        <path d="M9 17h6m181 0h6M4 33h16m171 0h16" className="fine" />
        <path d="M1 58h29M-3 64h21m165-6h29m-15 6h21" stroke="var(--primary)" strokeWidth="1.6" />
      </g>
      <g transform="matrix(.68 -.09 0 .68 176 235)" color="var(--primary)">
        <NoelSignature />
      </g>
      <path d="m383 144 10-4m-11 13 7 2M293 48l7-14m3 19 12-10" stroke="var(--primary)" strokeWidth="2.6" />
    </svg>
  );
}
