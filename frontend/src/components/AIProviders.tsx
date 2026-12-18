import React, { useEffect, useState } from "react";
import { Check, ExternalLink, KeyRound, Trash2 } from "lucide-react";
import { api } from "../api";
import type { AIProviderInfo, AIStatus } from "../types";

const ghost = "px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5";
const solid = "px-3 py-2 rounded-lg bg-acc text-on-acc text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5";

/**
 * IAs do agente: guarda a chave de cada provedor e escolhe qual está em uso.
 * As chaves salvas nunca voltam para a tela.
 */
export const AIProviders: React.FC<{ inputSurface: string; onChanged: () => void }> = ({ inputSurface, onChanged }) => {
  const [data, setData] = useState<AIStatus | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api.getAIStatus().then(setData).catch(() => {});
  }, []);

  if (!data) return null;

  const open = (p: AIProviderInfo | null) => {
    setOpenId(p ? p.id : null);
    setKey("");
    setBaseUrl(p?.base_url || "");
    setModel(p?.model || "");
    setMessage(null);
  };

  const run = async (fn: () => Promise<AIStatus>, ok: string, after?: (s: AIStatus) => void) => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await fn();
      setData(next);
      setMessage(`✅ ${ok}`);
      after?.(next);
      onChanged();
      return next;
    } catch (err: any) {
      setMessage(`❌ ${err.message || err}`);
      return null;
    } finally {
      setBusy(false);
    }
  };

  /** Testa e guarda a chave; com `use`, já deixa essa IA em uso. */
  const save = async (p: AIProviderInfo, use: boolean) => {
    const saved = await run(
      () => api.saveAIProvider(p.id, { api_key: key.trim() || undefined, base_url: p.id === "custom" ? baseUrl.trim() : undefined, model: model.trim() || undefined }),
      "Chave testada e salva.",
      (s) => {
        setKey("");
        const now = s.providers.find((x) => x.id === p.id);
        if (now && !model.trim()) setModel(now.model);
      }
    );
    if (!saved) return;
    const now = saved.providers.find((x) => x.id === p.id);
    const chosen = model.trim() || now?.model || "";
    if (!chosen) {
      setMessage("✅ Chave salva. Agora escolha o modelo para poder usar.");
      return;
    }
    if (use) await run(() => api.setActiveAI(p.id, chosen), `${p.label} agora é a IA em uso.`, () => setOpenId(null));
    else setOpenId(null);
  };

  const shown = data.providers.filter((p) => p.has_key || p.needs_retype || p.id === "gemini" || p.id === openId);
  const others = data.providers.filter((p) => !shown.includes(p));

  return (
    <div className="space-y-2">
      <div className="text-xs font-bold">IA do agente</div>
      <p className="text-[11px] text-slate-400">
        Guarde a chave de quantas IAs quiser e troque a que está em uso quando quiser. A busca nos seus arquivos continua usando o Gemini.
      </p>

      {shown.map((p) => {
        const isOpen = openId === p.id;
        return (
          <div key={p.id} className={`rounded-lg border p-2.5 space-y-2 ${p.active ? "border-acc bg-acc/10" : "border-slate-200 dark:border-slate-700"}`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <div className="text-xs font-bold flex items-center gap-1.5">
                  {p.label}
                  {p.active && <span className="text-[10px] px-1.5 py-0.5 rounded bg-acc text-on-acc">Em uso</span>}
                </div>
                <div className={`text-[11px] truncate ${p.has_key ? "text-ok-ink" : "text-slate-400"}`}>
                  {p.needs_retype
                    ? "Chave salva, mas precisa ser digitada de novo"
                    : p.has_key
                    ? `${p.source === "server" ? "Chave do servidor" : "Chave salva"}${p.model ? ` · ${p.model}` : " · escolha um modelo"}`
                    : "Sem chave"}
                </div>
              </div>
              <div className="flex gap-2">
                {p.has_key && !p.active && !isOpen && (
                  <button
                    type="button"
                    className={solid}
                    disabled={busy}
                    onClick={() => (p.model ? run(() => api.setActiveAI(p.id), `${p.label} agora é a IA em uso.`) : open(p))}
                  >
                    Usar
                  </button>
                )}
                {(p.source === "own" || p.needs_retype) && !isOpen && (
                  <button
                    type="button"
                    className={ghost}
                    disabled={busy}
                    aria-label={`Apagar a chave: ${p.label}`}
                    onClick={() => window.confirm(`Apagar a chave de ${p.label} desta conta?`) && run(() => api.deleteAIProvider(p.id), "Chave apagada.")}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button type="button" className={ghost} disabled={busy || (!data.can_store && !p.has_key)} aria-expanded={isOpen} onClick={() => open(isOpen ? null : p)}>
                  <KeyRound className="w-3.5 h-3.5" /> {isOpen ? "Fechar" : p.has_key ? "Ajustar" : "Colocar chave"}
                </button>
              </div>
            </div>

            {isOpen && (
              <div className="space-y-2">
                {p.key_url && (
                  <a href={p.key_url} target="_blank" rel="noopener noreferrer" className="text-[11px] font-bold text-acc-ink inline-flex items-center gap-1">
                    Onde pegar a chave <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {p.id === "custom" && (
                  <input
                    className={`w-full rounded-lg px-3 py-2 text-xs border font-mono ${inputSurface}`}
                    placeholder="Endereço da API (ex: https://api.exemplo.com/v1)"
                    aria-label="Endereço da API"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                  />
                )}
                <input
                  className={`w-full rounded-lg px-3 py-2 text-xs border font-mono ${inputSurface}`}
                  type="password"
                  placeholder={p.has_key ? "Nova chave (em branco mantém a atual)" : "Chave da API"}
                  aria-label={`Chave da API: ${p.label}`}
                  autoComplete="new-password"
                  disabled={!data.can_store}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
                <input
                  className={`w-full rounded-lg px-3 py-2 text-xs border font-mono ${inputSurface}`}
                  placeholder={p.models.length ? "Modelo (escolha na lista ou digite)" : "Modelo (a lista aparece depois de testar a chave)"}
                  aria-label={`Modelo: ${p.label}`}
                  list={`ai-models-${p.id}`}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
                <datalist id={`ai-models-${p.id}`}>
                  {p.models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                {p.models.length > 0 && p.models.length <= 8 && (
                  <div className="flex flex-wrap gap-1.5">
                    {p.models.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setModel(m)}
                        className={`text-[11px] font-mono px-2 py-1 rounded border ${model === m ? "border-acc bg-acc/10" : "border-slate-200 dark:border-slate-700"}`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
                <div className="flex gap-2 flex-wrap">
                  <button type="button" className={ghost} disabled={busy || (!p.has_key && key.trim().length < 10)} onClick={() => save(p, false)}>
                    <Check className="w-3.5 h-3.5" /> {busy ? "Testando..." : "Testar e salvar"}
                  </button>
                  {!p.active && (
                    <button type="button" className={solid} disabled={busy || (!p.has_key && key.trim().length < 10) || !model.trim()} onClick={() => save(p, true)}>
                      Salvar e usar
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      {others.length > 0 && (
        <select
          className={`w-full rounded-lg px-3 py-2 text-xs border ${inputSurface}`}
          aria-label="Adicionar outra IA"
          value=""
          disabled={!data.can_store}
          onChange={(e) => open(data.providers.find((p) => p.id === e.target.value) || null)}
        >
          <option value="">+ Adicionar outra IA...</option>
          {others.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      )}
      {message && (
        <p className="text-[11px] text-slate-400" role="status">
          {message}
        </p>
      )}
    </div>
  );
};
