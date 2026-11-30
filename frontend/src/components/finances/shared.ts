import type { FinanceRecord } from "../../types";
import { localIso } from "../workouts/shared";

export const RECORD_CATEGORIES: Array<[string, string]> = [
  ["alimentacao", "Alimentação"],
  ["cartao", "Fatura do cartão"],
  ["parcelado", "Compra parcelada"],
  ["financiamento", "Financiamento"],
  ["faculdade", "Faculdade"],
  ["moradia", "Moradia, luz e internet"],
  ["transporte", "Transporte"],
  ["assinaturas & lazer", "Assinaturas e lazer"],
  ["saude", "Saúde"],
  ["pessoal", "Pessoal"],
  ["salario", "Salário"],
  ["outros", "Outros"],
];

export const RECORD_TYPES: Array<[string, string]> = [
  ["expense", "Gasto"],
  ["card_bill", "Cartão"],
  ["income", "Entrada"],
];

export const categoryLabel = (c?: string | null) => RECORD_CATEGORIES.find(([v]) => v === c)?.[1] ?? c ?? "Outros";

export const money = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Valor digitado ("1.234,56", "1234.56" ou "1234,5"). Retorna null se não for número. */
export function parseMoney(text: string): number | null {
  const t = text.trim().replace(/[R$\s]/g, "");
  if (!t) return null;
  const thousands = /^-?\d{1,3}(\.\d{3})+$/.test(t); // "1.500" é mil e quinhentos
  const n = Number(t.includes(",") || thousands ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
}

const LOWER = new Set(["de", "da", "do", "das", "dos", "e", "com"]);
const KEEP = new Set(["S/A", "S.A", "LTDA", "ME", "BH", "SP", "MG", "CEMIG"]);
const titleCase = (t: string) =>
  t
    .split(/\s+/)
    .map((w, i) => {
      const up = w.toUpperCase();
      if (KEEP.has(up)) return up === "LTDA" ? "Ltda" : up;
      const low = w.toLowerCase();
      return i > 0 && LOWER.has(low) ? low : low.charAt(0).toUpperCase() + low.slice(1);
    })
    .join(" ");

/** Só para mostrar: "PIX ENVIADO FULANO DE TAL COM SALDO" → "Pix para Fulano de Tal". */
export function prettyTitle(title: string): string {
  const pix = title.match(/^PIX ENVIADO (.+?)(?: COM (?:SALDO|CART[AÃ]O))?$/);
  if (pix) return `Pix para ${titleCase(pix[1])}`;
  if (title === "Recebido: PIX recebido") return "Pix recebido";
  return title;
}

export const monthKey = (iso?: string | null) => (iso || "").slice(0, 7);
export const currentMonth = () => localIso().slice(0, 7);

export function shiftMonth(key: string, by: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthName(key: string, style: "long" | "short" = "long"): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1, 1);
  if (style === "short") return d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
  const name = d.toLocaleDateString("pt-BR", { month: "long" });
  const withYear = y === new Date().getFullYear() ? name : `${name} de ${y}`;
  return withYear.charAt(0).toUpperCase() + withYear.slice(1);
}

export const isIncome = (r: FinanceRecord) => r.record_type === "income";
export const isOverdue = (r: FinanceRecord) =>
  !isIncome(r) && r.status === "pending" && !!r.due_date && r.due_date.slice(0, 10) < localIso();

const sum = (list: FinanceRecord[]) => Math.round(list.reduce((s, r) => s + r.amount, 0) * 100) / 100;

/** O que entrou e saiu em um mês (pela data do lançamento). */
export function monthTotals(records: FinanceRecord[], key: string) {
  const list = records.filter((r) => monthKey(r.due_date) === key);
  const out = list.filter((r) => !isIncome(r));
  const byCategory: Record<string, number> = {};
  for (const r of out) byCategory[r.category || "outros"] = (byCategory[r.category || "outros"] || 0) + r.amount;
  return {
    list,
    income: sum(list.filter(isIncome)),
    spent: sum(out),
    paid: sum(out.filter((r) => r.status === "paid")),
    pending: sum(out.filter((r) => r.status === "pending")),
    categories: Object.entries(byCategory).sort((a, b) => b[1] - a[1]),
  };
}

/** Mais recentes primeiro, sem previsões futuras. */
export function latestRecords(records: FinanceRecord[], n: number): FinanceRecord[] {
  const today = localIso();
  return records
    .filter((r) => r.due_date && r.due_date.slice(0, 10) <= today)
    .sort((a, b) => (b.due_date || "").localeCompare(a.due_date || "") || b.id - a.id)
    .slice(0, n);
}

/** Compras dentro da fatura aberta (a Pluggy guarda a lista nas observações). */
export function openBillItems(notes?: string | null): Array<{ date: string; title: string; amount: number }> {
  if (!notes?.startsWith("Fatura aberta via Pluggy")) return [];
  const body = notes.slice(notes.indexOf(": ") + 2);
  return body
    .split("; ")
    .map((line) => line.match(/^(\d{4}-\d{2}-\d{2}) (.*) R\$ (-?[\d.]+)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ date: m[1], title: m[2].replace(/\s{2,}.*$/, "").trim(), amount: Number(m[3]) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
