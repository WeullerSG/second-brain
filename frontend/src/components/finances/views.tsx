import React, { useMemo, useState } from "react";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, CreditCard, Pencil, Plus, Search } from "lucide-react";
import type { CardBill, FinanceAccount, FinanceRecord, FinanceSummary, InstallmentContractItem } from "../../types";
import { HBar } from "../workouts/charts";
import { Empty, SectionHeader, Stat, formatDay, localIso, relativeDay } from "../workouts/shared";
import {
  categoryLabel,
  currentMonth,
  isIncome,
  isOverdue,
  latestRecords,
  money,
  monthKey,
  monthName,
  monthTotals,
  openBillItems,
  prettyTitle,
  shiftMonth,
} from "./shared";

interface ViewProps {
  finance: FinanceSummary;
  onOpenRecord: (r: FinanceRecord) => void;
}

/** Seta, título, detalhe e valor: a linha usada em todas as listas de lançamentos. */
export const RecordRow: React.FC<{ record: FinanceRecord; onClick: () => void; showDate?: boolean }> = ({ record: r, onClick, showDate = true }) => {
  const income = isIncome(r);
  const overdue = isOverdue(r);
  const details = [showDate && r.due_date ? relativeOrDay(r.due_date) : null, categoryLabel(r.category), r.account_name].filter(Boolean);
  return (
    <button type="button" className="og-row" onClick={onClick}>
      <span className="og-l2 shrink-0" aria-hidden>
        {income ? <ArrowDownLeft className="w-4 h-4 og-green" /> : r.record_type === "card_bill" ? <CreditCard className="w-4 h-4" /> : <ArrowUpRight className="w-4 h-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="og-subhead truncate" title={r.title}>{prettyTitle(r.title)}</div>
        <div className="og-cap og-l2 truncate">{details.join(" · ")}</div>
      </div>
      <div className="text-right shrink-0">
        <div className={`og-subhead og-semibold og-num ${income ? "og-green" : ""}`}>
          {income ? "+" : "−"} {money(r.amount)}
        </div>
        {r.status === "pending" && (
          <span className={`og-badge ${overdue ? "red" : "gold"}`}>{overdue ? "Vencido" : income ? "A receber" : "A pagar"}</span>
        )}
      </div>
    </button>
  );
};

function relativeOrDay(iso: string): string {
  const d = iso.slice(0, 10);
  return d > localIso() ? formatDay(d) : relativeDay(d);
}

const MonthPicker: React.FC<{ value: string; onChange: (k: string) => void }> = ({ value, onChange }) => (
  <div className="flex items-center justify-between gap-2">
    <button type="button" className="og-icon-btn" aria-label="Mês anterior" onClick={() => onChange(shiftMonth(value, -1))}>
      <ChevronLeft className="w-4 h-4" />
    </button>
    <div className="og-callout og-semibold text-center">{monthName(value)}</div>
    <button type="button" className="og-icon-btn" aria-label="Próximo mês" onClick={() => onChange(shiftMonth(value, 1))}>
      <ChevronRight className="w-4 h-4" />
    </button>
  </div>
);

const Line: React.FC<{ label: string; value: string; strong?: boolean; className?: string }> = ({ label, value, strong, className }) => (
  <div className={`flex items-baseline justify-between gap-3 py-1 og-subhead ${className ?? ""}`}>
    <span className={strong ? "og-semibold" : "og-l2"}>{label}</span>
    <span className={`og-num shrink-0 ${strong ? "og-semibold" : ""}`}>{value}</span>
  </div>
);

const billTitle = (b: CardBill) => `${b.is_open ? "Fatura aberta" : "Fatura"}${b.month_label ? ` de ${b.month_label.split("/")[0].toLowerCase()}` : ""}`;

// ------------------------------------------------------------------ Resumo

export const FinanceHome: React.FC<
  ViewProps & { duplicates: React.ReactNode; onGo: (tab: "cards" | "statement" | "future" | "analysis") => void; onEditSalary: () => void }
> = ({ finance, duplicates, onGo, onOpenRecord, onEditSalary }) => {
  const [allOverdue, setAllOverdue] = useState(false);
  const today = localIso();
  const month = currentMonth();
  const totals = useMemo(() => monthTotals(finance.records, month), [finance.records, month]);
  const sf = finance.salary_forecast;
  const salary = sf?.monthly_salary ?? finance.monthly_salary ?? 0;
  const extra = sf?.extra_income_this_month ?? 0;
  const leftover = sf?.current_month_leftover ?? salary + extra - totals.spent;
  const bills = (finance.card_bills ?? []).filter((b) => b.amount != null);
  const limit = shiftMonth(month, 1);
  const toPay = finance.records
    .filter((r) => r.record_type === "expense" && r.status === "pending" && r.due_date && r.due_date.slice(0, 10) >= today && monthKey(r.due_date) <= limit)
    .sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
  const overdue = finance.records.filter(isOverdue).sort((a, b) => (a.due_date || "").localeCompare(b.due_date || ""));
  const nextTotal = bills.reduce((s, b) => s + (b.amount ?? 0), 0) + toPay.reduce((s, r) => s + r.amount, 0);
  const topMax = totals.categories[0]?.[1] ?? 0;

  return (
    <div className="pb-10">
      <div className="px-4 pt-4">
        <div className="og-card">
          <div className="og-foot og-l2">{leftover >= 0 ? "Sobra" : "Falta"} do salário em {monthName(month).toLowerCase()}</div>
          <div className="og-large og-num mt-0.5" style={leftover < 0 ? { color: "var(--red)" } : undefined}>
            {money(Math.abs(leftover))}
          </div>
          <div className="og-hair my-3" />
          <button type="button" className="w-full text-left" onClick={onEditSalary} aria-label="Editar salário">
            <div className="flex items-baseline justify-between gap-3 py-1 og-subhead">
              <span className="og-l2 flex items-center gap-1.5">
                Salário <Pencil className="w-3 h-3" aria-hidden />
              </span>
              <span className="og-num">{money(salary)}</span>
            </div>
          </button>
          {extra > 0 && <Line label="Outras entradas" value={`+ ${money(extra)}`} />}
          <Line label="Já pago" value={`− ${money(totals.paid)}`} />
          {totals.pending > 0 && <Line label="Ainda pendente" value={`− ${money(totals.pending)}`} />}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-2">
          <div className="og-card">
            <Stat value={money(finance.total_balance)} label="Saldo em conta" />
          </div>
          <button type="button" className="og-card og-card-press text-left" onClick={() => onGo("cards")}>
            <Stat value={money(bills.reduce((s, b) => s + (b.amount ?? 0), 0))} label={bills.length === 1 ? "Fatura do cartão" : "Faturas dos cartões"} />
          </button>
        </div>
      </div>

      {duplicates}

      {overdue.length > 0 && (
        <>
          <SectionHeader
            title={`Vencidos (${overdue.length})`}
            action={
              <span className="og-subhead og-semibold og-num og-red">{money(overdue.reduce((s, r) => s + r.amount, 0))}</span>
            }
          />
          <div className="px-4">
            <div className="og-list">
              {(allOverdue ? overdue : overdue.slice(0, 3)).map((r) => (
                <RecordRow key={r.id} record={r} onClick={() => onOpenRecord(r)} />
              ))}
            </div>
            {overdue.length > 3 && (
              <button type="button" className="og-btn gray sm full mt-2" onClick={() => setAllOverdue(!allOverdue)} aria-expanded={allOverdue}>
                {allOverdue ? "Mostrar menos" : `Ver todos (${overdue.length})`}
              </button>
            )}
            <p className="og-foot og-l2 mt-2 px-1">Já pagou? Toque no lançamento e marque como pago.</p>
          </div>
        </>
      )}

      <SectionHeader title="Próximos pagamentos" action={nextTotal > 0 ? <span className="og-subhead og-semibold og-num">{money(nextTotal)}</span> : undefined} />
      <div className="px-4">
        {bills.length + toPay.length === 0 ? (
          <Empty title="Nada a pagar por enquanto" text="Faturas e contas pendentes até o fim do próximo mês aparecem aqui." />
        ) : (
          <div className="og-list">
            {bills.map((b) => (
              <button key={b.account_id} type="button" className="og-row" onClick={() => onGo("cards")}>
                <CreditCard className="w-4 h-4 og-l2 shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="og-subhead truncate">{b.account_name}</div>
                  <div className="og-cap og-l2 truncate">
                    {billTitle(b)}
                    {b.due_date ? ` · vence ${formatDay(b.due_date)}` : ""}
                  </div>
                </div>
                <span className="og-subhead og-semibold og-num shrink-0">{money(b.amount)}</span>
                <ChevronRight className="w-4 h-4 og-l3 shrink-0" aria-hidden />
              </button>
            ))}
            {toPay.map((r) => (
              <RecordRow key={r.id} record={r} onClick={() => onOpenRecord(r)} />
            ))}
          </div>
        )}
      </div>

      {totals.categories.length > 0 && (
        <>
          <SectionHeader
            title="Para onde foi este mês"
            action={
              <button className="og-btn plain sm" onClick={() => onGo("analysis")}>
                Ver análise
              </button>
            }
          />
          <div className="px-4">
            <div className="og-card" style={{ paddingTop: 8, paddingBottom: 8 }}>
              {totals.categories.slice(0, 4).map(([cat, v]) => (
                <HBar key={cat} label={categoryLabel(cat)} value={v} max={topMax} right={<span className="og-num">{money(v)}</span>} />
              ))}
            </div>
          </div>
        </>
      )}

      <SectionHeader
        title="Últimos lançamentos"
        action={
          <button className="og-btn plain sm" onClick={() => onGo("statement")}>
            Ver extrato
          </button>
        }
      />
      <div className="px-4">
        {finance.records.length === 0 ? (
          <Empty title="Nenhum lançamento ainda" text="Conecte seu banco na aba Ajustes ou toque em + para lançar." />
        ) : (
          <div className="og-list">
            {latestRecords(finance.records, 6).map((r) => (
              <RecordRow key={r.id} record={r} onClick={() => onOpenRecord(r)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ Cartões

export const CardsView: React.FC<ViewProps & { onEditAccount: (a: FinanceAccount | null) => void }> = ({ finance, onOpenRecord, onEditAccount }) => {
  const cards = finance.accounts.filter((a) => a.account_type === "credit_card");
  const others = finance.accounts.filter((a) => a.account_type !== "credit_card");
  return (
    <div className="pb-10">
      <SectionHeader
        title="Cartões"
        action={
          <button className="og-btn plain sm" onClick={() => onEditAccount(null)}>
            <Plus className="w-4 h-4" /> Adicionar
          </button>
        }
      />
      <div className="px-4 space-y-3">
        {cards.length === 0 && <Empty icon={<CreditCard className="w-6 h-6" />} title="Nenhum cartão" text="Conecte o banco em Ajustes ou adicione um cartão." />}
        {cards.map((card) => (
          <CardBlock key={card.id} card={card} finance={finance} onOpenRecord={onOpenRecord} onEdit={() => onEditAccount(card)} />
        ))}
      </div>

      <SectionHeader title="Contas" action={<span className="og-subhead og-semibold og-num">{money(finance.total_balance)}</span>} />
      <div className="px-4">
        {others.length === 0 ? (
          <Empty title="Nenhuma conta" text="Conecte o banco em Ajustes ou adicione uma conta." />
        ) : (
          <div className="og-list">
            {others.map((a) => (
              <button key={a.id} type="button" className="og-row" onClick={() => onEditAccount(a)}>
                <div className="min-w-0 flex-1">
                  <div className="og-subhead truncate">{a.name}</div>
                  <div className="og-cap og-l2">{a.account_type === "investment" ? "Investimento" : "Conta"}</div>
                </div>
                <span className="og-subhead og-semibold og-num shrink-0">{money(a.balance)}</span>
                <ChevronRight className="w-4 h-4 og-l3 shrink-0" aria-hidden />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const CardBlock: React.FC<{ card: FinanceAccount; finance: FinanceSummary; onOpenRecord: (r: FinanceRecord) => void; onEdit: () => void }> = ({
  card,
  finance,
  onOpenRecord,
  onEdit,
}) => {
  const [open, setOpen] = useState(false);
  const bill = finance.card_bills?.find((b) => b.account_id === card.id);
  const own = finance.records.filter((r) => r.account_name === card.name && r.record_type === "card_bill");
  const billRecords = bill?.due_date ? own.filter((r) => r.status === "pending" && monthKey(r.due_date) === monthKey(bill.due_date)) : [];
  const items = billRecords.flatMap((r) => openBillItems(r.notes));
  const history = own
    .filter((r) => r.status === "paid")
    .sort((a, b) => (b.due_date || "").localeCompare(a.due_date || ""))
    .slice(0, 6);
  const used = card.balance;
  const free = Math.max(0, (card.credit_limit || 0) - used);

  return (
    <div className="og-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="og-callout og-semibold truncate">{card.name}</div>
          <div className="og-cap og-l2">
            {[card.closing_day && `fecha dia ${card.closing_day}`, card.due_day && `vence dia ${card.due_day}`].filter(Boolean).join(" · ") || "Cartão de crédito"}
          </div>
        </div>
        <button type="button" className="og-icon-btn" onClick={onEdit} aria-label={`Editar ${card.name}`}>
          <Pencil className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-3">
        <div className="og-foot og-l2">{bill ? billTitle(bill) : "Fatura"}</div>
        <div className="og-large og-num">{bill?.amount != null ? money(bill.amount) : "Sem dados"}</div>
        {bill?.due_date && <div className="og-foot og-l2">Vence em {formatDay(bill.due_date, { day: "numeric", month: "long" })}</div>}
        {!!bill && bill.overdue_amount > 0 && (
          <div className="og-foot og-red og-semibold mt-1 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden /> {money(bill.overdue_amount)} vencido
          </div>
        )}
      </div>

      {card.credit_limit > 0 && (
        <div className="mt-4">
          <div className="og-progress" style={{ height: 6 }}>
            <span style={{ width: `${Math.min(100, (used / card.credit_limit) * 100)}%` }} />
          </div>
          <div className="flex justify-between gap-2 og-cap og-l2 mt-1.5 og-num">
            <span>Limite usado {money(used)}</span>
            <span>Livre {money(free)}</span>
          </div>
          <p className="og-cap og-l3 mt-1">O limite usado inclui parcelas dos próximos meses.</p>
        </div>
      )}

      {(billRecords.length > 0 || history.length > 0) && (
        <button type="button" className="og-btn gray sm full mt-4" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Ocultar detalhes" : "Ver compras e faturas"}
        </button>
      )}
      {open && (
        <div className="mt-3">
          {items.length > 0 ? (
            <>
              <div className="og-foot og-l2 mb-1">Nesta fatura ({items.length})</div>
              {items.map((it, i) => (
                <div key={i} className="flex items-baseline justify-between gap-3 py-1.5 og-subhead">
                  <span className="min-w-0 truncate">
                    <span className="og-l2 og-foot og-num">{formatDay(it.date)}</span> {it.title}
                  </span>
                  <span className={`og-num shrink-0 ${it.amount < 0 ? "og-green" : ""}`}>{money(it.amount)}</span>
                </div>
              ))}
            </>
          ) : (
            billRecords.map((r) => (
              <button key={r.id} type="button" className="flex w-full items-baseline justify-between gap-3 py-1.5 og-subhead text-left" onClick={() => onOpenRecord(r)}>
                <span className="min-w-0 truncate">{r.title}</span>
                <span className="og-num shrink-0">{money(r.amount)}</span>
              </button>
            ))
          )}
          {history.length > 0 && (
            <>
              <div className="og-hair my-3" />
              <div className="og-foot og-l2 mb-1">Pagas</div>
              {history.map((r) => (
                <button key={r.id} type="button" className="flex w-full items-baseline justify-between gap-3 py-1.5 og-subhead text-left" onClick={() => onOpenRecord(r)}>
                  <span className="min-w-0 truncate">{r.due_date ? monthName(monthKey(r.due_date)) : r.title}</span>
                  <span className="og-num og-l2 shrink-0">{money(r.amount)}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ Extrato

type Filter = "all" | "out" | "in" | "card" | "pending";
const FILTERS: Array<[Filter, string]> = [
  ["all", "Tudo"],
  ["out", "Gastos"],
  ["in", "Entradas"],
  ["card", "Cartão"],
  ["pending", "Pendentes"],
];

export const StatementView: React.FC<ViewProps> = ({ finance, onOpenRecord }) => {
  const [month, setMonth] = useState(currentMonth());
  const [filter, setFilter] = useState<Filter>("all");
  const [account, setAccount] = useState("");
  const [query, setQuery] = useState("");
  const totals = useMemo(() => monthTotals(finance.records, month), [finance.records, month]);

  const q = query.trim().toLowerCase();
  // Com busca, procura em todos os meses
  const list = (q ? finance.records : totals.list)
    .filter((r) => {
      if (account && r.account_name !== account) return false;
      if (filter === "in" && !isIncome(r)) return false;
      if (filter === "out" && r.record_type !== "expense") return false;
      if (filter === "card" && r.record_type !== "card_bill") return false;
      if (filter === "pending" && r.status !== "pending") return false;
      return !q || `${r.title} ${prettyTitle(r.title)} ${categoryLabel(r.category)} ${r.account_name}`.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.due_date || "").localeCompare(a.due_date || "") || b.id - a.id)
    .slice(0, 300);
  const days: Array<[string, FinanceRecord[]]> = [];
  for (const r of list) {
    const d = (r.due_date || "").slice(0, 10);
    if (days[days.length - 1]?.[0] === d) days[days.length - 1][1].push(r);
    else days.push([d, [r]]);
  }
  const accounts = [...new Set(finance.records.map((r) => r.account_name))].sort();

  return (
    <div className="pb-10">
      <div className="px-4 pt-4 space-y-3">
        <div className="og-card">
          <MonthPicker value={month} onChange={setMonth} />
          <div className="grid grid-cols-2 gap-3 mt-3">
            <Stat value={money(totals.income)} label="Entrou" />
            <Stat value={money(totals.spent)} label={totals.pending > 0 ? `Saiu (${money(totals.pending)} pendente)` : "Saiu"} />
          </div>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 og-l3 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
          <input className="og-input" style={{ paddingLeft: 36 }} placeholder="Buscar em todos os meses" aria-label="Buscar lançamentos" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="og-scroll-x" role="group" aria-label="Filtros">
          {FILTERS.map(([v, l]) => (
            <button key={v} type="button" className={`og-chip ${filter === v ? "on" : ""}`} aria-pressed={filter === v} onClick={() => setFilter(v)}>
              {l}
            </button>
          ))}
        </div>
        {accounts.length > 1 && (
          <select className="og-select" aria-label="Conta ou cartão" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Todas as contas e cartões</option>
            {accounts.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="px-4">
        {days.length === 0 && (
          <div className="mt-4">
            <Empty title="Nada encontrado" text="Mude o mês ou os filtros." />
          </div>
        )}
        {days.map(([d, rows]) => (
          <div key={d}>
            <div className="og-sec" style={{ marginLeft: 0 }}>
              {d ? formatDay(d, { weekday: "short", day: "numeric", month: "long", year: q ? "numeric" : undefined }) : "Sem data"}
            </div>
            <div className="og-list">
              {rows.map((r) => (
                <RecordRow key={r.id} record={r} showDate={false} onClick={() => onOpenRecord(r)} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ Próximos meses

export const FutureView: React.FC<ViewProps & { onNewInstallment: () => void; onEditInstallment: (i: InstallmentContractItem) => void }> = ({
  finance,
  onOpenRecord,
  onNewInstallment,
  onEditInstallment,
}) => {
  const months = finance.upcoming_months ?? [];
  const [idx, setIdx] = useState(0);
  const m = months[Math.min(idx, months.length - 1)];
  const inst = finance.installments_summary;
  const active = (inst?.items ?? []).filter((i) => i.remaining_installments > 0);

  return (
    <div className="pb-10">
      {m && (
        <div className="px-4 pt-4">
          <div className="og-scroll-x mb-3" role="group" aria-label="Mês">
            {months.map((x, i) => (
              <button key={x.month_key} type="button" className={`og-chip ${x === m ? "on" : ""}`} aria-pressed={x === m} onClick={() => setIdx(i)}>
                {monthName(x.month_key)}
              </button>
            ))}
          </div>
          <div className="og-card">
            <div className="og-foot og-l2">
              {m.projected_leftover >= 0 ? "Deve sobrar" : "Deve faltar"} em {monthName(m.month_key).toLowerCase()}
            </div>
            <div className="og-large og-num mt-0.5" style={m.projected_leftover < 0 ? { color: "var(--red)" } : undefined}>
              {money(Math.abs(m.projected_leftover))}
            </div>
            <div className="og-hair my-3" />
            <Line label="Salário" value={money(m.expected_salary)} />
            <Line label="Faturas" value={`− ${money(m.card_accumulated_total)}`} />
            {m.installments_total > 0 && <Line label="Parcelas" value={`− ${money(m.installments_total)}`} />}
            <Line label="Contas fixas (previsão)" value={`− ${money(m.recurring_bills_total)}`} />
            <p className="og-cap og-l3 mt-2">Só o que já está lançado. Compras novas no cartão ainda vão somar.</p>
          </div>
          {m.items.length > 0 && (
            <div className="og-list mt-2">
              {m.items.map((r) => (
                <RecordRow key={r.id} record={r} onClick={() => onOpenRecord(r)} />
              ))}
            </div>
          )}
        </div>
      )}

      <SectionHeader
        title="Compras parceladas"
        action={
          <button className="og-btn plain sm" onClick={onNewInstallment}>
            <Plus className="w-4 h-4" /> Adicionar
          </button>
        }
      />
      <div className="px-4">
        {active.length === 0 ? (
          <Empty title="Nenhuma parcela em aberto" text="Parcelas do cartão conectado aparecem sozinhas." />
        ) : (
          <>
            <div className="og-card mb-2 grid grid-cols-2 gap-3">
              <Stat value={money(inst?.total_remaining_debt)} label="Falta pagar" />
              <Stat value={money(inst?.monthly_total)} label="Por mês, hoje" />
            </div>
            <div className="og-list">
              {active.map((i) => {
                const done = Math.max(0, i.total_installments - i.remaining_installments);
                return (
                  <button key={i.id} type="button" className="og-row" onClick={() => onEditInstallment(i)}>
                    <div className="min-w-0 flex-1">
                      <div className="og-subhead truncate">{i.title}</div>
                      <div className="og-cap og-l2 truncate">
                        {i.account_name} · {i.remaining_installments === 1 ? "falta 1 parcela" : `faltam ${i.remaining_installments} parcelas`} de {i.total_installments}
                      </div>
                      <div className="og-progress mt-1.5">
                        <span style={{ width: `${(done / Math.max(1, i.total_installments)) * 100}%` }} />
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="og-subhead og-semibold og-num">{money(i.installment_amount)}</div>
                      <div className="og-cap og-l2 og-num">resta {money(i.remaining_total_amount)}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ Análise

export const AnalysisView: React.FC<{ finance: FinanceSummary }> = ({ finance }) => {
  const [month, setMonth] = useState(currentMonth());
  const months = useMemo(
    () => Array.from({ length: 6 }, (_, i) => shiftMonth(currentMonth(), i - 5)).map((key) => ({ key, ...monthTotals(finance.records, key) })),
    [finance.records]
  );
  const max = Math.max(1, ...months.flatMap((m) => [m.income, m.spent]));
  const shown = useMemo(() => monthTotals(finance.records, month), [finance.records, month]);
  const catMax = shown.categories[0]?.[1] ?? 0;
  const diff = shown.income - shown.spent;

  return (
    <div className="pb-10">
      <SectionHeader title="Últimos 6 meses" />
      <div className="px-4">
        <div className="og-card">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="og-callout og-semibold">{monthName(month)}</span>
            <span className="flex gap-4 og-foot og-l2">
              <Legend color="var(--fin-in)" label={`Entrou ${money(shown.income)}`} />
              <Legend color="var(--fin-out)" label={`Saiu ${money(shown.spent)}`} />
            </span>
          </div>
          <div className="flex items-end gap-2 mt-4" style={{ height: 150 }}>
            {months.map((m) => (
              <button
                key={m.key}
                type="button"
                className="flex-1 h-full flex flex-col justify-end items-center gap-1.5"
                aria-pressed={m.key === month}
                aria-label={`${monthName(m.key)}: entrou ${money(m.income)}, saiu ${money(m.spent)}`}
                title={`${monthName(m.key)}: entrou ${money(m.income)}, saiu ${money(m.spent)}`}
                onClick={() => setMonth(m.key)}
              >
                <span className="flex items-end justify-center gap-[2px] w-full flex-1" style={{ opacity: m.key === month ? 1 : 0.55 }}>
                  <Bar value={m.income} max={max} color="var(--fin-in)" />
                  <Bar value={m.spent} max={max} color="var(--fin-out)" />
                </span>
                <span className={`og-cap ${m.key === month ? "og-semibold" : "og-l2"}`}>{monthName(m.key, "short")}</span>
              </button>
            ))}
          </div>
          <p className="og-cap og-l3 mt-3">Toque em um mês para ver os detalhes.</p>
        </div>
      </div>

      <SectionHeader title={`${monthName(month)} por categoria`} />
      <div className="px-4">
        <div className="og-card mb-2 grid grid-cols-2 gap-3">
          <Stat value={money(shown.spent)} label="Total de saídas" />
          <Stat value={`${diff < 0 ? "− " : "+ "}${money(Math.abs(diff))}`} label="Entradas menos saídas" />
        </div>
        {shown.categories.length === 0 ? (
          <Empty title="Sem saídas neste mês" />
        ) : (
          <div className="og-card" style={{ paddingTop: 8, paddingBottom: 8 }}>
            {shown.categories.map(([cat, v]) => (
              <HBar
                key={cat}
                label={categoryLabel(cat)}
                value={v}
                max={catMax}
                right={
                  <span className="og-num">
                    {money(v)} · {Math.round((v / Math.max(0.01, shown.spent)) * 100)}%
                  </span>
                }
              />
            ))}
          </div>
        )}
        <p className="og-foot og-l2 mt-2 px-1">A fatura do cartão conta no mês do vencimento, como uma saída só.</p>
      </div>
    </div>
  );
};

const Bar: React.FC<{ value: number; max: number; color: string }> = ({ value, max, color }) => (
  <span
    style={{
      width: "38%",
      maxWidth: 22,
      height: `${value > 0 ? Math.max(2, (value / max) * 100) : 0}%`,
      background: color,
      borderRadius: "4px 4px 0 0",
      transition: "height 220ms",
    }}
  />
);

const Legend: React.FC<{ color: string; label: string }> = ({ color, label }) => (
  <span className="inline-flex items-center gap-1.5 og-num">
    <span aria-hidden style={{ width: 8, height: 8, borderRadius: 2, background: color }} /> {label}
  </span>
);
