import type {
  Activity,
  Agent,
  AgentCreate,
  AgentPermission,
  AgentUpdate,
  AgentSkill,
  ApiKeyInfo,
  CreatedApiKey,
  AuthResponse,
  AuthUser,
  Comment,
  DevelopmentInfo,
  DocSearchHit,
  EvolutionInstance,
  EvolutionSettingsInfo,
  EvolutionSettingsInput,
  FactorProof,
  LoginResult,
  LinkedPage,
  Notification,
  PageDetail,
  PageNode,
  PageVersion,
  PageVersionSummary,
  Space,
  GitAutomation,
  GitHubConnectionInfo,
  GitHubRepoOption,
  Invite,
  InvitePreview,
  ItemCreate,
  ItemMove,
  ItemUpdate,
  LinkedRepo,
  Member,
  OrgRole,
  OrgSummary,
  Project,
  ProjectAccessInfo,
  ProjectAccessOverview,
  ProjectCreate,
  ProjectGitHub,
  ProjectRole,
  ProjectUpdate,
  ProjectWithStats,
  SearchResult,
  Sprint,
  SprintInput,
  Team,
  WorkItem,
  WorkItemDetail,
  WorkItemSummary,
} from "@mixedlane/shared";
import { getAccessToken, getCurrentOrg, refreshSession } from "./session";
import { requestVerification } from "./reauthentication";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Auth + org headers for every API call (also used by uploads). */
export function authHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  const token = getAccessToken();
  const org = getCurrentOrg();
  if (token) h.authorization = `Bearer ${token}`;
  if (org) h["x-org"] = org;
  return h;
}

async function request<T>(path: string, init?: RequestInit, retried = false, verified = false): Promise<T> {
  const org = getCurrentOrg();
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...authHeaders(), ...init?.headers },
  });
  // Access tokens are short-lived: refresh once and retry transparently.
  if (res.status === 401 && !retried && !path.startsWith("/auth/")) {
    if (await refreshSession()) return request<T>(path, init, true, verified);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok && data?.code === "reauthentication_required" && !verified && await requestVerification() && org === getCurrentOrg()) {
    return request<T>(path, init, retried, true);
  }
  if (!res.ok && data?.code === "org_two_factor_required") window.dispatchEvent(new Event("mixedlane:org-security"));
  if (!res.ok) throw new ApiError(res.status, data?.error ?? ([502, 503, 504].includes(res.status)
    ? `The API or its upstream service is unavailable (${res.status}). Retry shortly; if this continues, check the API and reverse-proxy logs.`
    : `Request failed (${res.status})`), data?.code);
  return data as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export type ProjectWithAccess = Project & { access: ProjectAccessInfo };

export const api = {
  mixdi: {
    editDraft: (id: string, input: import("@mixedlane/shared").MixdiEditDraft) => request<import("@mixedlane/shared").MixdiConversation>(`/mixdi/conversations/${id}/draft`, json("PUT", input)),
    ticket: (id: string) => request<import("@mixedlane/shared").MixdiTicket>(`/mixdi/conversations/${id}/ticket`),
    editTicket: (id: string, input: import("@mixedlane/shared").MixdiEditTicket) => request<import("@mixedlane/shared").MixdiTicket>(`/mixdi/conversations/${id}/ticket`, json("PUT", input)),
    setProviderSource: (input: import("@mixedlane/shared").MixdiProviderSourceInput) => request<import("@mixedlane/shared").MixdiSettings>("/mixdi/settings/provider-source", json("PUT", input)),
    models: (input: import("@mixedlane/shared").MixdiModelListInput, signal?: AbortSignal) => request<import("@mixedlane/shared").AiModelOption[]>("/mixdi/settings/models", { ...json("POST", input), signal }),
    testModels: (input: import("@mixedlane/shared").MixdiModelTestInput) => request<import("@mixedlane/shared").MixdiModelTestResult[]>("/mixdi/settings/test", json("POST", input)),
    history: () => request<import("@mixedlane/shared").MixdiConversationSummary[]>("/mixdi/conversations"),
    conversation: (id: string) => request<import("@mixedlane/shared").MixdiConversation>(`/mixdi/conversations/${id}`),
    removeConversation: (id: string) => request<void>(`/mixdi/conversations/${id}`, { method: "DELETE" }),
    settings: () => request<import("@mixedlane/shared").MixdiSettings>("/mixdi/settings"),
    save: (input: import("@mixedlane/shared").MixdiSettingsInput) => request<import("@mixedlane/shared").MixdiSettings>("/mixdi/settings", json("PUT", input)),
    access: () => request<import("@mixedlane/shared").MixdiAccess>("/mixdi/access"),
    chat: (input: import("@mixedlane/shared").MixdiChat) => request<import("@mixedlane/shared").MixdiReply>("/mixdi/chat", json("POST", input)),
    create: (id: string) => request<import("@mixedlane/shared").MixdiResult>(`/mixdi/drafts/${id}/create`, json("POST", {})),
  },
  whatsapp: {
    evolution: {
      settings: () => request<EvolutionSettingsInfo>("/whatsapp/evolution/settings"),
      save: (input: EvolutionSettingsInput) => request<EvolutionSettingsInfo>("/whatsapp/evolution/settings", json("PUT", input)),
      test: (input: EvolutionSettingsInput) => request<{ count: number }>("/whatsapp/evolution/test", json("POST", input)),
      accounts: () => request<import("@mixedlane/shared").WhatsappSession[]>("/whatsapp/evolution/accounts"),
      available: () => request<EvolutionInstance[]>("/whatsapp/evolution/available"),
      create: (name: string) => request<{ id: string }>("/whatsapp/evolution/accounts", json("POST", { name })),
      link: (name: string) => request<{ id: string }>("/whatsapp/evolution/link", json("POST", { name })),
      start: (id: string) => request<{ status: string }>(`/whatsapp/evolution/accounts/${id}/start`, json("POST", {})),
      qr: (id: string) => request<{ qrCode: string; status: string }>(`/whatsapp/evolution/accounts/${id}/qr`),
      remove: (id: string) => request<{ ok: boolean }>(`/whatsapp/evolution/accounts/${id}`, { method: "DELETE" }),
    },
    models: (input: import("@mixedlane/shared").AiModelListInput, signal?: AbortSignal) => request<import("@mixedlane/shared").AiModelOption[]>("/whatsapp/settings/models", { ...json("POST", input), signal }),
    settings: () => request<import("@mixedlane/shared").WhatsappSettingsInfo>("/whatsapp/settings"),
    save: (input: import("@mixedlane/shared").WhatsappSettingsInput) => request<import("@mixedlane/shared").WhatsappSettingsInfo>("/whatsapp/settings", json("PUT", input)),
    sessions: () => request<import("@mixedlane/shared").WhatsappSession[]>("/whatsapp/sessions"),
    available: () => request<import("@mixedlane/shared").WhatsappSession[]>("/whatsapp/available-sessions"),
    linkSession: (id: string) => request(`/whatsapp/sessions/${id}/link`, json("POST", {})),
    createSession: (name: string) => request("/whatsapp/sessions", json("POST", { name })),
    start: (id: string) => request(`/whatsapp/sessions/${id}/start`, json("POST", {})),
    qr: (id: string) => request<{ qrCode: string; status: string }>(`/whatsapp/sessions/${id}/qr`),
    removeSession: (id: string) => request(`/whatsapp/sessions/${id}`, { method: "DELETE" }),
    contacts: () => request<import("@mixedlane/shared").WhatsappContact[]>("/whatsapp/contacts"),
    contact: (phone: string, userId: string) => request("/whatsapp/contacts", json("PUT", { phone, userId })),
    removeContact: (id: string) => request(`/whatsapp/contacts/${id}`, { method: "DELETE" }),
    drafts: () => request<import("@mixedlane/shared").WhatsappDraft[]>("/whatsapp/drafts"),
    createTicket: (id: string, input: ItemCreate) => request<WorkItemSummary>(`/whatsapp/drafts/${id}/create-ticket`, json("POST", input)),
    review: (id: string, action: "approve" | "cancel" | "retry") => request(`/whatsapp/drafts/${id}/review`, json("POST", { action })),
  },
  auth: {
    login: (email: string, password: string) => request<LoginResult>("/auth/login", json("POST", { email, password })),
    verifyLogin: (challenge: string, code: string) => request<AuthResponse>("/auth/login/verify", json("POST", { challenge, code })),
    setupTwoFactor: (input: FactorProof) => request<{ challenge: string; secret: string }>("/auth/two-factor/setup", json("POST", input)),
    confirmTwoFactor: (challenge: string, code: string) => request<{ recoveryCodes: string[] }>("/auth/two-factor/confirm", json("POST", { challenge, code })),
    regenerateRecovery: (input: FactorProof) => request<{ recoveryCodes: string[] }>("/auth/two-factor/recovery", json("POST", input)),
    disableTwoFactor: (input: FactorProof) => request<void>("/auth/two-factor/disable", json("POST", input)),
    reauthenticate: (input: FactorProof) => request<void>("/auth/reauthenticate", json("POST", input)),
    register: (input: { name: string; email: string; password: string; orgName: string }) =>
      request<AuthResponse>("/auth/register", json("POST", input)),
    logout: () => request<void>("/auth/logout", { method: "POST" }),
    logoutAll: () => request<void>("/auth/logout-all", { method: "POST" }),
    me: () => request<{ user: AuthUser; orgs: OrgSummary[] }>("/auth/me"),
    updateMe: (patch: { name?: string; sessionDays?: number }) => request<AuthUser>("/auth/me", json("PATCH", patch)),
    changePassword: (currentPassword: string, newPassword: string) =>
      request<void>("/auth/change-password", json("POST", { currentPassword, newPassword })),
    forgot: (email: string) => request<void>("/auth/forgot-password", json("POST", { email })),
    reset: (token: string, password: string) => request<void>("/auth/reset-password", json("POST", { token, password })),
    verifyEmail: (token: string) => request<void>("/auth/verify-email", json("POST", { token })),
    resendVerification: () => request<void>("/auth/resend-verification", { method: "POST" }),
  },
  invites: {
    preview: (token: string) => request<InvitePreview>(`/invites/${token}`),
    accept: (token: string, body: { name?: string; password?: string }) =>
      request<Partial<AuthResponse> & { orgs: OrgSummary[] }>(`/invites/${token}/accept`, json("POST", body)),
  },
  orgs: {
    mine: () => request<OrgSummary[]>("/orgs"),
    create: (name: string, slug?: string) => request<OrgSummary>("/orgs", json("POST", { name, slug })),
    current: () => request<OrgSummary>("/org"),
    update: (patch: { name?: string; slug?: string }) => request<OrgSummary>("/org", json("PATCH", patch)),
    security: (required: boolean) => request<{ required: boolean }>("/org/security", json("PATCH", { required })),
    remove: () => request<void>("/org", { method: "DELETE" }),
    members: () => request<Member[]>("/org/members"),
    setRole: (userId: string, role: OrgRole) => request<void>(`/org/members/${userId}`, json("PATCH", { role })),
    removeMember: (userId: string) => request<void>(`/org/members/${userId}`, { method: "DELETE" }),
    teams: () => request<Team[]>("/org/teams"),
    createTeam: (name: string, description = "", projectGrants: { projectId: string; role: ProjectRole }[] = []) => request<Team>("/org/teams", json("POST", { name, description, projectGrants })),
    updateTeam: (id: string, patch: { name?: string; description?: string }) => request<Team>(`/org/teams/${id}`, json("PATCH", patch)),
    deleteTeam: (id: string) => request<void>(`/org/teams/${id}`, { method: "DELETE" }),
    addTeamMember: (teamId: string, userId: string, role: "lead" | "member" = "member") =>
      request<void>(`/org/teams/${teamId}/members`, json("POST", { userId, role })),
    removeTeamMember: (teamId: string, userId: string) => request<void>(`/org/teams/${teamId}/members/${userId}`, { method: "DELETE" }),
    invites: () => request<Invite[]>("/org/invites"),
    invite: (email: string, role: OrgRole, teamIds: string[], projectIds: string[] = []) =>
      request<{ invite: Invite; url: string }>("/org/invites", json("POST", { email, role, teamIds, projectIds })),
    revokeInvite: (id: string) => request<void>(`/org/invites/${id}`, { method: "DELETE" }),
  },
  access: {
    setRevocation: (projectKey: string, userId: string, revoked: boolean) => request<ProjectAccessOverview>(`/projects/${projectKey}/revocations`, json("PATCH", { userId, revoked })),
    get: (projectKey: string) => request<ProjectAccessOverview>(`/projects/${projectKey}/access`),
    settings: (projectKey: string, patch: { visibility?: "org" | "private"; defaultRole?: ProjectRole }) =>
      request<ProjectAccessOverview>(`/projects/${projectKey}/access`, json("PATCH", patch)),
    grant: (projectKey: string, grant: { principalType: "user" | "team"; principalId: string; role: ProjectRole }) =>
      request<ProjectAccessOverview>(`/projects/${projectKey}/access`, json("POST", grant)),
    revoke: (projectKey: string, grantId: string) => request<ProjectAccessOverview>(`/projects/${projectKey}/access/${grantId}`, { method: "DELETE" }),
  },
  projects: {
    list: () => request<(ProjectWithStats & { access: ProjectAccessInfo })[]>("/projects"),
    get: (idOrKey: string) => request<ProjectWithAccess>(`/projects/${idOrKey}`),
    create: (input: ProjectCreate) => request<ProjectWithAccess>("/projects", json("POST", input)),
    update: (id: string, patch: ProjectUpdate) => request<ProjectWithAccess>(`/projects/${id}`, json("PATCH", patch)),
    remove: (id: string) => request<void>(`/projects/${id}`, { method: "DELETE" }),
    tree: (idOrKey: string) => request<WorkItemSummary[]>(`/projects/${idOrKey}/tree`),
  },
  sprints: {
    list: (project: string) => request<Sprint[]>(`/projects/${project}/sprints`),
    save: (project: string, input: SprintInput, id?: string) => request<Sprint>(`/projects/${project}/sprints${id ? `/${id}` : ""}`, json(id ? "PATCH" : "POST", input)),
    start: (project: string, id: string) => request<Sprint>(`/projects/${project}/sprints/${id}/start`, json("POST", {})),
    close: (project: string, id: string, destinationId: string | null) => request<Sprint>(`/projects/${project}/sprints/${id}/close`, json("POST", { destinationId })),
    assign: (project: string, id: string, sprintId: string | null) => request<{ sprintId: string | null }>(`/projects/${project}/sprints/items/${id}`, json("PATCH", { sprintId })),
  },
  items: {
    transferAccess: () => request<{ allowed: boolean }>("/items/transfer-access"),
    transfer: (id: string, input: { projectId: string; parentId: string | null }) => request<WorkItemSummary>(`/items/${id}/transfer`, json("POST", input)),
    get: (id: string) => request<WorkItemDetail>(`/items/${id}`),
    byKey: (key: string) => request<WorkItemDetail>(`/items/by-key/${key}`),
    create: (input: ItemCreate) => request<WorkItem>("/items", json("POST", input)),
    update: (id: string, patch: ItemUpdate) => request<WorkItem>(`/items/${id}`, json("PATCH", patch)),
    move: (id: string, move: ItemMove) => request<WorkItem>(`/items/${id}/move`, json("PATCH", move)),
    remove: (id: string) => request<void>(`/items/${id}`, { method: "DELETE" }),
    activity: (id: string) => request<Activity[]>(`/items/${id}/activity`),
    comments: (id: string) => request<Comment[]>(`/items/${id}/comments`),
    addComment: (id: string, body: string) => request<Comment>(`/items/${id}/comments`, json("POST", { body })),
  },
  comments: {
    update: (id: string, body: string) => request<Comment>(`/comments/${id}`, json("PATCH", { body })),
    remove: (id: string) => request<void>(`/comments/${id}`, { method: "DELETE" }),
  },
  search: (q: string) => request<SearchResult>(`/search?q=${encodeURIComponent(q)}`),
  agents: {
    skill: () => request<AgentSkill>("/agents/skill"),
    updateSkill: (input: { content: string | null; version: number }) => request<AgentSkill>("/agents/skill", json("PUT", input)),
    list: () => request<Agent[]>("/agents"),
    get: (id: string) => request<Agent>(`/agents/${id}`),
    create: (input: AgentCreate) => request<{ agent: Agent; key: CreatedApiKey }>("/agents", json("POST", input)),
    update: (id: string, patch: AgentUpdate) => request<Agent>(`/agents/${id}`, json("PATCH", patch)),
    remove: (id: string) => request<void>(`/agents/${id}`, { method: "DELETE" }),
    createKey: (id: string, input: { name: string; expiresInDays?: number }) => request<CreatedApiKey>(`/agents/${id}/keys`, json("POST", input)),
    revokeKey: (id: string, keyId: string) => request<ApiKeyInfo>(`/agents/${id}/keys/${keyId}`, { method: "DELETE" }),
    setGrant: (id: string, projectId: string, permissions: AgentPermission[]) =>
      request<Agent>(`/agents/${id}/grants`, json("PUT", { projectId, permissions })),
    activity: (id: string) =>
      request<
        {
          id: string;
          action: string;
          field: string | null;
          from: string | null;
          to: string | null;
          createdAt: string;
          item: { key: string; type: WorkItem["type"]; title: string; projectKey: string };
        }[]
      >(`/agents/${id}/activity`),
  },
  plugins: {
    list: () =>
      request<
        { id: string; name: string; includes: string[]; after: string; download: string; install: { bash: string; powershell: string } }[]
      >("/plugins"),
  },
  oauth: {
    client: (id: string, codeChallenge: string) =>
      request<{ id: string; name: string; redirectUris: string[]; linkUsed: boolean }>(`/oauth/clients/${id}?code_challenge=${encodeURIComponent(codeChallenge)}`),
    approve: (input: {
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      codeChallengeMethod?: string;
      state?: string;
      agentId?: string;
      newAgent?: { name: string; projectIds: string[]; globalMode?: boolean };
    }) => request<{ redirect: string; agentId: string | null }>("/oauth/authorize", json("POST", input)),
  },
  notifications: {
    list: (unread = false) => request<{ items: Notification[]; unread: number }>(`/notifications${unread ? "?unread=true" : ""}`),
    read: (id: string) => request<Notification>(`/notifications/${id}/read`, { method: "POST" }),
    readAll: () => request<void>("/notifications/read-all", { method: "POST" }),
  },
  docs: {
    spaces: () => request<Space[]>("/spaces"),
    space: (key: string) => request<Space>(`/spaces/${key}`),
    createSpace: (input: { name: string; key: string; description?: string; icon?: string; color?: string; projectId?: string | null }) =>
      request<Space>("/spaces", json("POST", input)),
    updateSpace: (key: string, patch: { name?: string; description?: string; icon?: string; color?: string }) =>
      request<Space>(`/spaces/${key}`, json("PATCH", patch)),
    deleteSpace: (key: string) => request<void>(`/spaces/${key}`, { method: "DELETE" }),
    tree: (spaceKey: string) => request<PageNode[]>(`/spaces/${spaceKey}/pages`),
    createPage: (spaceKey: string, input: { title: string; parentId?: string | null; contentHtml?: string }) =>
      request<PageDetail>(`/spaces/${spaceKey}/pages`, json("POST", input)),
    page: (id: string) => request<PageDetail>(`/pages/${id}`),
    updatePage: (id: string, input: { title?: string; contentHtml?: string; baseVersion: number }) =>
      request<PageDetail>(`/pages/${id}`, json("PATCH", input)),
    movePage: (id: string, input: { parentId: string | null; beforeId?: string | null }) =>
      request<PageNode[]>(`/pages/${id}/move`, json("POST", input)),
    deletePage: (id: string) => request<void>(`/pages/${id}`, { method: "DELETE" }),
    versions: (id: string) => request<PageVersionSummary[]>(`/pages/${id}/versions`),
    version: (id: string, v: number) => request<PageVersion>(`/pages/${id}/versions/${v}`),
    restore: (id: string, v: number) => request<PageDetail>(`/pages/${id}/versions/${v}/restore`, { method: "POST" }),
    search: (q: string) => request<DocSearchHit[]>(`/docs/search?q=${encodeURIComponent(q)}`),
    pagesForItem: (itemId: string) => request<LinkedPage[]>(`/items/${itemId}/pages`),
  },
  github: {
    connection: () => request<GitHubConnectionInfo>("/github/connection"),
    connect: (input: { token: string; apiUrl?: string; publicUrl?: string; pollSeconds?: number }) =>
      request<GitHubConnectionInfo>("/github/connection", json("PUT", input)),
    updateSettings: (patch: { publicUrl?: string; pollSeconds?: number }) =>
      request<GitHubConnectionInfo>("/github/connection", json("PATCH", patch)),
    disconnect: () => request<void>("/github/connection", { method: "DELETE" }),
    searchRepos: (q: string) => request<GitHubRepoOption[]>(`/github/repos?q=${encodeURIComponent(q)}`),
    project: (projectKey: string) => request<ProjectGitHub>(`/projects/${projectKey}/github`),
    linkRepo: (projectKey: string, fullName: string) => request<LinkedRepo>(`/projects/${projectKey}/github/repos`, json("POST", { fullName })),
    unlinkRepo: (projectKey: string, repoId: string) => request<void>(`/projects/${projectKey}/github/repos/${repoId}`, { method: "DELETE" }),
    registerWebhook: (projectKey: string, repoId: string) =>
      request<LinkedRepo>(`/projects/${projectKey}/github/repos/${repoId}/webhook`, { method: "POST" }),
    sync: (projectKey: string) =>
      request<{ repo: string; ok: boolean; error?: string }[]>(`/projects/${projectKey}/github/sync`, { method: "POST" }),
    saveAutomation: (projectKey: string, automation: GitAutomation) =>
      request<GitAutomation>(`/projects/${projectKey}/github/automation`, json("PUT", automation)),
    development: (itemId: string) => request<DevelopmentInfo>(`/items/${itemId}/development`),
    createBranch: (itemId: string, input: { repoId: string; name: string; from?: string }) =>
      request<DevelopmentInfo>(`/items/${itemId}/github/branch`, json("POST", input)),
  },
};
