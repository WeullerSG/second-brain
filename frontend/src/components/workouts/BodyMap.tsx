import React from "react";
import { BODY_PATHS, BODY_SUBGROUPS, BODY_VIEWBOX, type BodySide } from "./bodyPaths";
import { MUSCLE_LABEL, workedMuscles, type MuscleSource, type WorkedMuscles } from "./muscles";

const SIDES: BodySide[] = ["front", "back"];

const silhouette = (side: BodySide) =>
  Object.entries(BODY_PATHS[side])
    .filter(([m]) => m !== "hair" && !BODY_SUBGROUPS.has(m))
    .map(([, d]) => d)
    .join(" ");

/** Silhuetas compartilhadas: cada mapa só referencia, em vez de repetir o desenho. Renderizar uma vez por tela. */
export const BodyMapDefs: React.FC = () => (
  <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
    <defs>
      {SIDES.map((side) => (
        <g key={side} id={`bm-${side}`}>
          <path d={silhouette(side)} />
          <path d={BODY_PATHS[side].hair} opacity={0.55} />
        </g>
      ))}
    </defs>
  </svg>
);

type Fill = [muscle: string, color: string];

/** Um lado do corpo, com uma cor por músculo. */
const BodySvg: React.FC<{
  side: BodySide;
  fills: Fill[];
  viewBox?: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ side, fills, viewBox, className, style }) => (
  <svg viewBox={viewBox || BODY_VIEWBOX[side].join(" ")} className={className} style={style} aria-hidden>
    <use href={`#bm-${side}`} fill="var(--body)" />
    {fills.map(([m, color]) => {
      const d = BODY_PATHS[side][m];
      return d ? <path key={m} d={d} fill={color} /> : null;
    })}
  </svg>
);

// Secundários primeiro, para o principal ficar por cima
const fillsOf = (w: WorkedMuscles): Fill[] => [
  ...w.secondary.map((m): Fill => [m, "var(--body-2)"]),
  ...w.primary.map((m): Fill => [m, "var(--acc)"]),
];

const LOWER = new Set(["quadriceps", "hamstring", "calves", "gluteal", "adductors"]);
// Músculos que só aparecem, ou aparecem melhor, de costas
const FROM_BACK = new Set([
  "upperBack",
  "rhomboids",
  "lowerBack",
  "rearDeltoid",
  "rotatorCuff",
  "lowerTrapezius",
  "upperTrapezius",
  "trapezius",
  "gluteal",
  "hamstring",
  "triceps",
  "calves",
]);

/** Miniatura quadrada: recorta a parte do corpo em que está o músculo principal. */
export const MuscleThumb: React.FC<{ exercise: MuscleSource; className?: string; onClick?: () => void }> = ({
  exercise,
  className = "w-11 h-11 rounded-[9px]",
  onClick,
}) => {
  const worked = workedMuscles(exercise);
  const main = worked.primary[0] || "";
  const side: BodySide = FROM_BACK.has(main) ? "back" : "front";
  const [x, y] = BODY_VIEWBOX[side];
  // Quadrado de 600 unidades sobre tronco e braços, quadril e coxas, ou panturrilhas
  const top = main === "calves" ? y + 680 : LOWER.has(main) ? y + 440 : y + 130;
  const label = `${exercise.name}: ${worked.primary.map((m) => MUSCLE_LABEL[m] || m).join(", ")}`;
  const svg = <BodySvg side={side} fills={fillsOf(worked)} viewBox={`${x + 63} ${top} 600 600`} className="w-full h-full" />;
  const cls = `og-thumb shrink-0 overflow-hidden block ${className}`;
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-label={`Ver ${label}`}>
      {svg}
    </button>
  ) : (
    <span className={cls} role="img" aria-label={label}>
      {svg}
    </span>
  );
};

const LegendRow: React.FC<{ color: string; label: string; text: string }> = ({ color, label, text }) => (
  <div className="flex items-start gap-2">
    <span className="shrink-0 rounded-full" style={{ width: 10, height: 10, marginTop: 5, background: color }} />
    <span>
      <span className="og-l2">{label}:</span> {text}
    </span>
  </div>
);

/** Frente e costas do exercício, com legenda. */
export const MuscleMap: React.FC<{ exercise: MuscleSource }> = ({ exercise }) => {
  const worked = workedMuscles(exercise);
  const names = (list: string[]) => list.map((m) => MUSCLE_LABEL[m] || m).join(", ");
  return (
    <div>
      <div className="flex justify-center gap-6">
        {SIDES.map((side) => (
          <figure key={side} className="text-center">
            <BodySvg side={side} fills={fillsOf(worked)} style={{ height: 270, width: "auto" }} />
            <figcaption className="og-cap og-l3 mt-1">{side === "front" ? "Frente" : "Costas"}</figcaption>
          </figure>
        ))}
      </div>
      <div className="og-foot mt-3 space-y-1.5">
        {worked.primary.length > 0 && <LegendRow color="var(--acc)" label="Principal" text={names(worked.primary)} />}
        {worked.secondary.length > 0 && <LegendRow color="var(--body-2)" label="Também trabalha" text={names(worked.secondary)} />}
      </div>
    </div>
  );
};

/** Corpo inteiro com uma cor por músculo (ex.: recuperação). */
export const BodyHeat: React.FC<{ fills: Fill[]; label: string }> = ({ fills, label }) => (
  <div className="flex justify-center gap-6" role="img" aria-label={label}>
    {SIDES.map((side) => (
      <BodySvg key={side} side={side} fills={fills} style={{ height: 250, width: "auto" }} />
    ))}
  </div>
);
