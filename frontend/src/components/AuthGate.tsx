import React, { useCallback, useEffect, useState } from "react";
import { Lock } from "lucide-react";
import App from "../App";
import { clearNativeReminders } from "../native";
import { api, getToken, session, setToken, setViewAccount, UNAUTHORIZED_EVENT } from "../api";

type GateState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "setup" }
  | { kind: "login"; notice?: string }
  | { kind: "invite"; token: string; name: string }
  | { kind: "ready"; username: string; displayName: string; isOwner: boolean };

/** Código do convite no endereço (…/#convite=CODIGO). */
function inviteFromUrl(): string | null {
  return window.location.hash.match(/^#convite=([\w-]{10,100})$/)?.[1] ?? null;
}

function clearInviteUrl() {
  window.history.replaceState(null, "", window.location.pathname);
}

function prefersDark(): boolean {
  try {
    const saved = localStorage.getItem("sb_dark_mode");
    if (saved !== null) return saved === "1";
  } catch {
    // armazenamento indisponível
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

/** Mostra a tela de login (ou de criação da conta) antes de abrir o app. */
export const AuthGate: React.FC = () => {
  const [state, setState] = useState<GateState>({ kind: "loading" });
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dark = prefersDark();

  const checkStatus = useCallback(async () => {
    try {
      const st = await api.authStatus();
      const invite = inviteFromUrl();
      if (invite && !st.authenticated) {
        try {
          const { name } = await api.checkInvite(invite);
          setDisplayName(name);
          setState({ kind: "invite", token: invite, name });
        } catch (err: any) {
          clearInviteUrl();
          setState({ kind: "login", notice: err.message || String(err) });
        }
        return;
      }
      if (st.authenticated && st.username) {
        session.accountId = st.account_id ?? 0;
        session.isOwner = st.is_owner;
        if (!st.is_owner) setViewAccount(null);
        setState({ kind: "ready", username: st.username, displayName: st.display_name || st.username, isOwner: st.is_owner });
      }
      else if (!st.has_user) setState({ kind: "setup" });
      else {
        if (getToken()) setToken(null);
        setState({ kind: "login" });
      }
    } catch (err: any) {
      setState({ kind: "error", message: err.message || String(err) });
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    checkStatus();
    const onUnauthorized = () => {
      setToken(null);
      setViewAccount(null);
      setState({ kind: "login", notice: "Sua sessão expirou. Entre novamente." });
    };
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, [checkStatus, dark]);

  const logout = async () => {
    clearNativeReminders();
    try {
      await api.logout();
    } catch {
      // mesmo sem resposta do servidor, a sessão local é encerrada
    }
    setToken(null);
    setViewAccount(null);
    setPassword("");
    setState({ kind: "login" });
  };

  if (state.kind === "ready") {
    return <App key={session.accountId} username={state.username} displayName={state.displayName} isOwner={state.isOwner} onLogout={logout} />;
  }

  const isInvite = state.kind === "invite";
  const isSetup = state.kind === "setup" || isInvite;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isSetup && password !== confirm) {
      setError("As senhas não são iguais.");
      return;
    }
    setBusy(true);
    try {
      const res =
        state.kind === "invite"
          ? await api.acceptInvite({ token: state.token, username: username.trim(), password, display_name: displayName.trim() })
          : isSetup
            ? await api.setupAccount(username.trim(), password)
            : await api.login(username.trim(), password);
      setToken(res.token);
      setViewAccount(null);
      if (isInvite) clearInviteUrl();
      setPassword("");
      setConfirm("");
      setState({ kind: "loading" });
      await checkStatus();
    } catch (err: any) {
      setError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const surface = dark ? "bg-surface border-slate-800 text-slate-100" : "bg-white border-slate-200 text-label";
  const input = dark
    ? "bg-field border-slate-700 text-slate-100 placeholder-slate-500"
    : "bg-field border-slate-200 text-label placeholder-slate-400";

  return (
    <div className={`min-h-[100dvh] flex items-center justify-center p-4 bg-canvas text-label`}>
      <div className={`w-full max-w-sm rounded-2xl border p-6 space-y-5 shadow-xl ${surface}`}>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-acc text-on-acc flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <div className="font-extrabold tracking-wider uppercase text-sm">
              Second <span className="text-acc-ink">Brain</span>
            </div>
            <div className="text-xs text-slate-400">
              {isInvite ? "Crie sua conta" : isSetup ? "Crie seu usuário para proteger seus dados" : "Entre para acessar seus dados"}
            </div>
          </div>
        </div>

        {state.kind === "loading" && <p className="text-sm text-slate-400">Carregando...</p>}

        {state.kind === "error" && (
          <div className="space-y-3">
            <p className="text-sm text-danger-ink">Não foi possível falar com o servidor: {state.message}</p>
            <button
              onClick={() => {
                setState({ kind: "loading" });
                checkStatus();
              }}
              className="w-full py-2.5 rounded-lg bg-acc text-on-acc text-sm font-bold"
            >
              Tentar de novo
            </button>
          </div>
        )}

        {(state.kind === "login" || isSetup) && (
          <form onSubmit={submit} className="space-y-3">
            {state.kind === "login" && state.notice && (
              <p className="text-xs text-warn-ink">{state.notice}</p>
            )}
            {state.kind === "setup" && (
              <p className="text-xs text-slate-400">
                Este é o primeiro acesso. O usuário criado aqui será o administrador do app.
              </p>
            )}
            {isInvite && (
              <>
                <p className="text-xs text-slate-400">
                  Seus dados ficam separados dos das outras contas. O administrador pode entrar para ajudar a configurar, e cada entrada fica registrada em Configurações.
                </p>
                <input
                  placeholder="Como quer ser chamado(a)"
                  aria-label="Nome"
                  value={displayName}
                  maxLength={60}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className={`w-full rounded-lg px-3.5 py-2.5 text-sm border focus:outline-none focus:border-acc ${input}`}
                />
              </>
            )}
            <input
              autoFocus
              autoComplete="username"
              placeholder="Usuário"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className={`w-full rounded-lg px-3.5 py-2.5 text-sm border focus:outline-none focus:border-acc ${input}`}
              required
              minLength={3}
            />
            <input
              type="password"
              autoComplete={isSetup ? "new-password" : "current-password"}
              placeholder={isSetup ? "Senha (mín. 8 caracteres)" : "Senha"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`w-full rounded-lg px-3.5 py-2.5 text-sm border focus:outline-none focus:border-acc ${input}`}
              required
              minLength={8}
            />
            {isSetup && (
              <input
                type="password"
                autoComplete="new-password"
                placeholder="Repita a senha"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className={`w-full rounded-lg px-3.5 py-2.5 text-sm border focus:outline-none focus:border-acc ${input}`}
                required
                minLength={8}
              />
            )}
            {error && <p className="text-xs text-danger-ink">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-lg bg-acc hover:bg-acc/90 text-on-acc text-sm font-bold disabled:opacity-50"
            >
              {busy ? "Aguarde..." : isSetup ? "Criar usuário e entrar" : "Entrar"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
