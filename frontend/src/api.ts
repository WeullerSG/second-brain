import type { TodayWorkoutSuggestion } from "./types";
import type {
  AcademicTask,
  AgentProfile,
  AgentToolMeta,
  AIWorkoutGenerateRequest,
  AppSettings,
  ChatResponse,
  ConversationDetail,
  ConversationSummary,
  DocumentChunkItem,
  DocumentItem,
  FinanceRecord,
  FinanceSummary,
  FineTuneExample,
  MemoryFact,
  ScheduleNotificationItem,
  StatementHistoryResponse,
  TelemetryOverview,
  WorkoutExercise,
  WorkoutPlan,
  WorkoutPlanExerciseItem,
  WorkoutSession,
  WorkoutSessionExerciseItem,
  WorkoutsSummary,
  BodyGoal,
  BodyMetric,
  BodyMetricInput,
  ExerciseProgress,
  PrefillResult,
  WorkoutStats,
  NewPersonalRecord,
  WorkoutCalendar,
  WorkoutReport,
  HevyImportResult,
  AIStatus,
} from "./types";

const API_BASE = import.meta.env.VITE_API_URL || "/api";

// ---------- Sessão de login ----------
const TOKEN_KEY = "sb_token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // armazenamento indisponível: a sessão dura só enquanto a aba estiver aberta
  }
}

/** Avisado quando o servidor responde 401 (sessão expirada ou inválida). */
export const UNAUTHORIZED_EVENT = "sb-unauthorized";

// ---------- Conta ----------
/** Quem está logado; definido antes de o app abrir. */
export const session = { accountId: 0, isOwner: true };

const VIEW_KEY = "sb_view_account";
export interface ViewAccount {
  id: number;
  name: string;
}

/** Conta em que o administrador entrou (só nesta aba do navegador). */
export function getViewAccount(): ViewAccount | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) || "null");
    return v && typeof v.id === "number" ? v : null;
  } catch {
    return null;
  }
}

export function setViewAccount(v: ViewAccount | null): void {
  try {
    if (v) sessionStorage.setItem(VIEW_KEY, JSON.stringify(v));
    else sessionStorage.removeItem(VIEW_KEY);
  } catch {
    // sem armazenamento: continua na própria conta
  }
}

/** Chave de armazenamento do navegador separada por conta. */
export function accountStorageKey(base: string): string {
  return `${base}:${getViewAccount()?.id ?? session.accountId}`;
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  const view = getViewAccount();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(view ? { "X-Account": String(view.id) } : {}),
  };
}

async function errorMessage(res: Response): Promise<string> {
  const text = await res.text();
  try {
    const detail = JSON.parse(text)?.detail;
    if (typeof detail === "string") return detail;
  } catch {
    // resposta não é JSON
  }
  return text || `HTTP Error ${res.status}`;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(),
        ...((options?.headers as Record<string, string>) || {}),
      },
      signal: controller.signal,
    });
    if (res.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    if (!res.ok) {
      const message = await errorMessage(res);
      if (message === "ACCOUNT_ACCESS_ENDED" && getViewAccount()) {
        // As 2 horas acabaram: volta para a própria conta
        setViewAccount(null);
        window.location.reload();
      }
      throw new Error(message);
    }
    return res.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

export const api = {
  // Login
  authStatus: () =>
    request<{
      has_user: boolean;
      authenticated: boolean;
      username: string | null;
      account_id: number | null;
      display_name: string | null;
      is_owner: boolean;
    }>("/auth/status"),
  checkInvite: (token: string) =>
    request<{ name: string }>("/auth/invite/check", { method: "POST", body: JSON.stringify({ token }) }),
  acceptInvite: (data: { token: string; username: string; password: string; display_name: string }) =>
    request<{ token: string; username: string }>("/auth/invite/accept", { method: "POST", body: JSON.stringify(data) }),

  // Contas e chaves
  getAccounts: () => request<AccountsList>("/accounts"),
  createInvite: (name: string) =>
    request<{ id: number; name: string; token: string; expires_at: string }>("/accounts/invites", { method: "POST", body: JSON.stringify({ name }) }),
  cancelInvite: (id: number) => request<{ status: string }>(`/accounts/invites/${id}`, { method: "DELETE" }),
  enterAccount: (id: number) => request<{ id: number; name: string; hours: number }>(`/accounts/${id}/enter`, { method: "POST" }),
  leaveAccount: () => request<{ status: string }>("/accounts/leave", { method: "POST" }),
  getAccessLog: () => request<AccessLogItem[]>("/accounts/access-log"),
  getConnections: () => request<ConnectionsStatus>("/settings/connections"),
  savePluggyKeys: (data: { client_id: string; client_secret: string; item_ids: string[] }) =>
    request<ConnectionsStatus>("/settings/connections/pluggy", { method: "PUT", body: JSON.stringify(data) }),
  deletePluggyKeys: () => request<ConnectionsStatus>("/settings/connections/pluggy", { method: "DELETE" }),
  saveGeminiKey: (api_key: string) =>
    request<ConnectionsStatus>("/settings/connections/gemini", { method: "PUT", body: JSON.stringify({ api_key }) }),
  deleteGeminiKey: () => request<ConnectionsStatus>("/settings/connections/gemini", { method: "DELETE" }),
  // IAs do agente: chave por provedor e qual está em uso
  getAIStatus: () => request<AIStatus>("/settings/connections/ai"),
  saveAIProvider: (id: string, data: { api_key?: string; base_url?: string; model?: string }) =>
    request<AIStatus>(`/settings/connections/ai/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteAIProvider: (id: string) => request<AIStatus>(`/settings/connections/ai/${id}`, { method: "DELETE" }),
  setActiveAI: (provider: string, model?: string) =>
    request<AIStatus>("/settings/connections/ai/active", { method: "PUT", body: JSON.stringify({ provider, model }) }),

  setupAccount: (username: string, password: string) =>
    request<{ token: string; username: string }>("/auth/setup", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    request<{ token: string; username: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request("/auth/logout", { method: "POST" }),
  changePassword: (current_password: string, new_password: string) =>
    request("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    }),

  // Chat Agent
  sendChat: (payload: {
    message: string;
    previous_interaction_id?: string | null;
    model?: string;
    save_for_finetune?: boolean;
    conversation_id?: number | null;
    agent_id?: number | null;
  }) =>
    request<ChatResponse>("/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getConversations: () => request<ConversationSummary[]>("/chat/conversations"),
  getConversation: (id: number) =>
    request<ConversationDetail>(`/chat/conversations/${id}`),
  renameConversation: (id: number, title: string) =>
    request<ConversationSummary>(`/chat/conversations/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),
  deleteConversation: (id: number) =>
    request(`/chat/conversations/${id}`, { method: "DELETE" }),

  // Configurações
  getSettings: () => request<AppSettings>("/settings"),
  updateSettings: (data: { agent_model: string }) =>
    request<AppSettings>("/settings", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // Core Memory Facts
  getMemories: (params?: { category?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category) qs.set("category", params.category);
    if (params?.q) qs.set("q", params.q);
    return request<MemoryFact[]>(`/memories?${qs.toString()}`);
  },
  createMemory: (data: {
    category: string;
    key: string;
    content: string;
    importance: number;
    pinned: boolean;
  }) =>
    request<MemoryFact>("/memories", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateMemory: (
    id: number,
    data: Partial<{
      category: string;
      key: string;
      content: string;
      importance: number;
      pinned: boolean;
    }>
  ) =>
    request<MemoryFact>(`/memories/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteMemory: (id: number) =>
    request<{ status: string }>(`/memories/${id}`, { method: "DELETE" }),

  // Finances
  getFinanceSummary: () => request<FinanceSummary>("/finances/summary"),
  syncStatements: () =>
    request<{
      status: string;
      sync_result: {
        synced: boolean;
        updated_accounts: number;
        created_records: number;
        installments_registered: number;
      };
      summary: FinanceSummary;
    }>("/finances/sync-statements", { method: "POST" }),
  createInstallmentPurchase: (data: {
    title: string;
    installment_amount: number;
    current_installment: number;
    total_installments: number;
    account_name: string;
    category?: string;
    first_due_date?: string;
    current_month_paid?: boolean;
    notes?: string;
  }) =>
    request<{
      status: string;
      created_installments_count: number;
      title: string;
      installment_amount: number;
      total_installments: number;
      category: string;
    }>("/finances/installments", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateSalary: (data: {
    monthly_salary: number;
    account_name?: string;
    pay_day?: number;
  }) =>
    request<{ status: string; monthly_salary: number }>("/finances/salary", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  // Duplicidades (nada é apagado: só sai ou volta aos cálculos)
  getFinanceDuplicates: () => request<FinanceDuplicates>("/finances/duplicates"),
  excludeFinanceDuplicates: (ids: number[]) =>
    request<{ status: string; count: number }>("/finances/duplicates/exclude", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  keepFinanceRecords: (ids: number[]) =>
    request<{ status: string; count: number }>("/finances/duplicates/keep", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),

  // Pluggy (Open Finance)
  getPluggyStatus: () =>
    request<{ configured: boolean; include_sandbox: boolean; item_ids: string[]; last_sync: string | null }>(
      "/finances/pluggy/status"
    ),
  createPluggyConnectToken: (itemId?: string) =>
    request<{ accessToken: string }>("/finances/pluggy/connect-token", {
      method: "POST",
      body: JSON.stringify({ item_id: itemId ?? null }),
    }),
  registerPluggyItem: (itemId: string) =>
    request<{ status: string; sync_result?: PluggySyncResult; sync_error?: string }>("/finances/pluggy/items", {
      method: "POST",
      body: JSON.stringify({ item_id: itemId }),
    }),
  forgetPluggyItem: (itemId: string) =>
    request<{ status: string }>(`/finances/pluggy/items/${encodeURIComponent(itemId)}`, { method: "DELETE" }),
  syncPluggy: () =>
    request<{ status: string; sync_result: PluggySyncResult; summary: FinanceSummary }>("/finances/pluggy/sync", {
      method: "POST",
    }),
  getStatementHistory: () =>
    request<StatementHistoryResponse>("/finances/statement-history"),
  extractExpensesFromMemory: (autoImport = true) =>
    request<{
      status: string;
      extracted_count: number;
      imported_count: number;
      extracted: Array<{
        title: string;
        amount: number;
        date: string;
        category: string;
        account_name: string;
      }>;
    }>(`/finances/extract-from-memory?auto_import_to_records=${autoImport}`, {
      method: "POST",
    }),
  upsertAccount: (data: {
    name: string;
    account_type: string;
    balance: number;
    credit_limit: number;
    closing_day?: number | null;
    due_day?: number | null;
  }) =>
    request("/finances/accounts", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAccount: (
    id: number,
    data: {
      name: string;
      account_type: string;
      balance: number;
      credit_limit: number;
      closing_day?: number | null;
      due_day?: number | null;
    }
  ) =>
    request(`/finances/accounts/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAccount: (id: number) =>
    request(`/finances/accounts/${id}`, { method: "DELETE" }),
  updateInstallmentGroup: (data: {
    record_ids: number[];
    title?: string;
    installment_amount?: number;
    account_name?: string;
  }) =>
    request("/finances/installments", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteInstallmentGroup: (recordIds: number[]) =>
    request("/finances/installments/delete", {
      method: "POST",
      body: JSON.stringify({ record_ids: recordIds }),
    }),
  createFinanceRecord: (data: {
    title: string;
    category: string;
    record_type: string;
    amount: number;
    account_name: string;
    due_date?: string;
    status: string;
    notes?: string;
  }) =>
    request("/finances/records", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateFinanceRecord: (id: number, data: Record<string, unknown>) =>
    request(`/finances/records/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteFinanceRecord: (id: number) =>
    request(`/finances/records/${id}`, { method: "DELETE" }),

  // Academic Tasks
  getAcademicTasks: () => request<AcademicTask[]>("/academic"),
  createAcademicTask: (data: {
    subject: string;
    title: string;
    task_type: string;
    due_date?: string;
    priority: string;
    grade_weight?: number;
    notes?: string;
  }) =>
    request<AcademicTask>("/academic", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAcademicTask: (id: number, data: Record<string, unknown>) =>
    request<AcademicTask>(`/academic/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAcademicTask: (id: number) =>
    request(`/academic/${id}`, { method: "DELETE" }),

  // Documents & RAG Chunks
  getDocuments: () => request<DocumentItem[]>("/documents"),
  uploadDocument: async (file: File, category: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("category", category);
    const res = await fetch(`${API_BASE}/documents/upload`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    if (!res.ok) throw new Error(await errorMessage(res));
    return res.json();
  },
  getDocumentChunks: (docId: number) =>
    request<{ document: DocumentItem; chunks: DocumentChunkItem[] }>(
      `/documents/${docId}/chunks`
    ),
  updateChunkContent: (chunkId: number, content: string) =>
    request<DocumentChunkItem>(`/documents/chunks/${chunkId}`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),
  deleteDocument: (docId: number) =>
    request(`/documents/${docId}`, { method: "DELETE" }),

  // Telemetry & Fine-Tuning
  getTelemetryOverview: () => request<TelemetryOverview>("/telemetry/overview"),
  getFineTuneExamples: () =>
    request<FineTuneExample[]>("/telemetry/finetune/examples"),
  createFineTuneExample: (data: {
    category: string;
    user_input: string;
    ideal_output: string;
  }) =>
    request<FineTuneExample>("/telemetry/finetune/examples", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  deleteFineTuneExample: (id: number) =>
    request(`/telemetry/finetune/examples/${id}`, { method: "DELETE" }),
  /** Baixa o dataset .jsonl (precisa do token, por isso não é um link direto). */
  downloadFineTuneExport: async () => {
    const res = await fetch(`${API_BASE}/telemetry/finetune/export.jsonl`, { headers: authHeaders() });
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    if (!res.ok) throw new Error(await errorMessage(res));
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = "second_brain_gemini_finetune.jsonl";
    a.click();
    URL.revokeObjectURL(url);
  },

  // Schedule & Notifications (Agenda de Aulas, Entrevistas e Lembretes)
  getNotifications: () => request<ScheduleNotificationItem[]>("/notifications"),
  getTodaySchedule: () =>
    request<{
      today_date: string;
      today_weekday: string;
      count: number;
      items: ScheduleNotificationItem[];
    }>("/notifications/today"),
  createNotification: (data: {
    title: string;
    message: string;
    category: string;
    schedule_type: string;
    days_of_week?: string | null;
    target_date?: string | null;
    notify_time: string;
    remind_minutes_before: number;
    reminder_offsets?: number[];
    location_or_link?: string | null;
    enabled?: boolean;
  }) =>
    request<ScheduleNotificationItem>("/notifications", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateNotification: (
    id: number,
    data: Partial<ScheduleNotificationItem>
  ) =>
    request<ScheduleNotificationItem>(`/notifications/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteNotification: (id: number) =>
    request(`/notifications/${id}`, { method: "DELETE" }),

  // Gerenciador de Agentes IA
  getAgents: () => request<AgentProfile[]>("/agents"),
  getAgentTools: () => request<AgentToolMeta[]>("/agents/tools"),
  createAgent: (data: {
    name: string;
    role: string;
    description: string;
    category: string;
    avatar_icon: string;
    accent_color: string;
    model?: string | null;
    system_prompt: string;
    tools_enabled: string[];
    quick_prompts: string[];
    is_default?: boolean;
    enabled?: boolean;
  }) =>
    request<AgentProfile>("/agents", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateAgent: (id: number, data: Partial<AgentProfile>) =>
    request<AgentProfile>(`/agents/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAgent: (id: number) =>
    request<{ status: string }>(`/agents/${id}`, { method: "DELETE" }),
  resetDefaultAgents: () =>
    request<AgentProfile[]>("/agents/reset-defaults", { method: "POST" }),

  // Treinos & Biblioteca SmartWorkout
  getWorkoutsSummary: () => request<WorkoutsSummary>("/workouts/summary"),
  getWorkoutExercises: (params?: {
    muscle_group?: string;
    equipment?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.muscle_group && params.muscle_group !== "Todos") {
      qs.set("muscle_group", params.muscle_group);
    }
    if (params?.equipment && params.equipment !== "Todos") {
      qs.set("equipment", params.equipment);
    }
    if (params?.q) qs.set("q", params.q);
    return request<WorkoutExercise[]>(`/workouts/exercises?${qs.toString()}`);
  },
  createWorkoutExercise: (data: {
    name: string;
    muscle_group: string;
    secondary_muscles?: string;
    equipment: string;
    difficulty: string;
    mechanic: string;
    instructions: string;
    common_mistakes?: string;
    video_url?: string;
  }) =>
    request<WorkoutExercise>("/workouts/exercises", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  deleteWorkoutExercise: (id: number) =>
    request<{ status: string }>(`/workouts/exercises/${id}`, {
      method: "DELETE",
    }),
  getWorkoutPlans: () => request<WorkoutPlan[]>("/workouts/plans"),
  createWorkoutPlan: (data: {
    title: string;
    split_label: string;
    target_muscles: string;
    goal: string;
    scheduled_days?: string;
    estimated_duration_min: number;
    created_by_agent?: string;
    notes?: string;
    exercises: WorkoutPlanExerciseItem[];
    active?: boolean;
    folder?: string | null;
  }) =>
    request<WorkoutPlan>("/workouts/plans", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateWorkoutPlan: (id: number, data: Partial<WorkoutPlan>) =>
    request<WorkoutPlan>(`/workouts/plans/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteWorkoutPlan: (id: number) =>
    request<{ status: string }>(`/workouts/plans/${id}`, { method: "DELETE" }),
  getWorkoutSessions: () => request<WorkoutSession[]>("/workouts/sessions"),
  createWorkoutSession: (data: {
    session_date: string;
    title: string;
    plan_id?: number | null;
    muscle_groups?: string;
    duration_minutes: number;
    perceived_effort: number;
    exercises_performed: WorkoutSessionExerciseItem[];
    notes?: string;
  }) =>
    request<WorkoutSession & { new_prs?: NewPersonalRecord[] }>("/workouts/sessions", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateWorkoutSession: (id: number, data: Partial<WorkoutSession>) =>
    request<WorkoutSession>(`/workouts/sessions/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteWorkoutSession: (id: number) =>
    request<{ status: string }>(`/workouts/sessions/${id}`, {
      method: "DELETE",
    }),
  setExerciseVideo: (exerciseId: number, youtubeUrl: string) =>
    request<{ id: number; youtube_url: string | null }>(`/workouts/exercises/${exerciseId}/video`, {
      method: "PUT",
      body: JSON.stringify({ youtube_url: youtubeUrl }),
    }),
  suggestTodayWorkout: () => request<TodayWorkoutSuggestion>("/workouts/suggest-today"),
  /** Treino sob medida: "tenho 30 minutos e quero treinar só peito". */
  quickWorkout: (data: { text?: string; minutes?: number; muscle_groups?: string[]; include_cardio?: boolean }) =>
    request<TodayWorkoutSuggestion>("/workouts/quick", { method: "POST", body: JSON.stringify(data) }),
  /** Proposta de edição do treino: nada é gravado até a pessoa aplicar. */
  editWorkoutWithAgent: (data: { text: string; title: string; exercises: WorkoutPlanExerciseItem[]; locked?: number[] }) =>
    request<AgentEditResult>("/workouts/agent-edit", { method: "POST", body: JSON.stringify(data) }),
  getWeeklyRoutine: () => request<WorkoutPlan[]>("/workouts/weekly-routine"),
  createWeeklyRoutine: (data: {
    days: string[];
    minutes: number;
    include_cardio: boolean;
    cardio_minutes: number;
    goal?: string;
  }) => request<WorkoutPlan[]>("/workouts/weekly-routine", { method: "POST", body: JSON.stringify(data) }),
  // Treino ao vivo, estatísticas e corpo
  prefillWorkout: (
    exercises: Array<{ exercise_id?: number | null; exercise_name: string; equipment?: string; reps?: string; sets?: number }>
  ) => request<PrefillResult[]>("/workouts/prefill", { method: "POST", body: JSON.stringify({ exercises }) }),
  getWorkoutStats: () => request<WorkoutStats>("/workouts/stats"),
  getWorkoutCalendar: (year: number) => request<WorkoutCalendar>(`/workouts/calendar?year=${year}`),
  getWorkoutReport: (period: "month" | "year", key: string) =>
    request<WorkoutReport>(`/workouts/report?period=${period}&key=${encodeURIComponent(key)}`),
  /** Importa o CSV exportado pelo Hevy; com dryRun só mostra o que entraria. */
  importHevy: async (file: File, dryRun: boolean) => {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_BASE}/workouts/import/hevy?dry_run=${dryRun}`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    if (!res.ok) throw new Error(await errorMessage(res));
    return (await res.json()) as HevyImportResult;
  },
  /** Baixa todos os treinos em CSV (formato do Hevy). */
  downloadWorkoutsCsv: async () => {
    const res = await fetch(`${API_BASE}/workouts/export.csv`, { headers: authHeaders() });
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    if (!res.ok) throw new Error(await errorMessage(res));
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `treinos-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },
  getExerciseProgress: (exercise: string) =>
    request<ExerciseProgress>(`/workouts/progress?exercise=${encodeURIComponent(exercise)}`),
  getBodyMetrics: () => request<BodyMetric[]>("/workouts/body"),
  saveBodyMetric: (data: Partial<BodyMetricInput> & { measured_on: string }) =>
    request<BodyMetric>("/workouts/body", { method: "POST", body: JSON.stringify(data) }),
  deleteBodyMetric: (id: number) => request<{ status: string }>(`/workouts/body/${id}`, { method: "DELETE" }),
  getBodyGoal: () => request<BodyGoal>("/workouts/body/goal"),
  setBodyGoal: (data: BodyGoal) => request<BodyGoal>("/workouts/body/goal", { method: "PUT", body: JSON.stringify(data) }),
  generateAIWorkoutPlan: (data: AIWorkoutGenerateRequest) =>
    request<{
      status: string;
      agent_name: string;
      coach_reply: string;
      created_plans_count: number;
      created_plans: WorkoutPlan[];
    }>("/workouts/generate-ai-plan", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

export interface AccountsList {
  members: Array<{ id: number; username: string; name: string; created_at: string }>;
  invites: Array<{ id: number; name: string; expires_at: string }>;
}

export interface AccessLogItem {
  by: string;
  entered_at: string;
  left_at: string | null;
}

export interface ConnectionsStatus {
  can_store: boolean;
  pluggy: { source: "own" | "server" | null; needs_retype: boolean };
  gemini: { source: "own" | "server" | null; needs_retype: boolean };
}

export interface FinanceDuplicates {
  suggestions: Array<{
    record: FinanceRecord;
    reason: string;
    confidence: "high" | "medium" | "low";
    kept: FinanceRecord | null;
  }>;
  excluded: FinanceRecord[];
}

export type AgentEditItem = WorkoutPlanExerciseItem & { ref?: number | null };

export interface AgentEditResult {
  title: string;
  summary: string;
  source: "agent" | "rules";
  understood: string[];
  warnings: string[];
  changes: Array<{ type: "swap" | "add" | "remove" | "change"; text: string }>;
  minutes: number;
  target_muscles: string;
  exercises: AgentEditItem[];
}

export interface PluggySyncResult {
  removed?: number;
  possible_duplicates?: number;
  repeated_accounts?: number;
  synced: boolean;
  reason?: string;
  date_from?: string;
  created?: number;
  linked?: number;
  skipped?: number;
  bills?: number;
  accounts?: number;
  bills_marked_paid?: number;
  items?: Array<{
    item_id: string;
    connector?: string | null;
    status?: string;
    execution_status?: string;
    last_updated_at?: string | null;
    error?: string;
  }>;
}
