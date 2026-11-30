import React, { useState } from "react";
import { Trash2 } from "lucide-react";
import { api } from "../../api";
import type { FinanceAccount, FinanceRecord, InstallmentContractItem } from "../../types";
import { Sheet, localIso } from "../workouts/shared";
import { RECORD_CATEGORIES, RECORD_TYPES, parseMoney } from "./shared";

const Field: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
  <label className={`block ${className ?? ""}`}>
    <span className="og-label">{label}</span>
    {children}
  </label>
);

/** Salva, atualiza a tela e fecha; mostra o erro dentro da folha se falhar. */
function useSave(onDone: () => Promise<void> | void, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onDone();
      onClose();
    } catch (err: any) {
      setError(err.message || String(err));
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

interface BaseProps {
  accounts: FinanceAccount[];
  onClose: () => void;
  onDone: () => Promise<void> | void;
}

const AccountInput: React.FC<{ value: string; onChange: (v: string) => void; accounts: FinanceAccount[] }> = ({
  value,
  onChange,
  accounts,
}) => {
  const known = accounts.some((a) => a.name === value);
  return (
    <select className="og-select" value={value} onChange={(e) => onChange(e.target.value)}>
      {!known && <option value={value}>{value || "Escolha"}</option>}
      {accounts.map((a) => (
        <option key={a.id} value={a.name}>
          {a.name}
        </option>
      ))}
    </select>
  );
};

/** Novo lançamento ou edição de um existente. */
export const RecordSheet: React.FC<BaseProps & { record?: FinanceRecord | null }> = ({ record, accounts, onClose, onDone }) => {
  const [title, setTitle] = useState(record?.title ?? "");
  const [amount, setAmount] = useState(record ? String(record.amount).replace(".", ",") : "");
  const [type, setType] = useState(record?.record_type ?? "expense");
  const [category, setCategory] = useState(record?.category ?? "alimentacao");
  const [account, setAccount] = useState(
    record?.account_name ?? accounts.find((a) => a.account_type !== "credit_card")?.name ?? accounts[0]?.name ?? "Principal"
  );
  const [date, setDate] = useState((record?.due_date ?? localIso()).slice(0, 10));
  const [status, setStatus] = useState(record?.status ?? "paid");
  const { busy, error, setError, run } = useSave(onDone, onClose);
  const categories = RECORD_CATEGORIES.some(([v]) => v === category)
    ? RECORD_CATEGORIES
    : [[category, category] as [string, string], ...RECORD_CATEGORIES];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseMoney(amount);
    if (!title.trim() || !value || value <= 0) return setError("Preencha a descrição e um valor maior que zero.");
    const data = {
      title: title.trim(),
      amount: value,
      record_type: type,
      category: type === "income" && category !== "salario" && !record ? "outros" : category,
      account_name: account,
      due_date: date,
      status,
    };
    run(() => (record ? api.updateFinanceRecord(record.id, data) : api.createFinanceRecord(data)));
  };

  return (
    <Sheet title={record ? "Editar lançamento" : "Novo lançamento"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="og-seg">
          {RECORD_TYPES.map(([v, l]) => (
            <button key={v} type="button" className={type === v ? "on" : ""} onClick={() => setType(v)}>
              {l}
            </button>
          ))}
        </div>
        <Field label="Descrição">
          <input className="og-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex: Mercado" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor (R$)">
            <input className="og-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
          </Field>
          <Field label={status === "pending" ? "Vencimento" : "Data"}>
            <input className="og-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="Categoria">
            <select className="og-select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Conta ou cartão">
            <AccountInput value={account} onChange={setAccount} accounts={accounts} />
          </Field>
        </div>
        <div className="og-seg">
          <button type="button" className={status === "paid" ? "on" : ""} onClick={() => setStatus("paid")}>
            {type === "income" ? "Recebido" : "Pago"}
          </button>
          <button type="button" className={status === "pending" ? "on" : ""} onClick={() => setStatus("pending")}>
            Pendente
          </button>
        </div>
        {record?.notes && !record.notes.startsWith("Fatura aberta") && <p className="og-foot og-l2 break-words">{record.notes}</p>}
        {error && <p className="og-foot og-red">{error}</p>}
        <div className="flex gap-2">
          {record && (
            <button
              type="button"
              className="og-btn danger"
              disabled={busy}
              aria-label="Excluir lançamento"
              onClick={() => window.confirm(`Excluir "${record.title}"?`) && run(() => api.deleteFinanceRecord(record.id))}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button className="og-btn full" disabled={busy}>
            {busy ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </form>
    </Sheet>
  );
};

/** Compra parcelada ou financiamento: registra as próximas parcelas. */
export const InstallmentSheet: React.FC<BaseProps> = ({ accounts, onClose, onDone }) => {
  const [kind, setKind] = useState<"parcelado" | "financiamento">("parcelado");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [current, setCurrent] = useState("1");
  const [total, setTotal] = useState("2");
  const [account, setAccount] = useState(accounts.find((a) => a.account_type === "credit_card")?.name ?? accounts[0]?.name ?? "");
  const [date, setDate] = useState(localIso());
  const [paid, setPaid] = useState(false);
  const { busy, error, setError, run } = useSave(onDone, onClose);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = parseMoney(amount);
    const c = parseInt(current, 10);
    const t = parseInt(total, 10);
    if (!title.trim() || !value || value <= 0) return setError("Preencha o nome e o valor da parcela.");
    if (!(c >= 1 && t >= c)) return setError("Confira o número da parcela atual e o total.");
    run(() =>
      api.createInstallmentPurchase({
        title: title.trim(),
        installment_amount: value,
        current_installment: c,
        total_installments: t,
        account_name: account,
        category: kind,
        first_due_date: date || undefined,
        current_month_paid: paid,
      })
    );
  };

  return (
    <Sheet title="Nova compra parcelada" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="og-seg">
          <button type="button" className={kind === "parcelado" ? "on" : ""} onClick={() => setKind("parcelado")}>
            Cartão
          </button>
          <button type="button" className={kind === "financiamento" ? "on" : ""} onClick={() => setKind("financiamento")}>
            Financiamento
          </button>
        </div>
        <Field label="O que você comprou">
          <input className="og-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex: Notebook" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor da parcela (R$)">
            <input className="og-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" />
          </Field>
          <Field label="Conta ou cartão">
            <AccountInput value={account} onChange={setAccount} accounts={accounts} />
          </Field>
          <Field label="Parcela atual">
            <input className="og-input" type="number" min={1} value={current} onChange={(e) => setCurrent(e.target.value)} />
          </Field>
          <Field label="Total de parcelas">
            <input className="og-input" type="number" min={1} value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
        </div>
        <Field label="Vencimento da parcela atual">
          <input className="og-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 og-subhead">
          <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> A parcela atual já foi paga
        </label>
        {error && <p className="og-foot og-red">{error}</p>}
        <button className="og-btn full" disabled={busy}>
          {busy ? "Salvando..." : "Registrar parcelas"}
        </button>
      </form>
    </Sheet>
  );
};

/** Edita todas as parcelas de uma compra de uma vez. */
export const InstallmentEditSheet: React.FC<BaseProps & { item: InstallmentContractItem }> = ({ item, accounts, onClose, onDone }) => {
  const [title, setTitle] = useState(item.title);
  const [amount, setAmount] = useState(String(item.installment_amount).replace(".", ","));
  const [account, setAccount] = useState(item.account_name);
  const { busy, error, setError, run } = useSave(onDone, onClose);
  const ids = item.schedule.map((s) => s.record_id);

  return (
    <Sheet title="Editar parcelamento" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const value = parseMoney(amount);
          if (!title.trim() || !value || value <= 0) return setError("Preencha o nome e o valor da parcela.");
          run(() => api.updateInstallmentGroup({ record_ids: ids, title: title.trim(), installment_amount: value, account_name: account }));
        }}
      >
        <Field label="Nome">
          <input className="og-input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor da parcela (R$)">
            <input className="og-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Conta ou cartão">
            <AccountInput value={account} onChange={setAccount} accounts={accounts} />
          </Field>
        </div>
        <p className="og-foot og-l2">A mudança vale para as {ids.length} parcelas registradas.</p>
        {error && <p className="og-foot og-red">{error}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            className="og-btn danger"
            disabled={busy}
            aria-label="Excluir todas as parcelas"
            onClick={() =>
              window.confirm(`Excluir "${item.title}" e as ${ids.length} parcelas registradas?`) && run(() => api.deleteInstallmentGroup(ids))
            }
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <button className="og-btn full" disabled={busy}>
            {busy ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </form>
    </Sheet>
  );
};

/** Conta ou cartão. */
export const AccountSheet: React.FC<BaseProps & { account?: FinanceAccount | null }> = ({ account, onClose, onDone }) => {
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState(account?.account_type ?? "checking");
  const [balance, setBalance] = useState(account ? String(account.balance).replace(".", ",") : "");
  const [limit, setLimit] = useState(account?.credit_limit ? String(account.credit_limit).replace(".", ",") : "");
  const [closing, setClosing] = useState(account?.closing_day ? String(account.closing_day) : "");
  const [due, setDue] = useState(account?.due_day ? String(account.due_day) : "");
  const { busy, error, setError, run } = useSave(onDone, onClose);
  const isCard = type === "credit_card";

  return (
    <Sheet title={account ? "Editar conta" : "Nova conta ou cartão"} onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError("Dê um nome para a conta.");
          const data = {
            name: name.trim(),
            account_type: type,
            balance: parseMoney(balance) ?? 0,
            credit_limit: isCard ? parseMoney(limit) ?? 0 : 0,
            closing_day: isCard && closing ? parseInt(closing, 10) : null,
            due_day: isCard && due ? parseInt(due, 10) : null,
          };
          run(() => (account ? api.updateAccount(account.id, data) : api.upsertAccount(data)));
        }}
      >
        <div className="og-seg">
          {[
            ["checking", "Conta"],
            ["credit_card", "Cartão"],
            ["investment", "Investimento"],
          ].map(([v, l]) => (
            <button key={v} type="button" className={type === v ? "on" : ""} onClick={() => setType(v)}>
              {l}
            </button>
          ))}
        </div>
        <Field label="Nome">
          <input className="og-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex: Conta Nubank" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={isCard ? "Limite usado (R$)" : "Saldo (R$)"}>
            <input className="og-input" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="0,00" />
          </Field>
          {isCard && (
            <>
              <Field label="Limite total (R$)">
                <input className="og-input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="0,00" />
              </Field>
              <Field label="Dia do fechamento">
                <input className="og-input" type="number" min={1} max={31} value={closing} onChange={(e) => setClosing(e.target.value)} />
              </Field>
              <Field label="Dia do vencimento">
                <input className="og-input" type="number" min={1} max={31} value={due} onChange={(e) => setDue(e.target.value)} />
              </Field>
            </>
          )}
        </div>
        <p className="og-foot og-l2">Em contas conectadas à Pluggy, a próxima sincronização atualiza esses valores.</p>
        {error && <p className="og-foot og-red">{error}</p>}
        <div className="flex gap-2">
          {account && (
            <button
              type="button"
              className="og-btn danger"
              disabled={busy}
              aria-label="Excluir conta"
              onClick={() => window.confirm(`Excluir a conta "${account.name}"?`) && run(() => api.deleteAccount(account.id))}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button className="og-btn full" disabled={busy}>
            {busy ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </form>
    </Sheet>
  );
};

export const SalarySheet: React.FC<{ salary: number; onClose: () => void; onDone: () => Promise<void> | void }> = ({
  salary,
  onClose,
  onDone,
}) => {
  const [value, setValue] = useState(salary ? String(salary).replace(".", ",") : "");
  const { busy, error, setError, run } = useSave(onDone, onClose);
  return (
    <Sheet title="Salário mensal" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const v = parseMoney(value);
          if (!v || v <= 0) return setError("Informe um valor maior que zero.");
          run(() => api.updateSalary({ monthly_salary: v }));
        }}
      >
        <Field label="Valor líquido por mês (R$)">
          <input className="og-input" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
        </Field>
        {error && <p className="og-foot og-red">{error}</p>}
        <button className="og-btn full" disabled={busy}>
          {busy ? "Salvando..." : "Salvar"}
        </button>
      </form>
    </Sheet>
  );
};
