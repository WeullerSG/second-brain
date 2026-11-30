import React, { useCallback, useState } from "react";
import { BarChart3, CalendarClock, CreditCard, FileText, Home, List, Plus, RefreshCw, Settings2, Upload, X } from "lucide-react";
import { api } from "../api";
import type { FinanceAccount, FinanceRecord, FinanceSummary, InstallmentContractItem, StatementHistoryResponse } from "../types";
import { FinanceDuplicatesPanel } from "./FinanceDuplicatesPanel";
import { PluggyConnectButton } from "./PluggyConnectButton";
import { StatementHistorySection } from "./StatementHistorySection";
import "./workouts/og.css";
import "./finances/finances.css";
import { AccountSheet, InstallmentEditSheet, InstallmentSheet, RecordSheet, SalarySheet } from "./finances/sheets";
import { money } from "./finances/shared";
import { AnalysisView, CardsView, FinanceHome, FutureView, StatementView } from "./finances/views";
import { SectionHeader, formatDay, localIso } from "./workouts/shared";

type Tab = "home" | "cards" | "statement" | "future" | "analysis" | "settings";

const TABS: Array<{ id: Tab; label: string; title: string; icon: React.ReactNode }> = [
  { id: "home", label: "Resumo", title: "Finanças", icon: <Home className="w-4 h-4" /> },
  { id: "cards", label: "Cartões", title: "Cartões", icon: <CreditCard className="w-4 h-4" /> },
  { id: "statement", label: "Extrato", title: "Extrato", icon: <List className="w-4 h-4" /> },
  { id: "future", label: "Futuro", title: "Próximos meses", icon: <CalendarClock className="w-4 h-4" /> },
  { id: "analysis", label: "Análise", title: "Análise", icon: <BarChart3 className="w-4 h-4" /> },
  { id: "settings", label: "Ajustes", title: "Ajustes", icon: <Settings2 className="w-4 h-4" /> },
];

interface Props {
  finance: FinanceSummary;
  statementHistory: StatementHistoryResponse | null;
  darkMode: boolean;
  onRefresh: () => Promise<void>;
}

/** Finanças no mesmo visual da área de Treinos: uma pergunta por aba. */
export const FinancesSection: React.FC<Props> = ({ finance, statementHistory, darkMode, onRefresh }) => {
  const [tab, setTab] = useState<Tab>("home");
  const [message, setMessage] = useState<string | null>(null);
  const [record, setRecord] = useState<FinanceRecord | "new" | null>(null);
  const [account, setAccount] = useState<FinanceAccount | "new" | null>(null);
  const [installment, setInstallment] = useState<InstallmentContractItem | "new" | null>(null);
  const [salaryOpen, setSalaryOpen] = useState(false);
  const closeRecord = useCallback(() => setRecord(null), []);
  const closeAccount = useCallback(() => setAccount(null), []);
  const closeInstallment = useCallback(() => setInstallment(null), []);
  const closeSalary = useCallback(() => setSalaryOpen(false), []);

  const go = (t: Tab) => {
    setTab(t);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="og fin w-full" data-theme={darkMode ? "dark" : "light"}>
      <div className="max-w-[760px] mx-auto">
        <header className="px-4 pt-5 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="og-foot og-l2 first-letter:uppercase">{formatDay(localIso(), { weekday: "long", day: "numeric", month: "long" })}</div>
            <h1 className="og-large">{current.title}</h1>
          </div>
          <button type="button" className="og-btn sm" onClick={() => setRecord("new")}>
            <Plus className="w-4 h-4" /> Lançar
          </button>
        </header>

        <nav className="og-tabs og-glass mt-2" aria-label="Seções de finanças">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={`og-tab ${tab === t.id ? "on" : ""}`} onClick={() => go(t.id)} aria-current={tab === t.id ? "page" : undefined}>
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>

        {message && (
          <div className="px-4 pt-3">
            <div className="og-card flex items-start justify-between gap-3" role="status" style={{ padding: 12 }}>
              <span className="og-foot min-w-0 break-words">{message}</span>
              <button type="button" className="og-icon-btn" aria-label="Fechar aviso" onClick={() => setMessage(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {tab === "home" && (
          <FinanceHome
            finance={finance}
            onOpenRecord={setRecord}
            onEditSalary={() => setSalaryOpen(true)}
            onGo={go}
            duplicates={<FinanceDuplicatesPanel finance={finance} compact onChanged={onRefresh} onMessage={setMessage} onReview={() => go("settings")} />}
          />
        )}
        {tab === "cards" && <CardsView finance={finance} onOpenRecord={setRecord} onEditAccount={(a) => setAccount(a ?? "new")} />}
        {tab === "statement" && <StatementView finance={finance} onOpenRecord={setRecord} />}
        {tab === "future" && (
          <FutureView finance={finance} onOpenRecord={setRecord} onNewInstallment={() => setInstallment("new")} onEditInstallment={setInstallment} />
        )}
        {tab === "analysis" && <AnalysisView finance={finance} />}
        {tab === "settings" && (
          <SettingsView
            finance={finance}
            statementHistory={statementHistory}
            darkMode={darkMode}
            onRefresh={onRefresh}
            onMessage={setMessage}
            onEditSalary={() => setSalaryOpen(true)}
          />
        )}
      </div>

      {record && (
        <RecordSheet record={record === "new" ? null : record} accounts={finance.accounts} onClose={closeRecord} onDone={onRefresh} />
      )}
      {account && (
        <AccountSheet account={account === "new" ? null : account} accounts={finance.accounts} onClose={closeAccount} onDone={onRefresh} />
      )}
      {installment === "new" && <InstallmentSheet accounts={finance.accounts} onClose={closeInstallment} onDone={onRefresh} />}
      {installment && installment !== "new" && (
        <InstallmentEditSheet item={installment} accounts={finance.accounts} onClose={closeInstallment} onDone={onRefresh} />
      )}
      {salaryOpen && (
        <SalarySheet salary={finance.salary_forecast?.monthly_salary ?? finance.monthly_salary ?? 0} onClose={closeSalary} onDone={onRefresh} />
      )}
    </div>
  );
};

const SettingsView: React.FC<Props & { onMessage: (m: string | null) => void; onEditSalary: () => void }> = ({
  finance,
  statementHistory,
  darkMode,
  onRefresh,
  onMessage,
  onEditSalary,
}) => {
  const [busy, setBusy] = useState<"upload" | "reprocess" | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setBusy("upload");
    onMessage(null);
    try {
      const res = await api.uploadDocument(file, "financas");
      await onRefresh();
      const s = res?.finance_sync ?? {};
      const parts = [
        `${s.created_records ?? 0} lançamento(s) novo(s)`,
        s.linked_records ? `${s.linked_records} ligado(s) ao que você já tinha` : "",
        s.skipped_records ? `${s.skipped_records} ignorado(s) por já existirem` : "",
      ].filter(Boolean);
      onMessage(`✅ "${file.name}": ${parts.join(", ")}.`);
    } catch (err: any) {
      onMessage(`❌ Não consegui ler o arquivo: ${err.message || err}`);
    } finally {
      setBusy(null);
      input.value = "";
    }
  };

  const reprocess = async () => {
    setBusy("reprocess");
    onMessage(null);
    try {
      const res = await api.syncStatements();
      await onRefresh();
      onMessage(`✅ PDFs relidos: ${res.sync_result.created_records ?? 0} lançamento(s) novo(s).`);
    } catch (err: any) {
      onMessage(`❌ Erro ao reler os PDFs: ${err.message || err}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="pb-10">
      <SectionHeader title="Bancos conectados" />
      <div className="px-4">
        <div className="og-card">
          <p className="og-foot og-l2 mb-3">Contas, cartões e faturas vêm da Pluggy. Sincronize para trazer as novidades.</p>
          <PluggyConnectButton darkMode={darkMode} onSynced={onRefresh} onMessage={onMessage} />
        </div>
      </div>

      <FinanceDuplicatesPanel finance={finance} onChanged={onRefresh} onMessage={onMessage} />

      <SectionHeader title="Salário" />
      <div className="px-4">
        <div className="og-list">
          <button type="button" className="og-row" onClick={onEditSalary}>
            <span className="og-subhead flex-1">Salário mensal</span>
            <span className="og-subhead og-semibold og-num">{money(finance.salary_forecast?.monthly_salary ?? finance.monthly_salary)}</span>
          </button>
        </div>
      </div>

      <SectionHeader title="Importar PDF" />
      <div className="px-4">
        <div className="og-card">
          <p className="og-foot og-l2 mb-3">Para bancos não conectados. Contas conectadas não são importadas de novo.</p>
          <div className="flex flex-wrap gap-2">
            <label className="og-btn sm tint cursor-pointer">
              <Upload className="w-4 h-4" /> {busy === "upload" ? "Lendo..." : "Enviar fatura ou extrato"}
              <input type="file" accept=".pdf,.txt,.csv,.md" className="sr-only" onChange={upload} disabled={busy !== null} />
            </label>
            <button type="button" className="og-btn sm gray" onClick={reprocess} disabled={busy !== null}>
              <RefreshCw className={`w-4 h-4 ${busy === "reprocess" ? "animate-spin" : ""}`} /> Reler PDFs
            </button>
            <button type="button" className="og-btn sm gray" onClick={() => setShowHistory(!showHistory)} aria-expanded={showHistory}>
              <FileText className="w-4 h-4" /> {showHistory ? "Ocultar PDFs" : "Ver PDFs lidos"}
            </button>
          </div>
        </div>
        {showHistory && (
          <div className="mt-3">
            <StatementHistorySection statementHistory={statementHistory} darkMode={darkMode} onRefresh={onRefresh} />
          </div>
        )}
      </div>
    </div>
  );
};
