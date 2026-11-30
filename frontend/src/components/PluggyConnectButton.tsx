import React, { useEffect, useState } from "react";
import { Link2, RefreshCw } from "lucide-react";
import { PluggyConnect } from "react-pluggy-connect";
import { api, type PluggySyncResult } from "../api";

type Props = {
  darkMode: boolean;
  onSynced: () => Promise<void> | void;
  onMessage: (msg: string) => void;
};

function describe(r: PluggySyncResult | undefined): string {
  if (!r?.synced) return r?.reason === "no_items" ? "nenhuma conexão salva" : "nada sincronizado";
  const parts = [
    `${r.accounts ?? 0} conta(s)`,
    `${r.bills ?? 0} fatura(s)`,
    `${r.created ?? 0} novo(s) lançamento(s)`,
    r.removed ? `${r.removed} corrigido(s) ou retirado(s) da conta` : "",
    r.possible_duplicates ? `${r.possible_duplicates} possível(is) duplicidade(s) para revisar` : "",
    r.linked ? `${r.linked} ligado(s) a lançamentos seus` : "",
    r.bills_marked_paid ? `${r.bills_marked_paid} fatura(s) marcada(s) como paga` : "",
  ].filter(Boolean);
  const pending = (r.items || []).filter((i) => i.error || (i.status && i.status !== "UPDATED"));
  const warn = pending.length
    ? ` ⚠️ ${pending.map((i) => i.error || `${i.connector ?? i.item_id}: ${i.status}`).join("; ")}`
    : "";
  return parts.join(", ") + warn;
}

/** Botões "Conectar banco (Pluggy)" e "Sincronizar Pluggy". */
export function PluggyConnectButton({ darkMode, onSynced, onMessage }: Props) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [includeSandbox, setIncludeSandbox] = useState(false);
  const [itemCount, setItemCount] = useState(0);
  const [connectToken, setConnectToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadStatus = async () => {
    try {
      const s = await api.getPluggyStatus();
      setConfigured(s.configured);
      setIncludeSandbox(s.include_sandbox);
      setItemCount(s.item_ids.length);
    } catch {
      setConfigured(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const openConnect = async () => {
    setBusy(true);
    try {
      const { accessToken } = await api.createPluggyConnectToken();
      setConnectToken(accessToken); // o token vale 30 min; pedimos um novo a cada abertura
    } catch (err: any) {
      onMessage(`❌ Não foi possível abrir a Pluggy: ${err.message || err}`);
      setBusy(false);
    }
  };

  const registeredRef = React.useRef<Set<string>>(new Set());
  const lastItemRef = React.useRef<string | null>(null);

  const registerItem = async (itemId: string, pending = false) => {
    if (registeredRef.current.has(itemId)) return;
    registeredRef.current.add(itemId);
    console.info("[Pluggy] item recebido do widget:", itemId);
    setBusy(true);
    try {
      const res = await api.registerPluggyItem(itemId);
      await onSynced();
      await loadStatus();
      if (res.sync_error) {
        onMessage(`✅ Conexão salva. A sincronização falhou por enquanto (${res.sync_error}); tente "Sincronizar Pluggy" em alguns minutos.`);
      } else if (pending) {
        onMessage(`✅ Conexão salva (a Pluggy ainda está autorizando/atualizando). Já importado: ${describe(res.sync_result)}. Clique em "Sincronizar Pluggy" daqui a pouco para trazer o resto.`);
      } else {
        onMessage(`✅ Banco conectado pela Pluggy: ${describe(res.sync_result)}.`);
      }
    } catch (err: any) {
      registeredRef.current.delete(itemId);
      onMessage(`❌ Conectado na Pluggy, mas não consegui salvar a conexão (item ${itemId}): ${err.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSuccess = async ({ item }: { item: { id: string } }) => {
    setConnectToken(null);
    await registerItem(item.id);
  };

  const handleError = async (error: { message: string; code?: string; data?: { item?: { id: string } } }) => {
    console.warn("[Pluggy] onError:", error);
    const item = error.data?.item;
    if (item?.id) {
      // Ex.: USER_AUTHORIZATION_PENDING no MeuPluggy — o item existe e termina de atualizar depois
      setConnectToken(null);
      await registerItem(item.id, true);
      return;
    }
    onMessage(`❌ Falha na conexão com a Pluggy: ${error.message}`);
  };

  const handleSync = async () => {
    setBusy(true);
    try {
      const res = await api.syncPluggy();
      await onSynced();
      onMessage(`✨ Pluggy sincronizada: ${describe(res.sync_result)}.`);
    } catch (err: any) {
      onMessage(`❌ Erro ao sincronizar com a Pluggy: ${err.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  if (configured === false) {
    return (
      <span
        title="Defina PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no .env do backend"
        className="w-full sm:w-auto px-3 py-2 rounded-lg text-[11px] font-bold text-slate-400 border border-dashed border-slate-500/40 text-center"
      >
        Pluggy não configurada
      </span>
    );
  }

  const secondary = darkMode
    ? "border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200"
    : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700";

  return (
    <>
      <button
        onClick={openConnect}
        disabled={busy || configured === null}
        className="w-full sm:w-auto px-3.5 py-2.5 sm:py-2 rounded-lg bg-[#7c3aed] hover:brightness-95 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all disabled:opacity-60"
      >
        <Link2 className="w-3.5 h-3.5 shrink-0" />
        Conectar banco (Pluggy)
      </button>

      {itemCount > 0 && (
        <button
          onClick={handleSync}
          disabled={busy}
          className={`w-full sm:w-auto px-3 py-2.5 sm:py-2 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${secondary}`}
        >
          <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${busy ? "animate-spin" : ""}`} />
          {busy ? "Sincronizando..." : `Sincronizar Pluggy (${itemCount})`}
        </button>
      )}

      {connectToken && (
        <PluggyConnect
          connectToken={connectToken}
          includeSandbox={includeSandbox}
          language="pt"
          theme={darkMode ? "dark" : "light"}
          onSuccess={handleSuccess}
          onError={handleError}
          onEvent={(payload) => {
            // Rede de segurança: alguns fluxos (ex.: MeuPluggy) só entregam o item por evento
            if ("item" in payload && payload.item?.id) {
              lastItemRef.current = payload.item.id;
              console.info(`[Pluggy] ${payload.event}`, payload.item.id);
            }
          }}
          onClose={() => {
            setConnectToken(null);
            const seen = lastItemRef.current;
            lastItemRef.current = null;
            if (seen && !registeredRef.current.has(seen)) {
              registerItem(seen, true); // fechou sem onSuccess, mas o item foi criado
            } else {
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}
