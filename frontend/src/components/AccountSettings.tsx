import React, { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, LogIn, Trash2, UserPlus } from "lucide-react";
import { api, setViewAccount, type AccessLogItem, type AccountsList, type ConnectionsStatus } from "../api";

interface Props {
  isOwner: boolean;
  viewing: boolean;
  inputSurface: string;
  /** Recarrega os dados da tela depois de mudar uma chave. */
  onChanged: () => void;
}

const heading = "block text-[11px] font-bold uppercase tracking-wider text-slate-400";
const ghost = "px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold disabled:opacity-40 inline-flex items-center gap-1.5";
const when = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Chaves da conta, convites (administrador) e registro de acessos. */
export const AccountSettings: React.FC<Props> = ({ isOwner, viewing, inputSurface, onChanged }) => {
  const [status, setStatus] = useState<ConnectionsStatus | null>(null);
  const [log, setLog] = useState<AccessLogItem[]>([]);

  useEffect(() => {
    api.getConnections().then(setStatus).catch(() => {});
    if (!isOwner) api.getAccessLog().then(setLog).catch(() => {});
  }, [isOwner]);

  const changed = (s: ConnectionsStatus) => {
    setStatus(s);
    onChanged();
  };

  return (
    <>
      {status && (
        <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
          <span className={heading}>Chaves {viewing ? "desta conta" : "da minha conta"}</span>
          {!status.can_store && (
            <p className="text-[11px] text-warn-ink">
              {isOwner
                ? "Para guardar chaves com segurança, defina APP_SECRET_KEY no .env do servidor."
                : "O administrador ainda precisa preparar o servidor para guardar chaves."}
            </p>
          )}
          <PluggyForm status={status} inputSurface={inputSurface} onChanged={changed} />
          <GeminiForm status={status} inputSurface={inputSurface} onChanged={changed} />
        </div>
      )}

      {isOwner && !viewing && <AccountsManager inputSurface={inputSurface} />}

      {!isOwner && log.length > 0 && (
        <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800">
          <span className={heading}>Acessos do administrador</span>
          <ul className="text-[11px] text-slate-400 space-y-0.5">
            {log.slice(0, 5).map((l, i) => (
              <li key={i}>
                {l.by} entrou em {when(l.entered_at)}
                {l.left_at ? ` e saiu em ${when(l.left_at)}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
};

interface FormProps {
  status: ConnectionsStatus;
  inputSurface: string;
  onChanged: (s: ConnectionsStatus) => void;
}

const SOURCE = { own: "chaves desta conta", server: "chaves do servidor" };

/** Botões e mensagens iguais para as duas chaves. Os valores salvos nunca voltam para a tela. */
function useKeyForm(onChanged: (s: ConnectionsStatus) => void) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const run = async (fn: () => Promise<ConnectionsStatus>, ok: string) => {
    setBusy(true);
    setMessage(null);
    try {
      onChanged(await fn());
      setMessage(`✅ ${ok}`);
      setOpen(false);
      return true;
    } catch (err: any) {
      setMessage(`❌ ${err.message || err}`);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { open, setOpen, busy, message, run };
}

const KeyHeader: React.FC<{
  title: string;
  source: "own" | "server" | null;
  retype: boolean;
  canStore: boolean;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
}> = ({ title, source, retype, canStore, open, busy, onToggle, onRemove }) => (
  <div className="flex items-center justify-between gap-2 flex-wrap">
    <div className="min-w-0">
      <div className="text-xs font-bold">{title}</div>
      <div className={`text-[11px] ${source ? "text-ok-ink" : "text-slate-400"}`}>
        {retype ? "Salva, mas precisa ser digitada de novo" : source ? `Configurado (${SOURCE[source]})` : "Não configurado"}
      </div>
    </div>
    <div className="flex gap-2">
      {(source === "own" || retype) && !open && (
        <button type="button" className={ghost} disabled={busy} onClick={onRemove} aria-label={`Apagar chaves: ${title}`}>
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
      <button type="button" className={ghost} disabled={busy || !canStore} onClick={onToggle} aria-expanded={open}>
        <KeyRound className="w-3.5 h-3.5" /> {open ? "Cancelar" : source === "own" ? "Trocar" : "Colocar"}
      </button>
    </div>
  </div>
);

const PluggyForm: React.FC<FormProps> = ({ status, inputSurface, onChanged }) => {
  const f = useKeyForm(onChanged);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [items, setItems] = useState("");
  const field = `w-full rounded-lg px-3 py-2 text-xs border font-mono ${inputSurface}`;

  const save = async () => {
    const ok = await f.run(
      () =>
        api.savePluggyKeys({
          client_id: id.trim(),
          client_secret: secret.trim(),
          item_ids: items.split(/[\s,;]+/).filter(Boolean),
        }),
      "Chaves da Pluggy testadas e salvas."
    );
    if (ok) {
      setId("");
      setSecret("");
      setItems("");
    }
  };

  return (
    <div className="space-y-2">
      <KeyHeader
        title="Pluggy (bancos)"
        source={status.pluggy.source}
        retype={status.pluggy.needs_retype}
        canStore={status.can_store}
        open={f.open}
        busy={f.busy}
        onToggle={() => f.setOpen(!f.open)}
        onRemove={() => window.confirm("Apagar as chaves da Pluggy desta conta?") && f.run(api.deletePluggyKeys, "Chaves da Pluggy apagadas.")}
      />
      {f.open && (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-400">
            Em dashboard.pluggy.ai, abra seu aplicativo e copie as duas chaves. Elas são testadas, guardadas criptografadas e não aparecem de novo.
          </p>
          <input className={field} placeholder="Client ID" aria-label="Client ID da Pluggy" autoComplete="off" spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
          <input className={field} type="password" placeholder="Client Secret" aria-label="Client Secret da Pluggy" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <input className={field} placeholder="IDs de conexão (opcional)" aria-label="IDs de conexão" autoComplete="off" spellCheck={false} value={items} onChange={(e) => setItems(e.target.value)} />
          <button type="button" className={ghost} disabled={f.busy || id.trim().length < 10 || secret.trim().length < 10} onClick={save}>
            <Check className="w-3.5 h-3.5" /> {f.busy ? "Testando..." : "Testar e salvar"}
          </button>
        </div>
      )}
      {f.message && <p className="text-[11px] text-slate-400" role="status">{f.message}</p>}
    </div>
  );
};

const GeminiForm: React.FC<FormProps> = ({ status, inputSurface, onChanged }) => {
  const f = useKeyForm(onChanged);
  const [key, setKey] = useState("");
  return (
    <div className="space-y-2">
      <KeyHeader
        title="Gemini (agente)"
        source={status.gemini.source}
        retype={status.gemini.needs_retype}
        canStore={status.can_store}
        open={f.open}
        busy={f.busy}
        onToggle={() => f.setOpen(!f.open)}
        onRemove={() => window.confirm("Apagar a chave do Gemini desta conta?") && f.run(api.deleteGeminiKey, "Chave do Gemini apagada.")}
      />
      {f.open && (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-400">Opcional. Sem uma chave própria, a conta usa a do servidor e divide a cota.</p>
          <input
            className={`w-full rounded-lg px-3 py-2 text-xs border font-mono ${inputSurface}`}
            type="password"
            placeholder="Chave da API do Gemini"
            aria-label="Chave da API do Gemini"
            autoComplete="new-password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <button
            type="button"
            className={ghost}
            disabled={f.busy || key.trim().length < 10}
            onClick={async () => {
              if (await f.run(() => api.saveGeminiKey(key.trim()), "Chave do Gemini testada e salva.")) setKey("");
            }}
          >
            <Check className="w-3.5 h-3.5" /> {f.busy ? "Testando..." : "Testar e salvar"}
          </button>
        </div>
      )}
      {f.message && <p className="text-[11px] text-slate-400" role="status">{f.message}</p>}
    </div>
  );
};

/** Administrador: convidar, ver contas e entrar para configurar. */
const AccountsManager: React.FC<{ inputSurface: string }> = ({ inputSurface }) => {
  const [data, setData] = useState<AccountsList | null>(null);
  const [name, setName] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.getAccounts().then(setData).catch((err) => setError(err.message || String(err)));
  }, []);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
      <span className={heading}>Contas</span>
      {data?.members.map((m) => (
        <div key={m.id} className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">{m.name}</div>
            <div className="text-[11px] text-slate-400 truncate">{m.username}</div>
          </div>
          <button
            type="button"
            className={ghost}
            disabled={busy}
            onClick={() =>
              window.confirm(`Entrar na conta de ${m.name} para configurar? Fica registrado e ${m.name} pode ver.`) &&
              act(async () => {
                const target = await api.enterAccount(m.id);
                setViewAccount({ id: target.id, name: target.name });
                window.location.reload();
              })
            }
          >
            <LogIn className="w-3.5 h-3.5" /> Entrar
          </button>
        </div>
      ))}
      {data?.invites.map((i) => (
        <div key={i.id} className="flex items-center justify-between gap-2">
          <div className="text-[11px] text-slate-400 min-w-0 truncate">
            Convite para {i.name}, vale até {when(i.expires_at)}
          </div>
          <button type="button" className={ghost} disabled={busy} aria-label={`Cancelar convite de ${i.name}`} onClick={() => act(async () => { await api.cancelInvite(i.id); setLink(null); load(); })}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      {data && data.members.length + data.invites.length === 0 && (
        <p className="text-[11px] text-slate-400">Só existe a sua conta. Cada pessoa convidada tem os próprios dados, separados dos seus.</p>
      )}
      <div className="flex gap-2">
        <input
          className={`flex-1 min-w-0 rounded-lg px-3 py-2 text-xs border ${inputSurface}`}
          placeholder="Nome de quem vai usar"
          aria-label="Nome de quem vai usar"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          className={ghost}
          disabled={busy || !name.trim()}
          onClick={() =>
            act(async () => {
              const inv = await api.createInvite(name.trim());
              // Depois do "#": o código não vai para o servidor nem para os registros de acesso
              const origin = window.location.protocol === "https:" && window.location.hostname !== "localhost" ? window.location.origin : (import.meta.env.VITE_API_URL || window.location.origin).replace(/\/api\/?$/, "");
              setLink(`${origin}/#convite=${inv.token}`);
              setCopied(false);
              setName("");
              load();
            })
          }
        >
          <UserPlus className="w-3.5 h-3.5" /> Convidar
        </button>
      </div>
      {link && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-warn-ink">Copie agora: o link aparece só uma vez, vale 7 dias e cria uma única conta.</p>
          <div className="flex gap-2">
            <input readOnly className={`flex-1 min-w-0 rounded-lg px-3 py-2 text-[11px] border font-mono ${inputSurface}`} value={link} aria-label="Link do convite" onFocus={(e) => e.target.select()} />
            <button
              type="button"
              className={ghost}
              onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => setError("Não consegui copiar. Selecione o texto e copie."))}
            >
              <Copy className="w-3.5 h-3.5" /> {copied ? "Copiado" : "Copiar"}
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-[11px] text-danger-ink">{error}</p>}
    </div>
  );
};
