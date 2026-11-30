/** Músculos do desenho (chaves de bodyPaths.ts) trabalhados em cada exercício. */
export interface WorkedMuscles {
  primary: string[];
  secondary: string[];
}

export interface MuscleSource {
  name: string;
  muscle_group: string;
  secondary_muscles?: string | null;
}

export const MUSCLE_LABEL: Record<string, string> = {
  chest: "Peito",
  upperBack: "Costas",
  rhomboids: "Romboides",
  lowerBack: "Lombar",
  trapezius: "Trapézio",
  upperTrapezius: "Trapézio superior",
  lowerTrapezius: "Trapézio médio e inferior",
  deltoids: "Ombros",
  frontDeltoid: "Ombro anterior",
  rearDeltoid: "Ombro posterior",
  rotatorCuff: "Manguito rotador",
  biceps: "Bíceps",
  triceps: "Tríceps",
  forearm: "Antebraço",
  abs: "Abdômen",
  obliques: "Oblíquos",
  serratus: "Serrátil",
  hipFlexors: "Flexores do quadril",
  gluteal: "Glúteos",
  quadriceps: "Quadríceps",
  hamstring: "Posterior de coxa",
  adductors: "Adutores",
  calves: "Panturrilhas",
};

/** Grupo da biblioteca -> músculos do desenho (usado na recuperação e como padrão do exercício). */
export const GROUP_MUSCLES: Record<string, string[]> = {
  Peito: ["chest"],
  Costas: ["upperBack"],
  Pernas: ["quadriceps", "hamstring", "calves"],
  Glúteos: ["gluteal"],
  Ombros: ["deltoids"],
  Bíceps: ["biceps"],
  Tríceps: ["triceps"],
  Antebraço: ["forearm"],
  Abdômen: ["abs"],
};

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

// Vale a primeira regra que casar com cada trecho ("Deltoide Posterior", "Core"...)
const SECONDARY_RULES: Array<[RegExp, string[]]> = [
  [/posterior de coxa|isquiotibia/, ["hamstring"]],
  [/flexor(es)? do quadril/, ["hipFlexors"]],
  [/glute|quadril/, ["gluteal"]],
  [/(deltoide|ombro).*posterior/, ["rearDeltoid"]],
  [/(deltoide|ombro).*anterior/, ["frontDeltoid"]],
  [/deltoide|ombro/, ["deltoids"]],
  [/manguito/, ["rotatorCuff"]],
  [/trapezio superior/, ["upperTrapezius"]],
  [/trapezio (medio|inferior)/, ["lowerTrapezius"]],
  [/trapezio/, ["trapezius"]],
  [/romboide/, ["rhomboids"]],
  [/redondo|dorsal|latissimo|costas/, ["upperBack"]],
  [/lombar/, ["lowerBack"]],
  [/serratil/, ["serratus"]],
  [/obliquo/, ["obliques"]],
  [/core/, ["abs", "obliques"]],
  [/abdom/, ["abs"]],
  [/peito|peitoral/, ["chest"]],
  [/triceps/, ["triceps"]],
  [/antebraco|braquiorradial|carpo|punho/, ["forearm"]],
  [/biceps|braquial/, ["biceps"]],
  [/femoral|vasto|quadriceps/, ["quadriceps"]],
  [/adutor/, ["adductors"]],
  [/panturrilha|gastrocnemio|soleo/, ["calves"]],
];

function primaryOf(name: string, group: string): string[] {
  const n = plain(name);
  switch (group) {
    case "Pernas":
      if (/panturrilha/.test(n)) return ["calves"];
      if (/flexora|stiff|romeno|posterior/.test(n)) return ["hamstring"];
      if (/adutora/.test(n)) return ["adductors"];
      return ["quadriceps"];
    case "Ombros":
      if (/encolhimento/.test(n)) return ["upperTrapezius"];
      if (/posterior|invertido|face pull/.test(n)) return ["rearDeltoid"];
      return ["deltoids"];
    case "Cardio":
      if (/remo/.test(n)) return ["upperBack", "quadriceps"];
      if (/escalador/.test(n)) return ["abs", "quadriceps"];
      return ["quadriceps", "calves"];
    default:
      return GROUP_MUSCLES[group] || [];
  }
}

export function workedMuscles(ex: MuscleSource): WorkedMuscles {
  const primary = primaryOf(ex.name, ex.muscle_group);
  const secondary = new Set<string>();
  if (ex.muscle_group === "Cardio") ["hamstring", "gluteal"].forEach((m) => secondary.add(m));
  for (const part of plain(ex.secondary_muscles || "").split(/[,;/]/)) {
    const rule = SECONDARY_RULES.find(([re]) => re.test(part));
    rule?.[1].forEach((m) => secondary.add(m));
  }
  primary.forEach((m) => secondary.delete(m));
  return { primary, secondary: [...secondary] };
}
