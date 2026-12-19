import { useId } from "react";
import "./orbit.css";

export interface OrbitProps {
  /** 0..1 — fraction of the time window still remaining; drawn as the bright arc. */
  remaining?: number | null;
  className?: string;
}

const RINGS = Array.from({ length: 22 }, (_, i) => 150 + i * 3.2);
const BAND = Array.from({ length: 16 }, (_, i) => 236 + i * 3);

/**
 * Signature abstract artwork: layered gradient discs, fine concentric line rings,
 * orbiting arcs and a horizontal line band. Pure SVG, no images.
 */
export function Orbit({ remaining = null, className }: OrbitProps) {
  const id = useId().replace(/:/g, "");
  const r = 214;
  const c = 2 * Math.PI * r;
  const frac = remaining == null ? null : Math.min(1, Math.max(0, remaining));
  return (
    <svg className={`hz-orbit ${className ?? ""}`} viewBox="0 0 600 520" role="presentation" aria-hidden>
      <defs>
        <radialGradient id={`${id}wine`} cx="35%" cy="40%" r="75%">
          <stop offset="0" stopColor="var(--burgundy)" stopOpacity=".85" />
          <stop offset="1" stopColor="var(--burgundy)" stopOpacity=".15" />
        </radialGradient>
        <linearGradient id={`${id}core`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--wine)" />
          <stop offset=".55" stopColor="var(--rust)" />
          <stop offset="1" stopColor="var(--terracotta)" />
        </linearGradient>
        <radialGradient id={`${id}sun`} cx="40%" cy="35%" r="70%">
          <stop offset="0" stopColor="var(--gold)" />
          <stop offset="1" stopColor="var(--terracotta)" />
        </radialGradient>
        <radialGradient id={`${id}glow`} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="var(--gold)" stopOpacity=".9" />
          <stop offset="1" stopColor="var(--gold)" stopOpacity="0" />
        </radialGradient>
        <filter id={`${id}blur`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="6" />
        </filter>
      </defs>

      {/* soft background orbs */}
      <circle cx="560" cy="40" r="70" fill={`url(#${id}glow)`} filter={`url(#${id}blur)`} opacity=".7" />
      <circle cx="170" cy="250" r="160" fill={`url(#${id}wine)`} filter={`url(#${id}blur)`} />
      <circle cx="380" cy="260" r="150" fill={`url(#${id}glow)`} opacity=".75" />

      {/* horizontal line band */}
      <g className="hz-orbit__band">
        {BAND.map((y, i) => (
          <line key={y} x1={i % 5 === 0 ? 0 : 20} x2={i % 3 === 0 ? 600 : 560} y1={y} y2={y} />
        ))}
      </g>

      {/* fine concentric rings */}
      <g className="hz-orbit__rings">
        {RINGS.map((rr) => (
          <circle key={rr} cx="300" cy="260" r={rr} />
        ))}
      </g>

      {/* core discs */}
      <circle cx="300" cy="260" r="120" fill={`url(#${id}core)`} />
      <circle cx="300" cy="260" r="120" fill="none" stroke="var(--gold)" strokeOpacity=".5" strokeWidth="1" />
      <circle cx="300" cy="260" r="58" fill={`url(#${id}sun)`} />

      {/* orbiting arcs */}
      <g className="hz-orbit__arcs">
        <circle cx="300" cy="260" r="238" strokeDasharray="420 1100" />
        <circle cx="300" cy="260" r="252" strokeDasharray="260 1400" strokeDashoffset="-120" />
        <circle cx="300" cy="260" r="200" strokeDasharray="180 1100" strokeDashoffset="-640" />
      </g>

      {/* remaining-time arc */}
      {frac !== null && (
        <circle
          className="hz-orbit__progress"
          cx="300"
          cy="260"
          r={r}
          strokeDasharray={`${c * frac} ${c}`}
          transform="rotate(-90 300 260)"
        />
      )}

      {/* satellites */}
      <circle cx="458" cy="152" r="9" fill={`url(#${id}sun)`} />
      <circle cx="420" cy="380" r="11" fill={`url(#${id}sun)`} />
      <circle cx="120" cy="372" r="7" fill={`url(#${id}sun)`} />
      <line x1="300" y1="0" x2="300" y2="520" className="hz-orbit__axis" />
    </svg>
  );
}
