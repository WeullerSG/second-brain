"""
Provedores de IA do agente. Cada conta guarda as próprias chaves (criptografadas) e escolhe
qual provedor e qual modelo estão ativos; dá para trocar a qualquer momento.

- gemini: caminho nativo que já existia (Interactions API), tratado em services/agent.py.
- anthropic: Messages API.
- os demais falam o formato "OpenAI compatível" (/chat/completions e /models): OpenAI, Groq,
  OpenRouter, DeepSeek, Mistral, xAI, NVIDIA e qualquer outro serviço informado em "custom".

A busca nos documentos (embeddings do RAG) continua usando a chave do Gemini.
"""
from __future__ import annotations

import ipaddress
import json
import socket
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable, Optional

from sqlalchemy.orm import Session

from app.services.app_settings_store import get_setting, set_setting

ACTIVE_KEY = "ai_provider"
ANTHROPIC_VERSION = "2026-10-21"
MAX_TOOL_ROUNDS = 6
MAX_HISTORY = 16

PROVIDERS: dict[str, dict[str, Any]] = {
    "gemini": {"label": "Google Gemini", "kind": "gemini", "key_url": "https://aistudio.google.com/apikey"},
    "openai": {"label": "OpenAI (ChatGPT)", "kind": "openai", "base_url": "https://api.openai.com/v1",
               "key_url": "https://platform.openai.com/api-keys"},
    "anthropic": {"label": "Anthropic (Claude)", "kind": "anthropic", "base_url": "https://api.anthropic.com/v1",
                  "key_url": "https://platform.claude.com/docs/en/manage-claude/api-keys",
                  "models": ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]},
    "groq": {"label": "Groq", "kind": "openai", "base_url": "https://api.groq.com/openai/v1",
             "key_url": "https://console.groq.com/keys"},
    "openrouter": {"label": "OpenRouter (vários modelos)", "kind": "openai", "base_url": "https://openrouter.ai/api/v1",
                   "key_url": "https://openrouter.ai/keys"},
    "deepseek": {"label": "DeepSeek", "kind": "openai", "base_url": "https://api.deepseek.com/v1",
                 "key_url": "https://platform.deepseek.com/api_keys"},
    "mistral": {"label": "Mistral", "kind": "openai", "base_url": "https://api.mistral.ai/v1",
                "key_url": "https://console.mistral.ai/api-keys"},
    "xai": {"label": "xAI (Grok)", "kind": "openai", "base_url": "https://api.x.ai/v1", "key_url": "https://console.x.ai"},
    "nvidia": {"label": "NVIDIA (NIM)", "kind": "openai", "base_url": "https://integrate.api.nvidia.com/v1",
               "key_url": "https://build.nvidia.com"},
    "custom": {"label": "Outro (compatível com OpenAI)", "kind": "openai", "base_url": "", "key_url": ""},
}


class AIError(RuntimeError):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


@dataclass
class Provider:
    id: str
    label: str
    kind: str
    base_url: str
    key: str
    model: str


# ---------------------------------------------------------------- configuração por conta

def _secret_key(pid: str) -> str:
    from app.services.secrets_store import GEMINI_KEY

    return GEMINI_KEY if pid == "gemini" else f"secret:ai_key:{pid}"


def _model_key(pid: str) -> str:
    return "agent_model" if pid == "gemini" else f"ai_model:{pid}"


def base_url_of(db: Session, pid: str) -> str:
    if pid == "custom":
        return (get_setting(db, "ai_base_url:custom") or "").rstrip("/")
    return PROVIDERS[pid].get("base_url", "")


def key_of(db: Session, pid: str) -> str:
    from app.config import settings
    from app.services.secrets_store import get_secret

    own = get_secret(db, _secret_key(pid)) or ""
    if own or pid != "gemini":
        return own
    server = settings.GEMINI_API_KEY or ""
    return "" if server == "sua_chave_gemini_aqui" else server


def model_of(db: Session, pid: str) -> str:
    from app.config import settings

    saved = (get_setting(db, _model_key(pid)) or "").strip()
    if saved or pid != "gemini":
        return saved
    return settings.GEMINI_AGENT_MODEL


def set_model(db: Session, pid: str, model: str) -> None:
    set_setting(db, _model_key(pid), model.strip())


def cached_models(db: Session, pid: str) -> list[str]:
    try:
        found = json.loads(get_setting(db, f"ai_models:{pid}") or "[]")
    except ValueError:
        found = []
    return [m for m in found if isinstance(m, str)] or list(PROVIDERS[pid].get("models", []))


def active_id(db: Session) -> str:
    pid = get_setting(db, ACTIVE_KEY) or "gemini"
    return pid if pid in PROVIDERS else "gemini"


def active_external(db: Session) -> Optional[Provider]:
    """O provedor ativo quando não é o Gemini (e está pronto para uso); senão None."""
    pid = active_id(db)
    if pid == "gemini":
        return None
    key, model, base = key_of(db, pid), model_of(db, pid), base_url_of(db, pid)
    if not (key and model and base):
        return None  # chave apagada ou ilegível: volta para o Gemini
    return Provider(pid, PROVIDERS[pid]["label"], PROVIDERS[pid]["kind"], base, key, model)


# ---------------------------------------------------------------- HTTP

def check_base_url(url: str) -> str:
    """Endereço do provedor "custom": só https e nunca a rede interna do servidor."""
    url = (url or "").strip().rstrip("/")
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname:
        raise AIError("O endereço precisa começar com https://")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or 443, proto=socket.IPPROTO_TCP)
    except OSError:
        raise AIError("Não encontrei esse endereço.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise AIError("Esse endereço aponta para uma rede interna e não é aceito.")
    return url


def http_json(method: str, url: str, headers: dict[str, str], body: Optional[dict] = None, timeout: int = 60) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "second-brain/1.0", **headers,
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return json.loads(res.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")[:600]
        try:
            err = json.loads(raw).get("error")
            raw = (err.get("message") if isinstance(err, dict) else str(err)) or raw
        except (ValueError, AttributeError):
            pass
        raise AIError(str(raw)[:300], exc.code)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise AIError(f"Sem resposta do provedor ({type(exc).__name__}).")
    except ValueError:
        raise AIError("O provedor respondeu algo que não é JSON.")


def _headers(p: Provider) -> dict[str, str]:
    if p.kind == "anthropic":
        return {"x-api-key": p.key, "anthropic-version": ANTHROPIC_VERSION}
    return {"Authorization": f"Bearer {p.key}"}


def list_models(p: Provider) -> list[str]:
    """Modelos disponíveis para a chave. Também serve de teste da chave (não gasta geração)."""
    if p.kind == "gemini":
        from google import genai

        try:
            names = [m.name.split("/")[-1] for m in genai.Client(api_key=p.key, http_options={"timeout": 15000}).models.list()]
        except Exception as exc:
            text = str(exc)
            denied = any(k in text for k in ("API key", "API_KEY", "401", "403", "400"))
            raise AIError("O Gemini recusou essa chave." if denied else "Não consegui testar a chave no Gemini agora.", 401 if denied else 0)
        return [n for n in names if n.startswith("gemini") and "embedding" not in n]
    data = http_json("GET", f"{p.base_url}/models" + ("?limit=100" if p.kind == "anthropic" else ""), _headers(p), timeout=20)
    items = data.get("data") if isinstance(data, dict) else data
    ids = [str(m.get("id")) for m in (items or []) if isinstance(m, dict) and m.get("id")]
    skip = ("embed", "whisper", "tts", "dall-e", "image", "moderation", "audio", "transcribe", "rerank", "guard")
    chat = [i for i in ids if not any(s in i.lower() for s in skip)]
    return chat if p.kind == "anthropic" else sorted(chat)


def friendly_error(exc: AIError, label: str) -> str:
    if exc.status in (401, 403):
        return f"{label} recusou essa chave."
    if exc.status == 404:
        return f"{label} não respondeu nesse endereço. Confira o endereço e a chave."
    if exc.status == 429:
        return f"{label} recusou por limite de uso ou falta de crédito: {exc}"
    return f"Não consegui falar com {label}: {exc}"


# ---------------------------------------------------------------- conversa com ferramentas

def _history(history: list[dict[str, str]], user_message: str) -> list[dict[str, str]]:
    """Mensagens alternando usuário/assistente, começando pelo usuário e terminando na pergunta atual."""
    out: list[dict[str, str]] = []
    for m in history[-MAX_HISTORY:]:
        role = "assistant" if m.get("role") in ("agent", "assistant") else "user"
        text = (m.get("text") or "").strip()[:4000]
        if not text:
            continue
        if out and out[-1]["role"] == role:
            out[-1]["content"] += "\n\n" + text
        else:
            out.append({"role": role, "content": text})
    while out and out[0]["role"] != "user":
        out.pop(0)
    if out and out[-1]["role"] == "user":
        out[-1]["content"] += "\n\n" + user_message
    else:
        out.append({"role": "user", "content": user_message})
    return out


ToolRunner = Callable[[str, dict[str, Any]], dict[str, Any]]


def chat(p: Provider, system: str, history: list[dict[str, str]], user_message: str, tools: list[dict[str, Any]],
         run_tool: ToolRunner, refresh_system: Optional[Callable[[], str]] = None) -> tuple[str, dict[str, int]]:
    """Um turno completo: chama o modelo, executa as ferramentas pedidas e devolve (texto, uso de tokens)."""
    usage = {"input": 0, "output": 0}
    messages = _history(history, user_message)
    if p.kind == "anthropic":
        return _chat_anthropic(p, system, messages, tools, run_tool, refresh_system, usage), usage
    return _chat_openai(p, system, messages, tools, run_tool, refresh_system, usage), usage


def _chat_openai(p, system, messages, tools, run_tool, refresh_system, usage) -> str:
    spec = [{"type": "function", "function": {"name": t["name"], "description": t.get("description", ""),
                                                "parameters": t.get("parameters") or {"type": "object", "properties": {}}}} for t in tools]
    convo: list[dict[str, Any]] = list(messages)
    use_tools = bool(spec)
    text = ""
    for round_no in range(MAX_TOOL_ROUNDS + 1):
        body: dict[str, Any] = {"model": p.model, "messages": [{"role": "system", "content": system}, *convo]}
        if use_tools:
            body["tools"] = spec
        try:
            data = http_json("POST", f"{p.base_url}/chat/completions", _headers(p), body, timeout=90)
        except AIError as exc:
            # Modelo sem suporte a ferramentas: ainda dá para conversar
            if use_tools and round_no == 0 and exc.status in (400, 404, 422) and "tool" in str(exc).lower():
                use_tools = False
                body.pop("tools", None)
                data = http_json("POST", f"{p.base_url}/chat/completions", _headers(p), body, timeout=90)
            else:
                raise
        u = data.get("usage") or {}
        usage["input"] += int(u.get("prompt_tokens") or 0)
        usage["output"] += int(u.get("completion_tokens") or 0)
        choices = data.get("choices") or []
        if not choices:
            raise AIError("O provedor respondeu sem conteúdo.")
        msg = choices[0].get("message") or {}
        text = msg.get("content") or ""
        if isinstance(text, list):  # alguns serviços devolvem o texto em blocos
            text = "".join(b.get("text", "") for b in text if isinstance(b, dict))
        calls = msg.get("tool_calls") or []
        if not calls or round_no == MAX_TOOL_ROUNDS:
            break
        convo.append({"role": "assistant", "content": text or None, "tool_calls": calls})
        for call in calls:
            fn = call.get("function") or {}
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except ValueError:
                args = {}
            result = run_tool(str(fn.get("name") or ""), args if isinstance(args, dict) else {})
            convo.append({"role": "tool", "tool_call_id": call.get("id"), "content": json.dumps(result, ensure_ascii=False, default=str)})
        if refresh_system:
            system = refresh_system()
    return text.strip()


def _chat_anthropic(p, system, messages, tools, run_tool, refresh_system, usage) -> str:
    spec = [{"name": t["name"], "description": t.get("description", ""),
             "input_schema": t.get("parameters") or {"type": "object", "properties": {}}} for t in tools]
    convo: list[dict[str, Any]] = list(messages)
    text = ""
    for round_no in range(MAX_TOOL_ROUNDS + 1):
        body: dict[str, Any] = {"model": p.model, "max_tokens": 4096, "system": system, "messages": convo}
        if spec:
            body["tools"] = spec
        data = http_json("POST", f"{p.base_url}/messages", _headers(p), body, timeout=90)
        u = data.get("usage") or {}
        usage["input"] += int(u.get("input_tokens") or 0)
        usage["output"] += int(u.get("output_tokens") or 0)
        blocks = data.get("content") or []
        text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
        calls = [b for b in blocks if b.get("type") == "tool_use"]
        if not calls or data.get("stop_reason") != "tool_use" or round_no == MAX_TOOL_ROUNDS:
            break
        convo.append({"role": "assistant", "content": blocks})
        results = []
        for call in calls:
            result = run_tool(str(call.get("name") or ""), call.get("input") if isinstance(call.get("input"), dict) else {})
            results.append({"type": "tool_result", "tool_use_id": call.get("id"),
                            "content": json.dumps(result, ensure_ascii=False, default=str)})
        convo.append({"role": "user", "content": results})
        if refresh_system:
            system = refresh_system()
    return text.strip()


# ---------------------------------------------------------------- resposta em JSON

def _extract_json(text: str) -> Any:
    text = (text or "").strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0]
    try:
        return json.loads(text)
    except ValueError:
        start, end = text.find("{"), text.rfind("}")
        if start >= 0 and end > start:
            return json.loads(text[start:end + 1])
        raise


def generate_json(p: Provider, system: str, prompt: str, schema: dict[str, Any]) -> tuple[dict[str, Any], dict[str, int]]:
    """Pede uma resposta só em JSON, no formato do schema. Levanta AIError/ValueError se não vier."""
    system = (f"{system}\n\nResponda SOMENTE com um objeto JSON válido, sem texto antes ou depois e sem bloco de código, "
              f"seguindo este JSON Schema:\n{json.dumps(schema, ensure_ascii=False)}")
    text, usage = chat(p, system, [], prompt, [], lambda name, args: {})
    data = _extract_json(text)
    if not isinstance(data, dict):
        raise ValueError("resposta fora do formato")
    return data, usage


# ---------------------------------------------------------------- tela de configurações

def status(db: Session) -> dict[str, Any]:
    from app.services.secrets_store import can_store, get_secret, is_unreadable

    active = active_id(db)
    ready = active == "gemini" or active_external(db) is not None
    items = []
    for pid, info in PROVIDERS.items():
        own = bool(get_secret(db, _secret_key(pid)))
        has_key = bool(key_of(db, pid))
        items.append({
            "id": pid,
            "label": info["label"],
            "key_url": info.get("key_url") or None,
            "has_key": has_key,
            "source": "own" if own else ("server" if has_key else None),
            "needs_retype": is_unreadable(db, _secret_key(pid)),
            "model": model_of(db, pid),
            "models": cached_models(db, pid),
            "base_url": base_url_of(db, pid) if pid == "custom" else None,
            "active": pid == active and ready,
        })
    return {"can_store": can_store(), "active": active if ready else "gemini", "providers": items}
