"""Agente de treinos: entende o pedido, monta e edita treinos.

O Gemini sugere, mas quem garante o pedido é este arquivo: as restrições lidas do texto
(equipamento, músculos, exercícios proibidos) são conferidas no resultado final. Se o Gemini
não responder, as regras sozinhas montam ou editam o treino.
"""
import json
import re
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any, Optional

from sqlalchemy.orm import Session

from app.models import UsageLog, WorkoutExercise, WorkoutSession
from app.services.exercise_media import IMAGE_CDN
from app.services.workout_suggest import _history, _progress

EQUIPMENTS = ["Barra", "Halteres", "Máquina", "Polia / Cabo", "Peso Corporal", "Barra W"]
GROUPS = ["Peito", "Costas", "Pernas", "Glúteos", "Ombros", "Bíceps", "Tríceps", "Antebraço", "Abdômen", "Cardio"]

# Pedido atual do usuário no chat (para conferir as fichas que o agente cria pela ferramenta)
current_request: ContextVar[str] = ContextVar("workout_request", default="")


def plain(text: Any) -> str:
    from app.services.workout_builder import _plain

    return _plain(str(text or ""))


# ---------------------------------------------------------------- exercícios com peso livre

FREE_WEIGHTS_FLAG = "seeded_free_weights_library"
# (slug, nome, grupo, secundários, equipamento, tipo, foto, execução)
FREE_WEIGHTS: list[tuple[str, str, str, str, str, str, str, str]] = [
    ("supino-reto-halteres", "Supino Reto com Halteres", "Peito", "Tríceps, Ombro anterior", "Halteres", "Composto", "Dumbbell_Bench_Press", "Deitado no banco, desça os halteres ao lado do peito e empurre até quase estender os braços."),
    ("supino-inclinado-barra", "Supino Inclinado com Barra", "Peito", "Tríceps, Ombro anterior", "Barra", "Composto", "Barbell_Incline_Bench_Press_-_Medium_Grip", "Banco a 30-45°. Desça a barra na parte alta do peito e empurre sem tirar as escápulas do banco."),
    ("crucifixo-halteres", "Crucifixo Reto com Halteres", "Peito", "Ombro anterior", "Halteres", "Isolado", "Dumbbell_Flyes", "Cotovelos levemente flexionados. Abra os braços até sentir o peito alongar e feche em arco."),
    ("pullover-halter", "Pullover com Halter", "Peito", "Dorsal, Tríceps", "Halteres", "Isolado", "Straight-Arm_Dumbbell_Pullover", "Deitado, leve o halter para trás da cabeça com os braços quase estendidos e volte acima do peito."),
    ("terra-barra", "Levantamento Terra com Barra", "Costas", "Posterior de coxa, Glúteos, Lombar", "Barra", "Composto", "Barbell_Deadlift", "Barra rente às canelas, coluna neutra. Empurre o chão e estenda o quadril até ficar em pé."),
    ("remada-curvada-halteres", "Remada Curvada com Halteres", "Costas", "Bíceps, Romboides", "Halteres", "Composto", "Bent_Over_Two-Dumbbell_Row", "Tronco inclinado e coluna neutra. Puxe os halteres até o quadril, fechando as escápulas."),
    ("desenvolvimento-barra", "Desenvolvimento de Ombros com Barra", "Ombros", "Tríceps", "Barra", "Composto", "Barbell_Shoulder_Press", "Empurre a barra da altura do queixo até acima da cabeça, com o abdômen firme."),
    ("elevacao-frontal-halteres", "Elevação Frontal com Halteres", "Ombros", "Peito", "Halteres", "Isolado", "Front_Dumbbell_Raise", "Suba os halteres à frente até a altura dos ombros, sem balançar o tronco."),
    ("crucifixo-invertido-halteres", "Crucifixo Invertido com Halteres", "Ombros", "Romboides, Trapézio médio", "Halteres", "Isolado", "Reverse_Flyes", "Tronco inclinado. Abra os braços para os lados até a linha dos ombros, pelo posterior do ombro."),
    ("remada-alta-barra", "Remada Alta com Barra", "Ombros", "Trapézio", "Barra", "Composto", "Upright_Barbell_Row", "Pegada na largura dos ombros. Suba a barra até o peito, com os cotovelos para os lados."),
    ("rosca-direta-barra-reta", "Rosca Direta com Barra Reta", "Bíceps", "Antebraço", "Barra", "Isolado", "Barbell_Curl", "Cotovelos parados ao lado do corpo. Suba a barra sem balançar e desça controlando."),
    ("rosca-concentrada", "Rosca Concentrada com Halter", "Bíceps", "Antebraço", "Halteres", "Isolado", "Concentration_Curls", "Sentado, cotovelo apoiado na coxa. Suba o halter até contrair bem o bíceps."),
    ("triceps-frances-halter", "Tríceps Francês com Halter", "Tríceps", "Ombros", "Halteres", "Isolado", "Standing_Dumbbell_Triceps_Extension", "Halter acima da cabeça. Desça atrás da nuca e estenda sem abrir os cotovelos."),
    ("triceps-coice-halter", "Tríceps Coice com Halter", "Tríceps", "Ombro posterior", "Halteres", "Isolado", "Tricep_Dumbbell_Kickback", "Tronco inclinado, braço junto ao corpo. Estenda o cotovelo para trás e segure 1 segundo."),
    ("supino-fechado-barra", "Supino Fechado com Barra", "Tríceps", "Peito, Ombro anterior", "Barra", "Composto", "Close-Grip_Barbell_Bench_Press", "Pegada na largura dos ombros e cotovelos junto ao corpo. Desça no meio do peito e empurre."),
    ("agachamento-goblet", "Agachamento Goblet com Halter", "Pernas", "Glúteos, Core", "Halteres", "Composto", "Goblet_Squat", "Segure o halter junto ao peito. Agache com o tronco ereto e os joelhos na linha dos pés."),
    ("afundo-halteres", "Afundo com Halteres", "Pernas", "Glúteos", "Halteres", "Composto", "Dumbbell_Lunges", "Dê um passo à frente e desça até os joelhos formarem 90°. Volte empurrando o calcanhar."),
    ("agachamento-frontal-barra", "Agachamento Frontal com Barra", "Pernas", "Glúteos, Core", "Barra", "Composto", "Front_Barbell_Squat", "Barra apoiada na frente dos ombros, cotovelos altos. Agache mantendo o tronco ereto."),
    ("stiff-halteres", "Stiff com Halteres", "Pernas", "Glúteos, Lombar", "Halteres", "Composto", "Stiff-Legged_Dumbbell_Deadlift", "Joelhos quase estendidos. Desça os halteres rente às pernas levando o quadril para trás."),
    ("panturrilha-halteres", "Panturrilha em Pé com Halteres", "Pernas", "", "Halteres", "Isolado", "Standing_Dumbbell_Calf_Raise", "Suba na ponta dos pés, segure 1 segundo e desça até alongar a panturrilha."),
    ("subida-banco-halteres", "Subida no Banco com Halteres (Step-Up)", "Glúteos", "Quadríceps, Posterior de coxa", "Halteres", "Composto", "Dumbbell_Step_Ups", "Suba no banco empurrando pelo calcanhar da perna de cima e desça devagar."),
    ("rosca-punho-halteres", "Rosca de Punho com Halteres", "Antebraço", "", "Halteres", "Isolado", "Palms-Up_Dumbbell_Wrist_Curl_Over_A_Bench", "Antebraços apoiados no banco, palmas para cima. Flexione só os punhos."),
    ("roda-barra-abdominal", "Abdominal Roda com Barra", "Abdômen", "Ombros, Lombar", "Barra", "Composto", "Barbell_Ab_Rollout", "De joelhos, role a barra à frente com o abdômen contraído e volte sem arquear a lombar."),
    ("flexao-lateral-halter", "Flexão Lateral com Halter", "Abdômen", "Oblíquos", "Halteres", "Isolado", "Dumbbell_Side_Bend", "Em pé com um halter, incline o tronco para o lado e volte contraindo o oblíquo."),
]


def ensure_free_weights_seeded(db: Session) -> None:
    """Adiciona exercícios com barra e halteres uma única vez (exclusões continuam valendo)."""
    from app.services.app_settings_store import get_setting, set_setting

    if get_setting(db, FREE_WEIGHTS_FLAG) == "1":
        return
    slugs = {r[0] for r in db.query(WorkoutExercise.slug).all()}
    names = {plain(r[0]) for r in db.query(WorkoutExercise.name).all()}
    for slug, name, group, secondary, equipment, mechanic, photo, how in FREE_WEIGHTS:
        if slug in slugs or plain(name) in names:
            continue
        db.add(WorkoutExercise(
            slug=slug, name=name, muscle_group=group, secondary_muscles=secondary or None, equipment=equipment,
            difficulty="Intermediário", mechanic=mechanic, instructions=how, common_mistakes=None,
            image_urls=[f"{IMAGE_CDN}/{photo}/0.jpg", f"{IMAGE_CDN}/{photo}/1.jpg"], is_custom=False,
        ))
    db.commit()
    set_setting(db, FREE_WEIGHTS_FLAG, "1")


# ---------------------------------------------------------------- leitura do pedido

@dataclass
class Constraints:
    minutes: Optional[int] = None
    groups: list[str] = field(default_factory=list)
    include_cardio: bool = False
    no_cardio: bool = False
    equipment: set[str] = field(default_factory=set)  # vazio = qualquer um
    no_equipment: set[str] = field(default_factory=set)
    no_groups: set[str] = field(default_factory=set)
    no_words: list[str] = field(default_factory=list)  # nomes de exercício proibidos
    words: list[str] = field(default_factory=list)  # exercícios pedidos pelo nome
    count: Optional[int] = None
    sets: Optional[int] = None
    reps: Optional[str] = None
    rest: Optional[int] = None
    goal: Optional[str] = None
    unavailable: list[str] = field(default_factory=list)  # pediu, mas não existe na biblioteca

    def allows(self, name: str, group: str, equipment: str) -> bool:
        eq = normalize_equipment(equipment)
        if self.equipment and eq not in self.equipment:
            # Cardio pedido junto de "só barra e halter": aceita sem aparelho (corda, escalador)
            if not (group == "Cardio" and self.include_cardio and eq == "Peso Corporal"):
                return False
        if eq in self.no_equipment or group in self.no_groups or (group == "Cardio" and self.no_cardio):
            return False
        # "sem barra" também tira a polia com barra reta (mas não o que dá para fazer com halter)
        if "Barra" in self.no_equipment and "barra" in plain(name) and "halter" not in plain(name) and "barra fixa" not in plain(name):
            return False
        return not any(w in plain(name) for w in self.no_words)

    def describe(self) -> list[str]:
        out = []
        if self.minutes:
            out.append(f"{self.minutes} min")
        if self.groups:
            out.append(", ".join(self.groups))
        if self.equipment:
            names = [e for e in EQUIPMENTS if e in self.equipment and not (e == "Barra W" and "Barra" in self.equipment)]
            out.append("só " + " e ".join(names).lower())
        if self.no_equipment:
            out.append("sem " + ", ".join(e for e in EQUIPMENTS if e in self.no_equipment).lower())
        if self.no_groups:
            out.append("sem " + ", ".join(sorted(self.no_groups)).lower())
        if self.no_words:
            out.append("sem " + ", ".join(self.no_words))
        if self.count:
            out.append(f"{self.count} exercício" + ("s" if self.count > 1 else ""))
        if self.sets or self.reps:
            out.append(f"{self.sets or ''}x{self.reps}" if self.reps and self.sets else f"{self.sets} séries" if self.sets else f"{self.reps} reps")
        if self.rest is not None:
            out.append(f"{self.rest}s de descanso")
        if self.goal:
            out.append(self.goal.lower())
        if self.include_cardio:
            out.append("com cardio")
        return out


def normalize_equipment(value: Any) -> str:
    p = plain(value)
    if "barra w" in p:
        return "Barra W"
    if "barra fixa" in p or "corporal" in p or "corpo" in p:
        return "Peso Corporal"
    if "barra" in p:
        return "Barra"
    if "halter" in p:
        return "Halteres"
    if "polia" in p or "cabo" in p:
        return "Polia / Cabo"
    if "maquina" in p or "smith" in p or "aparelho" in p:
        return "Máquina"
    return str(value or "").strip() or "Peso Corporal"


# "barra fixa" e "paralela" vêm antes: não são a barra de pesos
_EQUIPMENT_PATTERNS: list[tuple[str, set[str]]] = [
    (r"\bbarras? fixas?\b|\bparalelas?\b", {"Peso Corporal"}),
    (r"\bbarras? w\b|\bbarra ez\b", {"Barra W"}),
    (r"\bpesos? livres?\b", {"Barra", "Halteres", "Barra W"}),
    (r"\bpeso (?:corporal|do corpo)\b|\bcalistenia\b|\bsem (?:nenhum )?(?:equipamentos?|pesos?|aparelhos? nenhum)\b", {"Peso Corporal"}),
    (r"\bbarras?\b(?: (?:reta|livre|olimpica|longa)s?)?", {"Barra", "Barra W"}),
    (r"\bhalter(?:es|e|is|s)?\b|\balter(?:es|is|s)?\b|\bdumbb?ells?\b", {"Halteres"}),
    (r"\bmaquinas?\b|\baparelhos?\b|\bsmith\b", {"Máquina"}),
    (r"\bpolias?\b|\bcabos?\b|\bcross ?over\b", {"Polia / Cabo"}),
]
_UNAVAILABLE = [(r"\bkettlebells?\b", "kettlebell"), (r"\belasticos?\b|\bminiband", "elástico"), (r"\btrx\b", "TRX"), (r"\bmedicine ?ball\b", "medicine ball")]
_NEGATION = re.compile(
    r"\b(?:sem|exceto|fora|evit\w+|nao (?:quero|posso|consigo|tenho|usar|uso|faco|fazer|coloc\w+|inclu\w+|bot\w+)(?: (?:fazer|usar|treinar|ter))?|tir(?:a|e|ar)|remov(?:a|e|er)|exclu(?:a|i|ir))\b"
    r"(.*?)(?=,|;|\.|$|\bmas\b|\bsomente\b|\bso\b|\bapenas\b|\bcom\b|\bquero\b|\bcoloc\w+|\badicion\w+|\btroc\w+|\bpor\b)"
)
_FILLER = {
    "o", "a", "os", "as", "um", "uma", "uns", "umas", "de", "do", "da", "dos", "das", "e", "ou", "com", "no", "na", "nos", "nas", "em", "para", "pra",
    "por", "que", "eu", "me", "meu", "minha", "treino", "treinar", "exercicio", "exercicios", "fazer", "usar", "quero", "preciso", "nenhum", "nenhuma",
    "qualquer", "tipo", "mais", "menos", "todos", "todas", "tudo", "hoje", "dor", "ele", "ela", "isso", "esse", "essa", "nao", "ja", "la", "serie", "series",
}


def _equipment_in(text: str) -> set[str]:
    found: set[str] = set()
    for pattern, eqs in _EQUIPMENT_PATTERNS:
        if re.search(pattern, text):
            found |= eqs
            text = re.sub(pattern, " ", text)
    return found


def _strip_equipment(text: str) -> str:
    for pattern, _ in _EQUIPMENT_PATTERNS:
        text = re.sub(pattern, " ", text)
    return text


def _groups_in(text: str) -> list[str]:
    from app.services.workout_builder import GROUP_KEYWORDS

    out: list[str] = []
    for kw, gs in GROUP_KEYWORDS:
        # palavras curtas ("abs", "core") só valem inteiras
        if re.search(r"\b" + re.escape(kw) + (r"\b" if len(kw) <= 4 else ""), text):
            out += [g for g in gs if g not in out]
    return out


# Nomes de exercício que as pessoas falam (sem acento)
_EXERCISE_WORDS = [
    "supino", "crucifixo", "crossover", "flexao", "puxada", "remada", "pulldown", "pullover", "levantamento terra", "terra", "agachamento", "leg press",
    "extensora", "flexora", "stiff", "bulgaro", "hack", "elevacao pelvica", "hip thrust", "abdutora", "panturrilha", "desenvolvimento", "elevacao lateral",
    "elevacao frontal", "face pull", "encolhimento", "rosca direta", "rosca martelo", "rosca scott", "rosca concentrada", "rosca alternada", "rosca",
    "triceps testa", "triceps frances", "triceps coice", "triceps corda", "mergulho", "prancha", "abdominal", "infra", "afundo", "goblet", "step-up",
    "barra fixa", "esteira", "bicicleta", "eliptico", "escada", "pular corda", "escalador", "peck deck", "voador",
]


def _exercise_words(text: str) -> list[str]:
    out: list[str] = []
    for w in sorted(_EXERCISE_WORDS, key=len, reverse=True):
        if re.search(r"\b" + re.escape(w), text):
            out.append(w)
            text = re.sub(r"\b" + re.escape(w), " ", text)
    return out


def parse_constraints(text: str, editing: bool = False) -> Constraints:
    """Lê equipamento, músculos, tempo, séries e proibições. Ao editar, "troca X por um com halter" não vira "só halter"."""
    from app.services.workout_builder import CARDIO_KEYWORDS

    c = Constraints()
    t = re.sub(r"\s+", " ", plain(text)).strip()

    # Descanso sai antes, para "descanso de 1 min" não virar o tempo do treino
    for pattern in (r"(?:descanso|intervalo|pausa)s?(?: entre (?:as )?series)?(?: de| com)? (\d+) ?(s|seg\w*|min\w*|m)\b", r"(\d+) ?(s|seg\w*|min\w*|m) (?:de |entre )?(?:descanso|intervalo|pausa)"):
        m = re.search(pattern, t)
        if m:
            c.rest = int(m.group(1)) * (60 if m.group(2).startswith("m") else 1)
            c.rest = max(0, min(c.rest, 300))
            t = t[: m.start()] + " " + t[m.end():]
            break

    m = re.search(r"(\d+(?:[.,]\d+)?) ?(?:horas?|h)(?![a-z])(?: ?e? ?(\d{1,2}) ?(?:min\w*)?)?", t)
    if m:
        c.minutes = int(float(m.group(1).replace(",", ".")) * 60) + int(m.group(2) or 0)
        t = t[: m.start()] + " " + t[m.end():]
    else:
        m = re.search(r"(\d+) ?(?:min\w*|m\b)", t)
        if m:
            c.minutes = int(m.group(1))
            t = t[: m.start()] + " " + t[m.end():]
    if c.minutes is None and "meia hora" in t:
        c.minutes = 30
    if c.minutes is not None:
        c.minutes = max(10, min(c.minutes, 180))

    m = re.search(r"\b(\d{1,2}) ?(?:x|series? (?:de|com)) ?(\d{1,3}(?: ?(?:-|a|ate) ?\d{1,3})?)(?: repeticoes| reps)?\b", t)
    if m and 1 <= int(m.group(1)) <= 10:
        c.sets = int(m.group(1))
        c.reps = re.sub(r" ?(?:-|a|ate) ?", "-", m.group(2))
    else:
        m = re.search(r"\b(\d{1,2}) series\b", t)
        if m and 1 <= int(m.group(1)) <= 10:
            c.sets = int(m.group(1))
        m = re.search(r"\b(\d{1,3}(?: ?(?:-|a|ate) ?\d{1,3})?) (?:repeticoes|reps)\b", t)
        if m:
            c.reps = re.sub(r" ?(?:-|a|ate) ?", "-", m.group(1))
    m = re.search(r"\b(\d{1,2}|um|dois|tres|quatro|cinco|seis|sete|oito) exercicios?\b", t)
    if m:
        words = {"um": 1, "dois": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6, "sete": 7, "oito": 8}
        n = words.get(m.group(1)) or int(m.group(1))
        c.count = n if 1 <= n <= 15 else None
        # "adiciona um exercício" não é "quero 1 exercício no total"
        if editing and not re.search(r"\b(?:deix\w*|fi(?:ca|que|car)|total|reduz\w*|diminu\w*|so|apenas|somente)\b[^,.;]*\bexercicio", t):
            c.count = None
    if re.search(r"\bforca\b", t):
        c.goal = "Força"
    elif re.search(r"\bhipertrofia\b|\bganhar massa\b", t):
        c.goal = "Hipertrofia"
    elif re.search(r"\bresistencia\b|\bdefini\w+\b|\bqueimar\b", t):
        c.goal = "Resistência"

    # "sem equipamento" é um pedido (peso do corpo), não uma proibição
    positive = t
    bodyweight = re.search(r"\bsem (?:nenhum )?(?:equipamentos?|pesos?)\b", t)
    if bodyweight:
        c.equipment |= {"Peso Corporal"}
        positive = positive.replace(bodyweight.group(0), " ")

    # Só "sem/não quero" proíbe. Ao editar, "tira X" é uma ação sobre o treino, tratada à parte
    for neg in list(_NEGATION.finditer(positive)):
        head, body = neg.group(0), neg.group(1)
        if editing and re.match(r"(?:tir|remov|exclu)", head):
            continue
        eqs = _equipment_in(body)
        rest = _strip_equipment(body)
        words = _exercise_words(rest)
        for w in words:
            rest = re.sub(r"\b" + re.escape(w), " ", rest)
        groups = _groups_in(rest)
        if any(k in rest for k in CARDIO_KEYWORDS):
            c.no_cardio = True
        c.no_equipment |= eqs
        c.no_groups |= set(groups)
        c.no_words += [w for w in words if w not in c.no_words]
        positive = positive.replace(head, " ", 1)

    for pattern, label in _UNAVAILABLE:
        if re.search(pattern, positive):
            c.unavailable.append(label)

    c.words = [w for w in _exercise_words(positive) if w not in c.no_words]
    eqs = _equipment_in(positive)
    if re.search(r"\bbarra fixa\b", positive) and "barra fixa" in c.words and not re.search(r"\b(?:so|somente|apenas)\b", positive):
        eqs -= {"Peso Corporal"}  # "com barra fixa" pede o exercício, não limita o treino
    if editing:
        only = re.search(r"\b(?:so|somente|apenas|exclusivamente)\b", positive)
        swap = re.search(r"\b(?:troc|substitu|mud|coloc|adicion|inclu|acrescent|tir|remov)\w*", positive)
        if only:
            eqs = _equipment_in(positive[only.end():]) or _equipment_in(positive[: only.start()])
        elif swap:
            eqs = set()
    c.equipment |= eqs
    if not c.equipment and not editing and re.search(r"\bem casa\b", positive):
        c.equipment = {"Peso Corporal", "Halteres"}
    c.equipment -= c.no_equipment

    c.groups = [g for g in _groups_in(_without_exercises(positive, c.words)) if g not in c.no_groups]
    c.include_cardio = any(re.search(r"\b" + k, positive) for k in CARDIO_KEYWORDS) and not c.no_cardio
    return c


def _without_exercises(text: str, words: list[str]) -> str:
    """"tríceps testa" pede o exercício, mas também é treino de tríceps: só remove nomes que enganam o grupo."""
    for w in ("elevacao pelvica", "barra fixa"):
        if w in words:
            text = text.replace(w, " ")
    return text


# ---------------------------------------------------------------- apoio

def _first_int(value: Any, default: int) -> int:
    m = re.search(r"\d+", str(value or ""))
    return int(m.group()) if m else default


def goal_scheme(goal: Optional[str], mechanic: Optional[str] = None) -> tuple[int, str, int]:
    """(séries, reps, descanso)"""
    compound = (mechanic or "") == "Composto"
    if goal == "Força":
        return (5, "4-6", 150) if compound else (4, "6-8", 120)
    if goal == "Resistência":
        return 3, "15-20", 45
    return (4, "8-10", 90) if compound else (3, "10-12", 60)


def estimate_minutes(items: list[dict[str, Any]]) -> int:
    total = 0.0
    for it in items:
        if it.get("muscle_group") == "Cardio":
            total += _first_int(it.get("reps"), 10)
            continue
        sets = int(it.get("sets") or 3)
        reps = _first_int(it.get("reps"), 10)
        total += 1.5 + sets * (reps * 3.5 + int(it.get("rest_seconds") or 60)) / 60
    return int(round(total))


def _lib_item(ex: WorkoutExercise, last: Optional[dict], c: Constraints, sets: Optional[int] = None, reps: Optional[str] = None,
              rest: Optional[int] = None, notes: Optional[str] = None) -> dict[str, Any]:
    if ex.muscle_group == "Cardio":
        minutes = _first_int(reps, 15)
        return {"exercise_id": ex.id, "exercise_name": ex.name, "muscle_group": "Cardio", "equipment": ex.equipment, "sets": 1,
                "reps": f"{minutes} min", "target_weight_kg": 0.0, "rest_seconds": 0, "rir": "", "notes": notes or "Ritmo moderado.",
                "superset_group": None, "ref": None}
    d_sets, d_reps, d_rest = goal_scheme(c.goal, ex.mechanic)
    weight, why = _progress(last)
    return {
        "exercise_id": ex.id, "exercise_name": ex.name, "muscle_group": ex.muscle_group, "equipment": ex.equipment,
        "sets": c.sets or sets or d_sets, "reps": c.reps or reps or d_reps, "target_weight_kg": weight,
        "rest_seconds": c.rest if c.rest is not None else (rest if rest is not None else d_rest),
        "rir": "1-2 RIR", "notes": notes or why, "superset_group": None, "ref": None,
    }


class _Library:
    def __init__(self, db: Session):
        self.all = db.query(WorkoutExercise).order_by(WorkoutExercise.id.asc()).all()
        self.by_id = {e.id: e for e in self.all}
        _, self.last = _history(db.query(WorkoutSession).all())

    def last_of(self, ex: WorkoutExercise) -> Optional[dict]:
        return self.last.get(ex.name.lower())

    def ranked(self, c: Constraints, group: Optional[str] = None, used: Optional[set[int]] = None) -> list[WorkoutExercise]:
        pool = [
            e for e in self.all
            if (group is None or e.muscle_group == group) and e.id not in (used or set()) and c.allows(e.name, e.muscle_group, e.equipment)
        ]
        wanted = lambda e: any(w in plain(e.name) for w in c.words)
        return sorted(pool, key=lambda e: (
            0 if wanted(e) else 1,
            -(self.last_of(e) or {}).get("times", 0),
            0 if (e.mechanic or "") == "Composto" else 1,
            e.id,
        ))

    def find(self, name: str, c: Optional[Constraints] = None) -> Optional[WorkoutExercise]:
        """Exercício da biblioteca mais parecido com o nome dado (precisa casar as palavras importantes)."""
        target = {w for w in re.findall(r"[a-z0-9]+", plain(name)) if w not in _FILLER and len(w) > 2}
        if not target:
            return None
        best, best_score = None, 0.0
        for e in self.all:
            if c and not c.allows(e.name, e.muscle_group, e.equipment):
                continue
            words = {w for w in re.findall(r"[a-z0-9]+", plain(e.name)) if w not in _FILLER and len(w) > 2}
            hit = len(target & words)
            score = hit / len(target) + 0.2 * hit / max(1, len(words))
            if hit and score > best_score:
                best, best_score = e, score
        return best if best_score >= 0.6 else None


# ---------------------------------------------------------------- Gemini

def _ask_gemini(db: Session, system: str, prompt: str, operation: str) -> Optional[dict[str, Any]]:
    """Resposta em JSON, ou None se o Gemini não estiver disponível."""
    from app.services.app_settings_store import get_agent_model
    from app.services.agent import MODEL_FALLBACK_CHAIN
    from app.services import ai_providers
    from app.services.embeddings import get_genai_client

    external = ai_providers.active_external(db)
    client = None if external else get_genai_client()
    if client is None and not external:
        return None
    schema = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "summary": {"type": "string"},
            "allowed_equipment": {"type": "array", "items": {"type": "string", "enum": EQUIPMENTS}},
            "exercises": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "ref": {"type": "string"},
                        "sets": {"type": "integer"},
                        "reps": {"type": "string"},
                        "rest_seconds": {"type": "integer"},
                        "notes": {"type": "string"},
                    },
                    "required": ["ref", "sets", "reps", "rest_seconds"],
                },
            },
        },
        "required": ["title", "summary", "allowed_equipment", "exercises"],
    }
    if external:
        try:
            data, used = ai_providers.generate_json(external, system, prompt, schema)
            if not isinstance(data.get("exercises"), list):
                raise ValueError("resposta fora do formato")
            db.add(UsageLog(model=external.model, operation=operation, input_tokens=used["input"],
                            output_tokens=used["output"], total_tokens=used["input"] + used["output"],
                            user_Preview=prompt[:200]))
            db.commit()
            return data
        except Exception as exc:
            db.rollback()
            print(f"[Agente de treino] {external.label} falhou: {str(exc)[:160]}")
            return None
    first = get_agent_model(db)
    for model in ([first] + [m for m in MODEL_FALLBACK_CHAIN if m != first])[:2]:
        try:
            res = client.models.generate_content(
                model=model,
                contents=prompt,
                config={"system_instruction": system, "response_mime_type": "application/json", "response_schema": schema, "temperature": 0.2},
            )
            data = json.loads(res.text or "")
            if not isinstance(data, dict) or not isinstance(data.get("exercises"), list):
                raise ValueError("resposta fora do formato")
            usage = getattr(res, "usage_metadata", None)
            db.add(UsageLog(
                model=model, operation=operation,
                input_tokens=getattr(usage, "prompt_token_count", 0) or 0,
                output_tokens=getattr(usage, "candidates_token_count", 0) or 0,
                total_tokens=getattr(usage, "total_token_count", 0) or 0,
                user_Preview=prompt[:200],
            ))
            db.commit()
            return data
        except Exception as exc:
            db.rollback()
            print(f"[Agente de treino] modelo '{model}' falhou: {str(exc)[:160]}")
    return None


_SYSTEM = """Você é um personal trainer. Responda só com JSON, em português do Brasil.
Use apenas os exercícios listados, pelo código (ref). Nunca invente códigos.
Cumpra exatamente o pedido: equipamento, músculos, tempo, quantidade, séries, repetições e o que a pessoa NÃO quer.
Em allowed_equipment, coloque os equipamentos a que a pessoa limitou o treino INTEIRO ("só tenho halteres" -> ["Halteres"]). Se ela não limitou, devolva [].
Se ela disser "barra", inclua "Barra" e "Barra W". "Barra fixa" é Peso Corporal.
Comece pelos exercícios compostos. summary: 1 ou 2 frases simples dizendo o que foi feito. notes: dica curta de execução (máx. 80 caracteres)."""


def _catalog(lib: _Library, pool: list[WorkoutExercise]) -> str:
    lines = []
    for e in pool:
        last = lib.last_of(e)
        done = f" | última carga {last['weight']:g} kg" if last and last["weight"] > 0 else ""
        lines.append(f"e{e.id}: {e.name} | {e.muscle_group} | {e.equipment} | {e.mechanic}{done}")
    return "\n".join(lines)


def _clean_numbers(raw: dict) -> tuple[int, str, int, Optional[str]]:
    sets = max(1, min(int(raw.get("sets") or 3), 8))
    reps = re.sub(r"\s", "", str(raw.get("reps") or "10")).replace("min", " min")
    if not re.fullmatch(r"\d{1,3}(?:-\d{1,3})?(?: min)?", reps):
        reps = str(_first_int(reps, 10))
    rest = max(0, min(int(raw.get("rest_seconds") or 0), 300))
    return sets, reps, rest, (str(raw.get("notes") or "").strip()[:120] or None)


# ---------------------------------------------------------------- montar

def compose(db: Session, text: str, minutes: Optional[int] = None, groups: Optional[list[str]] = None, include_cardio: Optional[bool] = None) -> dict[str, Any]:
    """Monta um treino a partir do pedido em texto livre."""
    from datetime import date

    from app.services.workout_suggest import suggest_today

    ensure_free_weights_seeded(db)
    c = parse_constraints(text)
    if minutes:
        c.minutes = minutes
    if groups is not None:
        c.groups = [g for g in groups if g != "Cardio"]
    if include_cardio is not None:
        c.include_cardio = include_cardio
    target = c.minutes or 45
    if c.minutes is None:
        target = 45
    lib = _Library(db)
    asked_groups = list(c.groups)
    if not c.groups and not c.include_cardio:
        named = [e for e in lib.all if any(w in plain(e.name) for w in c.words) and c.allows(e.name, e.muscle_group, e.equipment)]
        c.groups = list(dict.fromkeys(e.muscle_group for e in named if e.muscle_group != "Cardio"))
    if not c.groups and not c.include_cardio:
        # Não disse o músculo: usa o grupo da vez, dentro do que foi pedido
        c.groups = [g.strip() for g in str(suggest_today(db)["muscle_groups"] or "").split(",") if g.strip() in GROUPS and g.strip() != "Cardio" and g.strip() not in c.no_groups]
    warnings = _gaps(lib, c)

    pool = [e for e in lib.all if c.allows(e.name, e.muscle_group, e.equipment) and (e.muscle_group in c.groups or (e.muscle_group == "Cardio" and c.include_cardio))]
    items: list[dict[str, Any]] = []
    title, summary, source = "", "", "rules"
    if text.strip() and pool:
        data = _ask_gemini(
            db, _SYSTEM,
            f"Pedido: {text}\n\nTempo total: {target} minutos (cerca de {'6 a 7' if target < 45 else '8'} minutos por exercício).\n"
            + (f"Quantidade de exercícios: {c.count}\n" if c.count else "")
            + f"Monte o treino escolhendo destes exercícios:\n{_catalog(lib, pool)}",
            "workout_compose",
        )
        if data:
            extra = {e for e in data.get("allowed_equipment") or [] if e in EQUIPMENTS}
            if extra and not c.equipment and _limits_equipment(text):
                c.equipment = extra - c.no_equipment
            items = _resolve(lib, c, data["exercises"], current=[], allowed_ids={e.id for e in pool})
            title, summary, source = str(data.get("title") or "")[:80], str(data.get("summary") or "")[:300], "agent"
    if not items:
        source, title, summary = "rules", "", ""
    items = _complete(lib, c, items, target)

    strength_count = sum(i["muscle_group"] != "Cardio" for i in items)
    if c.count and strength_count < c.count:
        warnings.append(f"Você pediu {c.count} exercícios, mas sua biblioteca só tem {strength_count} que atendem ao pedido.")
    elif not c.count and items and estimate_minutes(items) < target - 10:
        warnings.append(f"Com o que atende ao pedido, dá cerca de {estimate_minutes(items)} min. Cadastre mais exercícios ou amplie o pedido.")
    if not items:
        warnings.append("Nenhum exercício da biblioteca atende a esse pedido.")
    label_groups = list(dict.fromkeys(i["muscle_group"] for i in items))
    if not title:
        strength = [g for g in label_groups if g != "Cardio"]
        names = strength + (["Cardio"] if "Cardio" in label_groups else [])
        title = " e ".join([", ".join(names[:-1]), names[-1]]) if len(names) > 1 else (names[0] if names else "Treino")
    understood = c.describe()
    if not asked_groups and c.groups and not c.words:
        chip = ", ".join(c.groups)
        understood = [f"músculos da vez: {chip}" if u == chip else u for u in understood]
    sessions = db.query(WorkoutSession).all()
    return {
        "title": title if re.search(r"\bmin\b", title) else f"{title} ({target} min)",
        "plan_id": None,
        "muscle_groups": ", ".join(label_groups),
        "minutes": target,
        "reason": " ".join(filter(None, [summary or (f"Treino montado para cerca de {estimate_minutes(items)} minutos." if items else ""), *warnings])),
        "understood": understood,
        "source": source,
        "trained_today": any((s.session_date or "")[:10] == date.today().isoformat() for s in sessions),
        "exercises": [_as_suggestion(i, lib) for i in items],
    }


def _limits_equipment(text: str) -> bool:
    """O pedido fala em limitar o equipamento? ("sem máquina" proíbe, não limita)"""
    return bool(re.search(r"\b(?:so|somente|apenas|exclusivamente|tenho|em casa)\b", plain(text)))


def _gaps(lib: _Library, c: Constraints) -> list[str]:
    """Avisa o que não dá para cumprir, em vez de trocar por outra coisa em silêncio."""
    out = []
    for g in c.groups:
        if not lib.ranked(c, g):
            out.append(f"Não há exercício de {g} com o equipamento pedido na sua biblioteca.")
    if c.unavailable:
        out.append(f"Sua biblioteca não tem exercícios com {', '.join(c.unavailable)}.")
    if c.include_cardio and not lib.ranked(c, "Cardio"):
        out.append("Não há cardio com o equipamento pedido.")
    return out


def _resolve(lib: _Library, c: Constraints, raw_list: list, current: list[dict], allowed_ids: Optional[set[int]] = None) -> list[dict[str, Any]]:
    """Códigos do Gemini -> exercícios reais. Descarta o que não existe, repete ou fere o pedido."""
    out: list[dict[str, Any]] = []
    used_ids: set[int] = set()
    used_refs: set[int] = set()
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        m = re.fullmatch(r"([ec])(\d+)", str(raw.get("ref") or "").strip().lower())
        if not m:
            continue
        try:
            sets, reps, rest, notes = _clean_numbers(raw)
        except (TypeError, ValueError):
            continue
        n = int(m.group(2))
        if m.group(1) == "c":
            if n >= len(current) or n in used_refs:
                continue
            base = dict(current[n])
            cardio = base.get("muscle_group") == "Cardio"
            item = {**base, "ref": n, "sets": 1 if cardio else sets, "reps": f"{_first_int(reps, 10)} min" if cardio else reps, "rest_seconds": 0 if cardio else rest}
            used_refs.add(n)
        else:
            ex = lib.by_id.get(n)
            if not ex or ex.id in used_ids or (allowed_ids is not None and ex.id not in allowed_ids):
                continue
            item = _lib_item(ex, lib.last_of(ex), c, sets, reps, rest, notes)
        if not c.allows(item["exercise_name"], item["muscle_group"], item["equipment"]):
            continue
        if item.get("exercise_id") in used_ids:
            continue
        if item.get("exercise_id"):
            used_ids.add(item["exercise_id"])
        out.append(item)
    return out


def _complete(lib: _Library, c: Constraints, items: list[dict[str, Any]], target: int) -> list[dict[str, Any]]:
    """Garante cada grupo pedido, a quantidade e o tempo (completa ou corta)."""
    by_rules = not items
    used = {i["exercise_id"] for i in items if i.get("exercise_id")}
    strength = [i for i in items if i["muscle_group"] != "Cardio"]
    cardio = [i for i in items if i["muscle_group"] == "Cardio"]

    if c.include_cardio and not cardio:
        pool = lib.ranked(c, "Cardio", used)
        minutes = target if not c.groups else max(5, min(20, round(target * 0.25 / 5) * 5))
        if pool and not c.groups and minutes >= 30 and len(pool) > 1:
            cardio = [_lib_item(pool[0], None, c, reps=str(minutes // 2), notes="Ritmo moderado (consegue conversar)."),
                      _lib_item(pool[1], None, c, reps=str(minutes - minutes // 2), notes="Intervalado: 1 min forte / 1 min leve.")]
        elif pool:
            cardio = [_lib_item(pool[0], None, c, reps=str(minutes), notes="Cardio no fim do treino, em ritmo moderado.")]
        used |= {i["exercise_id"] for i in cardio}
    elif cardio and estimate_minutes(cardio) < 5:
        # O Gemini às vezes manda "1 min": usa um tempo que faça sentido
        cardio = cardio[:1]
        cardio[0]["reps"] = f"{max(5, min(20, round(target * 0.25 / 5) * 5)) if c.groups else target} min"
    budget = target - estimate_minutes(cardio)

    def add(group: str) -> bool:
        pool = lib.ranked(c, group, used)
        if not pool:
            return False
        strength.append(_lib_item(pool[0], lib.last_of(pool[0]), c))
        used.add(pool[0].id)
        return True

    for g in c.groups:
        if not any(i["muscle_group"] == g for i in strength):
            add(g)
    # Completa revezando os grupos até encher o tempo (ou a quantidade pedida)
    while c.groups:
        full = len(strength) >= c.count if c.count else estimate_minutes(strength) + 5 > budget or len(strength) >= 10
        if full:
            break
        order = sorted(c.groups, key=lambda g: sum(i["muscle_group"] == g for i in strength))
        if not any(add(g) for g in order):
            break
    if by_rules:
        strength.sort(key=lambda i: c.groups.index(i["muscle_group"]) if i["muscle_group"] in c.groups else 99)
    if c.count:
        if len(strength) > c.count:
            del strength[c.count:]
    else:
        # Acabaram os exercícios e sobrou tempo: mais uma série em cada
        for limit in (4, 5):
            for i in strength:
                if not c.sets and i["sets"] < limit and estimate_minutes(strength) + 3 <= budget - 5:
                    i["sets"] += 1
        # Passou do tempo: tira séries e depois exercícios, sem zerar nenhum grupo
        while strength and estimate_minutes(strength) > budget + 5:
            if not c.sets and any(i["sets"] > 3 for i in strength):
                max((i for i in strength if i["sets"] > 3), key=lambda i: i["sets"])["sets"] -= 1
                continue
            counts = {g: sum(i["muscle_group"] == g for i in strength) for g in {i["muscle_group"] for i in strength}}
            removable = [i for i in strength if counts[i["muscle_group"]] > 1]
            if removable:
                strength.remove(removable[-1])
            elif not c.sets and any(i["sets"] > 2 for i in strength):
                max(strength, key=lambda i: i["sets"])["sets"] -= 1
            else:
                break
    return strength + cardio


def _as_suggestion(i: dict[str, Any], lib: _Library) -> dict[str, Any]:
    ex = lib.by_id.get(i.get("exercise_id") or 0)
    return {
        "exercise_id": i.get("exercise_id"), "exercise_name": i["exercise_name"], "muscle_group": i["muscle_group"], "equipment": i["equipment"],
        "sets_count": i["sets"], "reps": i["reps"], "weight_kg": i["target_weight_kg"], "rest_seconds": i["rest_seconds"], "notes": i.get("notes"),
        "image_urls": (ex.image_urls if ex else None) or [],
    }


# ---------------------------------------------------------------- editar

def edit(db: Session, text: str, title: str, exercises: list[dict[str, Any]], locked: Optional[set[int]] = None) -> dict[str, Any]:
    """Propõe a edição de um treino. Não grava nada: quem aplica é o usuário.

    `locked`: posições já feitas no treino ao vivo; ficam como estão.
    """
    ensure_free_weights_seeded(db)
    locked = locked or set()
    c = parse_constraints(text, editing=True)
    lib = _Library(db)
    current = [_normalize(e, lib) for e in exercises]
    source, summary, warnings = "rules", "", _gaps(lib, c)

    listing = "\n".join(
        f"c{i}: {e['exercise_name']} | {e['muscle_group']} | {e['equipment']} | {e['sets']}x{e['reps']} | descanso {e['rest_seconds']}s" + (" | JÁ FEITO, mantenha igual" if i in locked else "")
        for i, e in enumerate(current)
    )
    pool = [e for e in lib.all if c.allows(e.name, e.muscle_group, e.equipment)]
    data = _ask_gemini(
        db, _SYSTEM,
        f"Edite o treino \"{title}\" conforme o pedido. Devolva a lista COMPLETA do treino já editado, na ordem.\n"
        "Mantenha (código c) tudo o que o pedido não mandou mudar, com os mesmos números. Novos exercícios usam o código e.\n"
        "Se trocar um exercício, use outro do mesmo músculo, salvo se o pedido disser diferente. title: mantenha o nome, salvo se pedirem outro.\n\n"
        f"Pedido: {text}\n\nTreino atual:\n{listing}\n\nExercícios disponíveis:\n{_catalog(lib, pool)}",
        "workout_edit",
    )
    new_title = title
    result: list[dict[str, Any]] = []
    if data:
        extra = {e for e in data.get("allowed_equipment") or [] if e in EQUIPMENTS}
        # Só aceita o limite do Gemini se o próprio pedido fala de limitar o treino
        if extra and not c.equipment and _limits_equipment(text):
            c.equipment = extra - c.no_equipment
        free = Constraints(**{**c.__dict__})
        result = _resolve(lib, free, data["exercises"], current)
        if result:
            source, summary, new_title = "agent", str(data.get("summary") or "")[:300], (str(data.get("title") or "").strip()[:120] or title)
    if not result:
        result, summary = _edit_by_rules(lib, c, text, current, locked)

    result = _keep_untouched(c, text, current, result)
    result = _enforce(lib, c, current, result, locked)
    verbs = plain(text)
    wants_more = re.search(r"\b(?:adicion|coloc|inclu|acrescent|bota|bote|mais (?:um|uma|dois|duas|\d|exercicio))|\bcom cardio\b", verbs)
    wants_swap = re.search(r"\b(?:troc|substitu|mud)", verbs)
    if re.search(r"\b(?:tir|remov|exclu)(?:a|e|o|ar|er|ir)\b", verbs) and not wants_more and not wants_swap and not c.equipment:
        result = [i for i in result if i.get("ref") is not None]  # "tira X" não é "troca X"
    elif not wants_more and not c.count and not c.include_cardio:
        for extra_item in [i for i in reversed(result) if i.get("ref") is None]:
            if len(result) <= len(current):
                break
            result.remove(extra_item)
    changes = _diff(current, result)
    if not changes:
        if source == "rules" and not c.describe():
            warnings.append("Não entendi o que mudar. Tente, por exemplo: \"troca o supino por crucifixo\" ou \"deixa só com barra e halter\".")
        else:
            warnings.append("O treino já atende ao pedido: nada a mudar.")
        summary = ""
    if source == "rules" and changes:
        warnings.append("O Gemini não respondeu agora; apliquei o que as regras do app entenderam. Confira antes de aplicar.")
    return {
        "title": new_title,
        "summary": summary if changes else "",
        "source": source,
        "understood": c.describe(),
        "warnings": warnings,
        "changes": changes,
        "minutes": estimate_minutes(result),
        "target_muscles": ", ".join(dict.fromkeys(i["muscle_group"] for i in result)),
        "exercises": result,
    }


def _normalize(e: dict[str, Any], lib: _Library) -> dict[str, Any]:
    ex = lib.by_id.get(e.get("exercise_id") or 0) or next((x for x in lib.all if x.name.lower() == str(e.get("exercise_name", "")).lower()), None)
    return {
        "exercise_id": ex.id if ex else e.get("exercise_id"),
        "exercise_name": str(e.get("exercise_name") or (ex.name if ex else "Exercício")),
        "muscle_group": str(e.get("muscle_group") or (ex.muscle_group if ex else "Geral")),
        # o equipamento da biblioteca vale mais que o anotado na ficha
        "equipment": ex.equipment if ex else normalize_equipment(e.get("equipment")),
        "sets": max(1, int(e.get("sets") or 3)),
        "reps": str(e.get("reps") or "10"),
        "target_weight_kg": float(e.get("target_weight_kg") or 0),
        "rest_seconds": int(e.get("rest_seconds") if e.get("rest_seconds") is not None else 60),
        "rir": str(e.get("rir") or ""),
        "notes": e.get("notes"),
        "superset_group": e.get("superset_group"),
        "ref": None,
    }


def _replacement(lib: _Library, c: Constraints, item: dict[str, Any], used: set[int]) -> Optional[dict[str, Any]]:
    pool = lib.ranked(c, item["muscle_group"], used)
    if not pool:
        return None
    old = lib.by_id.get(item.get("exercise_id") or 0)
    words = set(re.findall(r"[a-z]{4,}", plain(item["exercise_name"])))
    pool.sort(key=lambda e: (-len(words & set(re.findall(r"[a-z]{4,}", plain(e.name)))), 0 if old and e.mechanic == old.mechanic else 1))
    ex = pool[0]
    return _lib_item(ex, lib.last_of(ex), c, item["sets"], item["reps"], item["rest_seconds"])


def _keep_untouched(c: Constraints, text: str, current: list[dict], result: list[dict]) -> list[dict[str, Any]]:
    """O Gemini só pode mexer no que foi pedido: o resto volta aos números originais."""
    t = plain(text)
    rest_free = c.minutes or re.search(r"descans|interval|pausa|intens|forca|pesad|leve|rapid|circuit|hipertrof|resisten|defini", t)
    numbers_free = rest_free or c.sets or c.reps or re.search(r"serie|repet|reps|volume|carga", t)
    taken = {i["ref"] for i in result if i.get("ref") is not None}
    out = []
    for item in result:
        item = dict(item)
        if item.get("ref") is None and item.get("exercise_id"):
            n = next((k for k, e in enumerate(current) if k not in taken and e["exercise_id"] == item["exercise_id"]), None)
            if n is not None:  # mesmo exercício com outro código
                taken.add(n)
                item = {**current[n], "ref": n, "sets": item["sets"], "reps": item["reps"], "rest_seconds": item["rest_seconds"]}
        if item.get("ref") is not None:
            old = current[item["ref"]]
            aimed = any(w in plain(old["exercise_name"]) for w in c.words) if c.words else True
            if not rest_free:
                item["rest_seconds"] = old["rest_seconds"]
            if not numbers_free or not aimed:
                item["sets"], item["reps"] = old["sets"], old["reps"]
        out.append(item)
    return out


def _enforce(lib: _Library, c: Constraints, current: list[dict], result: list[dict], locked: set[int]) -> list[dict[str, Any]]:
    """Última palavra: restrições do pedido valem para o treino todo; séries já feitas nunca mudam."""
    out: list[dict[str, Any]] = []
    for item in result:
        if item.get("ref") in locked:
            out.append({**current[item["ref"]], "ref": item["ref"]})
        elif c.allows(item["exercise_name"], item["muscle_group"], item["equipment"]):
            out.append(item)
        else:
            used = {i["exercise_id"] for i in out + result if i.get("exercise_id")}
            rep = _replacement(lib, c, item, used)
            if rep:
                out.append(rep)
    for n in sorted(locked):
        if n < len(current) and not any(i.get("ref") == n for i in out):
            out.insert(min(n, len(out)), {**current[n], "ref": n})
    # Se o Gemini descartou um exercício proibido sem pôr outro, repõe (pedido de equipamento não é pedido para encurtar)
    if (c.equipment or c.no_equipment) and not c.minutes and not c.count:
        for n, item in enumerate(current):
            if n in locked or any(i.get("ref") == n for i in out) or c.allows(item["exercise_name"], item["muscle_group"], item["equipment"]):
                continue
            same = sum(i["muscle_group"] == item["muscle_group"] for i in out)
            before = sum(i["muscle_group"] == item["muscle_group"] for i in current)
            if same < before:
                rep = _replacement(lib, c, item, {i["exercise_id"] for i in out if i.get("exercise_id")})
                if rep:
                    out.insert(min(n, len(out)), rep)
    # Números pedidos: no treino inteiro, ou só no exercício/músculo citado
    for item in out:
        if item["muscle_group"] == "Cardio" or item.get("ref") in locked:
            continue
        if c.words or c.groups:
            target = any(w in plain(item["exercise_name"]) for w in c.words) if c.words else item["muscle_group"] in c.groups
            if not target:
                continue
        if c.rest is not None:
            item["rest_seconds"] = c.rest
        if c.sets:
            item["sets"] = c.sets
        if c.reps:
            item["reps"] = c.reps
    # Superset só faz sentido com pelo menos dois
    for item in out:
        g = item.get("superset_group")
        if g and sum(i.get("superset_group") == g for i in out) < 2:
            item["superset_group"] = None
    return out


_CLAUSE = re.compile(r"[,;.]| e (?=(?:troc|substitu|tir|remov|adicion|coloc|inclu|acrescent|deix|aument|diminu))| depois ")


def _edit_by_rules(lib: _Library, c: Constraints, text: str, current: list[dict], locked: set[int]) -> tuple[list[dict], str]:
    """Edição sem o Gemini: trocar, tirar, adicionar, mais/menos séries e restrições."""
    out: list[dict[str, Any]] = [{**e, "ref": i} for i, e in enumerate(current)]
    done: list[str] = []

    def match(fragment: str) -> list[dict]:
        frag = plain(fragment)
        words = _exercise_words(frag)
        hits = [i for i in out if any(w in plain(i["exercise_name"]) for w in words)] if words else []
        if not hits:
            toks = {w for w in re.findall(r"[a-z]{4,}", frag) if w not in _FILLER}
            hits = [i for i in out if toks & set(re.findall(r"[a-z]{4,}", plain(i["exercise_name"])))] if toks else []
        if not hits:
            groups = _groups_in(frag) + (["Cardio"] if "cardio" in frag else [])
            hits = [i for i in out if i["muscle_group"] in groups]
        return [i for i in hits if i.get("ref") not in locked]

    for clause in _CLAUSE.split(plain(text)):
        clause = clause.strip()
        m = re.search(r"\b(?:troc\w*|substitu\w*|mud\w*)\b(.+?)(?:\bpor\b|\bpra\b|\bpara\b|\bpel[oa]\b)(.+)", clause)
        if m:
            for old in match(m.group(1))[:1]:
                used = {i["exercise_id"] for i in out if i.get("exercise_id")}
                wish = Constraints(**{**c.__dict__, "equipment": _equipment_in(m.group(2)) or c.equipment})
                new = lib.find(m.group(2), wish)
                if new and new.id not in used:
                    rep = _lib_item(new, lib.last_of(new), c, old["sets"], old["reps"], old["rest_seconds"])
                else:
                    rep = _replacement(lib, wish, old, used)
                if rep:
                    out[out.index(old)] = rep
                    done.append("troca feita")
            continue
        m = re.search(r"\b(?:troc\w*|substitu\w*)\b(.+)", clause)
        if m:
            for old in match(m.group(1))[:1]:
                rep = _replacement(lib, c, old, {i["exercise_id"] for i in out if i.get("exercise_id")})
                if rep:
                    out[out.index(old)] = rep
                    done.append("troca feita")
            continue
        m = re.search(r"\b(?:tir\w*|remov\w*|exclu\w*)\b(.+)", clause)
        if m:
            eqs = _equipment_in(m.group(1))
            hits = match(_strip_equipment(m.group(1)))
            by_eq = [i for i in (hits or out) if i["equipment"] in eqs and i.get("ref") not in locked]
            hits = by_eq or hits  # "tira o tríceps na polia": só o da polia
            for h in hits:
                out.remove(h)
                done.append("exercício retirado")
            continue
        m = re.search(r"\b(?:mais|aument\w*)\b.*\bseries?\b|\b(?:menos|diminu\w*)\b.*\bseries?\b", clause)
        if m and not c.sets:
            delta = 1 if re.search(r"\b(?:mais|aument)", clause) else -1
            for i in match(clause) or [x for x in out if x.get("ref") not in locked]:
                if i["muscle_group"] != "Cardio":
                    i["sets"] = max(1, min(8, i["sets"] + delta))
            done.append("séries ajustadas")
            continue
        m = re.search(r"\b(?:adicion\w*|coloc\w*|inclu\w*|acrescent\w*|bot[ae]\w*|mais (?:um|uma|dois|duas|\d))\b(.*)", clause)
        if m:
            used = {i["exercise_id"] for i in out if i.get("exercise_id")}
            n = {"dois": 2, "duas": 2}.get((re.search(r"\b(dois|duas)\b", clause) or [None, ""])[1] if re.search(r"\b(dois|duas)\b", clause) else "", 1)
            wish = Constraints(**{**c.__dict__, "equipment": _equipment_in(m.group(1)) or c.equipment})
            wants_cardio = "cardio" in clause or c.include_cardio
            new = lib.find(m.group(1), wish) if _exercise_words(m.group(1)) else None
            for _ in range(n):
                if new is None or new.id in used:
                    group = "Cardio" if wants_cardio else next(iter(_groups_in(m.group(1))), None)
                    options = lib.ranked(wish, group, used) if group else []
                    new = options[0] if options else None
                if new:
                    out.append(_lib_item(new, lib.last_of(new), c, reps="15" if new.muscle_group == "Cardio" else None))
                    used.add(new.id)
                    done.append("exercício adicionado")
                    new = None
    if c.count:
        for extra_item in [i for i in reversed(out) if i.get("ref") not in locked][: max(0, len(out) - c.count)]:
            out.remove(extra_item)
    if c.minutes:
        while len(out) > 1 and estimate_minutes(out) > c.minutes + 3:
            free = [i for i in out if i.get("ref") not in locked]
            if not free:
                break
            heavy = [i for i in free if i["sets"] > 3]
            if heavy:
                heavy[-1]["sets"] -= 1
            else:
                out.remove(free[-1])
        done.append(f"ajustado para {c.minutes} min")
    return out, ""


def _diff(before: list[dict], after: list[dict]) -> list[dict[str, str]]:
    """Lista simples do que muda, para a pessoa conferir."""
    changes: list[dict[str, str]] = []
    kept = {i["ref"]: i for i in after if i.get("ref") is not None}
    removed = [(n, e) for n, e in enumerate(before) if n not in kept]
    added = [i for i in after if i.get("ref") is None]
    same = {e["exercise_id"]: n for n, e in removed if e.get("exercise_id")}
    for item in list(added):
        if item.get("exercise_id") in same:  # o Gemini devolveu o mesmo exercício com outro código
            n = same[item["exercise_id"]]
            item["ref"] = n
            kept[n] = item
            added.remove(item)
            removed = [(k, e) for k, e in removed if k != n]
    for n, e in removed:
        pair = next((a for a in added if a["muscle_group"] == e["muscle_group"]), None)
        if pair:
            added.remove(pair)
            changes.append({"type": "swap", "text": f"{e['exercise_name']} → {pair['exercise_name']} ({pair['sets']}x{pair['reps']})"})
        else:
            changes.append({"type": "remove", "text": e["exercise_name"]})
    for a in added:
        changes.append({"type": "add", "text": f"{a['exercise_name']} ({a['reps'] if a['muscle_group'] == 'Cardio' else str(a['sets']) + 'x' + a['reps']})"})
    for n, item in sorted(kept.items()):
        old, parts = before[n], []
        if old["sets"] != item["sets"] or old["reps"] != item["reps"]:
            parts.append(f"{old['sets']}x{old['reps']} → {item['sets']}x{item['reps']}")
        if old["rest_seconds"] != item["rest_seconds"]:
            parts.append(f"descanso {old['rest_seconds']}s → {item['rest_seconds']}s")
        if parts:
            changes.append({"type": "change", "text": f"{item['exercise_name']}: {', '.join(parts)}"})
    order = [i["ref"] for i in after if i.get("ref") is not None]
    if not changes and order != sorted(order):
        changes.append({"type": "change", "text": "Nova ordem dos exercícios"})
    return changes


# ---------------------------------------------------------------- fichas criadas pelo agente

def enforce_plan_exercises(db: Session, request_text: str, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Confere a ficha que o agente criou: corrige o equipamento e troca o que fere o pedido."""
    c = parse_constraints(request_text)
    # Uma ficha completa não é limitada pelos músculos/tempo do texto; só pelo que é proibido ou exclusivo
    c = Constraints(equipment=c.equipment, no_equipment=c.no_equipment, no_groups=c.no_groups, no_words=c.no_words, no_cardio=c.no_cardio, include_cardio=c.include_cardio)
    lib = _Library(db)
    out: list[dict[str, Any]] = []
    for e in items:
        item = _normalize(e, lib)
        if not c.allows(item["exercise_name"], item["muscle_group"], item["equipment"]):
            used = {i["exercise_id"] for i in out if i.get("exercise_id")} | {x.get("exercise_id") for x in items if x.get("exercise_id")}
            rep = _replacement(lib, c, item, used)
            if not rep:
                continue
            item = rep
        if item.get("exercise_id") and any(i.get("exercise_id") == item["exercise_id"] for i in out):
            continue
        item.pop("ref", None)
        out.append(item)
    return out
