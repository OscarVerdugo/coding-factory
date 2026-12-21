import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type {
  AnswerPermissionRequest,
  CommitRequest,
  DiffFileContent,
  GitSummary,
  PushRequest,
  QaChecklist,
  QaItemInput,
  QaResultRequest,
  QaRunResponse,
  QaState,
  RequestChangesRequest,
  UpdateDiff,
  UpdateMetrics,
  AddRepoRequest,
  ScanReposRequest,
  ScanReposResponse,
  ApiError,
  AddSkillRequest,
  Chat,
  CreateFromProposalRequest,
  ChatDetail,
  ChatTurn,
  ProjectSkill,
  SkillCandidates,
  SkillContent,
  StartChatRequest,
  ToggleSkillRequest,
  WriteSkillRequest,
  ClaudeCliStatus,
  CreateProjectRequest,
  CreateUpdateRequest,
  PatchUpdateRequest,
  Spec,
  Update,
  UpdateListItem,
  FsListResponse,
  Project,
  ProjectDetail,
  Repo,
  RepoStatus,
  Run,
  RunDetail,
  SpecDraftResponse,
  Settings,
  UpdateRepoRequest,
  UpdateSettingsRequest,
} from '@factory/shared';
import { firstValueFrom } from 'rxjs';

/** Typed client for the local server's REST API. */
@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);

  listProjects(): Promise<Project[]> {
    return firstValueFrom(this.http.get<Project[]>('/api/projects'));
  }

  getProject(id: number): Promise<ProjectDetail> {
    return firstValueFrom(this.http.get<ProjectDetail>(`/api/projects/${id}`));
  }

  createProject(body: CreateProjectRequest): Promise<Project> {
    return firstValueFrom(this.http.post<Project>('/api/projects', body));
  }

  renameProject(id: number, name: string): Promise<Project> {
    return firstValueFrom(this.http.patch<Project>(`/api/projects/${id}`, { name }));
  }

  deleteProject(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/projects/${id}`));
  }

  addRepo(projectId: number, body: AddRepoRequest): Promise<Repo> {
    return firstValueFrom(this.http.post<Repo>(`/api/projects/${projectId}/repos`, body));
  }

  /** Adds every git repo directly inside a folder. */
  scanRepos(projectId: number, body: ScanReposRequest): Promise<ScanReposResponse> {
    return firstValueFrom(
      this.http.post<ScanReposResponse>(`/api/projects/${projectId}/repos/scan`, body),
    );
  }

  removeRepo(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/repos/${id}`));
  }

  updateRepo(id: number, body: UpdateRepoRequest): Promise<Repo> {
    return firstValueFrom(this.http.patch<Repo>(`/api/repos/${id}`, body));
  }

  repoStatus(id: number): Promise<RepoStatus> {
    return firstValueFrom(this.http.get<RepoStatus>(`/api/repos/${id}/status`));
  }

  updateSettings(body: UpdateSettingsRequest): Promise<Settings> {
    return firstValueFrom(this.http.patch<Settings>('/api/settings', body));
  }

  listFolders(path?: string): Promise<FsListResponse> {
    const params: Record<string, string> = path === undefined ? {} : { path };
    return firstValueFrom(this.http.get<FsListResponse>('/api/fs/list', { params }));
  }

  claudeStatus(): Promise<ClaudeCliStatus> {
    return firstValueFrom(this.http.get<ClaudeCliStatus>('/api/system/claude'));
  }

  listUpdates(projectId: number): Promise<UpdateListItem[]> {
    return firstValueFrom(this.http.get<UpdateListItem[]>(`/api/projects/${projectId}/updates`));
  }

  createUpdate(projectId: number, body: CreateUpdateRequest): Promise<Update> {
    return firstValueFrom(this.http.post<Update>(`/api/projects/${projectId}/updates`, body));
  }

  listChats(projectId: number): Promise<Chat[]> {
    return firstValueFrom(this.http.get<Chat[]>(`/api/projects/${projectId}/chats`));
  }

  getChat(id: number): Promise<ChatDetail> {
    return firstValueFrom(this.http.get<ChatDetail>(`/api/chats/${id}`));
  }

  startChat(projectId: number, body: StartChatRequest): Promise<ChatDetail> {
    return firstValueFrom(this.http.post<ChatDetail>(`/api/projects/${projectId}/chats`, body));
  }

  sendChatMessage(id: number, text: string): Promise<ChatTurn> {
    return firstValueFrom(this.http.post<ChatTurn>(`/api/chats/${id}/messages`, { text }));
  }

  stopChat(id: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`/api/chats/${id}/stop`, {}));
  }

  deleteChat(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/chats/${id}`));
  }

  /** Creates the update that the agent suggested in a chat, touching these other repos too. */
  createFromChat(
    id: number,
    turnId: number,
    index: number,
    linkedRepoIds: readonly number[],
  ): Promise<Update> {
    const body: CreateFromProposalRequest = { linkedRepoIds: [...linkedRepoIds] };
    return firstValueFrom(
      this.http.post<Update>(`/api/chats/${id}/turns/${turnId}/proposals/${index}`, body),
    );
  }

  listSkills(projectId: number): Promise<ProjectSkill[]> {
    return firstValueFrom(this.http.get<ProjectSkill[]>(`/api/projects/${projectId}/skills`));
  }

  skillCandidates(projectId: number): Promise<SkillCandidates> {
    return firstValueFrom(
      this.http.get<SkillCandidates>(`/api/projects/${projectId}/skills/candidates`),
    );
  }

  getSkillCandidate(skill: string): Promise<SkillContent> {
    return firstValueFrom(
      this.http.get<SkillContent>('/api/skills/candidate', { params: { skill } }),
    );
  }

  /** Downloads Anthropic's public skills to this computer. */
  refreshSkillCatalog(): Promise<void> {
    return firstValueFrom(this.http.post<void>('/api/skills/catalog', {}));
  }

  addSkill(projectId: number, body: AddSkillRequest): Promise<ProjectSkill[]> {
    return firstValueFrom(
      this.http.post<ProjectSkill[]>(`/api/projects/${projectId}/skills/add`, body),
    );
  }

  getSkill(projectId: number, name: string, repoId?: number): Promise<SkillContent> {
    const params: Record<string, number> = repoId === undefined ? {} : { repoId };
    return firstValueFrom(
      this.http.get<SkillContent>(`/api/projects/${projectId}/skills/${encodeURIComponent(name)}`, {
        params,
      }),
    );
  }

  writeSkill(projectId: number, name: string, body: WriteSkillRequest): Promise<ProjectSkill[]> {
    return firstValueFrom(
      this.http.put<ProjectSkill[]>(`/api/projects/${projectId}/skills/${name}`, body),
    );
  }

  toggleSkill(projectId: number, name: string, body: ToggleSkillRequest): Promise<ProjectSkill[]> {
    return firstValueFrom(
      this.http.patch<ProjectSkill[]>(
        `/api/projects/${projectId}/skills/${encodeURIComponent(name)}`,
        body,
      ),
    );
  }

  removeSkill(projectId: number, name: string): Promise<ProjectSkill[]> {
    return firstValueFrom(
      this.http.delete<ProjectSkill[]>(`/api/projects/${projectId}/skills/${name}`),
    );
  }

  getUpdate(id: number): Promise<Update> {
    return firstValueFrom(this.http.get<Update>(`/api/updates/${id}`));
  }

  patchUpdate(id: number, body: PatchUpdateRequest): Promise<Update> {
    return firstValueFrom(this.http.patch<Update>(`/api/updates/${id}`, body));
  }

  startSpec(id: number): Promise<Update> {
    return firstValueFrom(this.http.post<Update>(`/api/updates/${id}/spec/start`, {}));
  }

  getSpec(id: number): Promise<Spec> {
    return firstValueFrom(this.http.get<Spec>(`/api/updates/${id}/spec`));
  }

  saveSpec(id: number, content: string): Promise<Spec> {
    return firstValueFrom(this.http.put<Spec>(`/api/updates/${id}/spec`, { content }));
  }

  approveSpec(id: number, hash: string): Promise<Update> {
    return firstValueFrom(this.http.post<Update>(`/api/updates/${id}/spec/approve`, { hash }));
  }

  discardUpdate(id: number): Promise<Update> {
    return firstValueFrom(this.http.post<Update>(`/api/updates/${id}/discard`, {}));
  }

  draftSpec(updateId: number, reply?: string): Promise<SpecDraftResponse> {
    return firstValueFrom(
      this.http.post<SpecDraftResponse>(
        `/api/updates/${updateId}/spec/draft`,
        reply === undefined ? {} : { reply },
      ),
    );
  }

  /** Continues an unfinished implementation, unless `fresh` asks for a new session. */
  startRun(updateId: number, fresh: boolean): Promise<Run> {
    return firstValueFrom(this.http.post<Run>(`/api/updates/${updateId}/run`, { fresh }));
  }

  listRuns(updateId: number): Promise<Run[]> {
    return firstValueFrom(this.http.get<Run[]>(`/api/updates/${updateId}/runs`));
  }

  getRun(updateId: number, runId: number): Promise<RunDetail> {
    return firstValueFrom(this.http.get<RunDetail>(`/api/updates/${updateId}/runs/${runId}`));
  }

  sendRunMessage(updateId: number, runId: number, text: string): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`/api/updates/${updateId}/runs/${runId}/message`, { text }),
    );
  }

  interruptRun(updateId: number, runId: number): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`/api/updates/${updateId}/runs/${runId}/interrupt`, {}),
    );
  }

  /** `repoId`: a linked repo of the update (ADR 0011). Undefined = the main repo. */
  getDiff(updateId: number, repoId?: number): Promise<UpdateDiff> {
    return firstValueFrom(
      this.http.get<UpdateDiff>(`/api/updates/${updateId}/diff`, { params: repoParams(repoId) }),
    );
  }

  getDiffFile(updateId: number, path: string, repoId?: number): Promise<DiffFileContent> {
    return firstValueFrom(
      this.http.get<DiffFileContent>(`/api/updates/${updateId}/diff/file`, {
        params: { path, ...repoParams(repoId) },
      }),
    );
  }

  getGitSummary(updateId: number, repoId?: number): Promise<GitSummary> {
    return firstValueFrom(
      this.http.get<GitSummary>(`/api/updates/${updateId}/git`, { params: repoParams(repoId) }),
    );
  }

  commit(updateId: number, message: string): Promise<Update> {
    return firstValueFrom(
      this.http.post<Update>(`/api/updates/${updateId}/commit`, {
        message,
      } satisfies CommitRequest),
    );
  }

  approveCode(updateId: number): Promise<Update> {
    return firstValueFrom(this.http.post<Update>(`/api/updates/${updateId}/review/approve`, {}));
  }

  requestChanges(updateId: number, comment: string): Promise<Run> {
    return firstValueFrom(
      this.http.post<Run>(`/api/updates/${updateId}/review/request-changes`, {
        comment,
      } satisfies RequestChangesRequest),
    );
  }

  push(updateId: number, target: PushRequest['target'], repoId?: number): Promise<GitSummary> {
    const body: PushRequest = repoId === undefined ? { target } : { target, repoId };
    return firstValueFrom(this.http.post<GitSummary>(`/api/updates/${updateId}/push`, body));
  }

  merge(updateId: number): Promise<Update> {
    return firstValueFrom(this.http.post<Update>(`/api/updates/${updateId}/merge`, {}));
  }

  getMetrics(updateId: number): Promise<UpdateMetrics> {
    return firstValueFrom(this.http.get<UpdateMetrics>(`/api/updates/${updateId}/metrics`));
  }

  getQa(updateId: number): Promise<QaChecklist> {
    return firstValueFrom(this.http.get<QaChecklist>(`/api/updates/${updateId}/qa`));
  }

  addQaItem(updateId: number, item: QaItemInput): Promise<QaState> {
    return firstValueFrom(this.http.post<QaState>(`/api/updates/${updateId}/qa/items`, item));
  }

  editQaItem(updateId: number, itemId: number, item: QaItemInput): Promise<QaState> {
    return firstValueFrom(
      this.http.put<QaState>(`/api/updates/${updateId}/qa/items/${itemId}`, item),
    );
  }

  deleteQaItem(updateId: number, itemId: number): Promise<QaState> {
    return firstValueFrom(this.http.delete<QaState>(`/api/updates/${updateId}/qa/items/${itemId}`));
  }

  setQaResult(updateId: number, itemId: number, body: QaResultRequest): Promise<QaState> {
    return firstValueFrom(
      this.http.post<QaState>(`/api/updates/${updateId}/qa/items/${itemId}/result`, body),
    );
  }

  completeQa(updateId: number): Promise<QaState> {
    return firstValueFrom(this.http.post<QaState>(`/api/updates/${updateId}/qa/complete`, {}));
  }

  generateQa(updateId: number): Promise<QaRunResponse> {
    return firstValueFrom(
      this.http.post<QaRunResponse>(`/api/updates/${updateId}/qa/generate`, {}),
    );
  }

  sendQaFailures(updateId: number): Promise<QaRunResponse> {
    return firstValueFrom(
      this.http.post<QaRunResponse>(`/api/updates/${updateId}/qa/send-failures`, {}),
    );
  }

  answerPermission(
    updateId: number,
    runId: number,
    requestId: string,
    body: AnswerPermissionRequest,
  ): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(
        `/api/updates/${updateId}/runs/${runId}/permissions/${encodeURIComponent(requestId)}`,
        body,
      ),
    );
  }

  stopRun(updateId: number, runId: number): Promise<void> {
    return firstValueFrom(this.http.post<void>(`/api/updates/${updateId}/runs/${runId}/stop`, {}));
  }
}

/** The request got no answer from the server itself: it is down or restarting behind the dev proxy. */
export function isServerAway(error: unknown): boolean {
  return error instanceof HttpErrorResponse && [0, 502, 503, 504].includes(error.status);
}

/** A message to show the user for a failed API call. */
export function errorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as Partial<ApiError> | null;
    if (body && typeof body.message === 'string') return body.message;
    if (isServerAway(error)) return 'Server not reachable';
    return `Request failed (${error.status})`;
  }
  return error instanceof Error ? error.message : 'Unexpected error';
}

/** Query of the diff and git routes: no `repoId` for the main repo. */
function repoParams(repoId: number | undefined): Record<string, string> {
  return repoId === undefined ? {} : { repoId: String(repoId) };
}
