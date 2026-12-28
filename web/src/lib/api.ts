import type { components } from "./api-schema.d.ts";

export type DrawCandidate = components["schemas"]["DrawCandidate"];
export type DrawRoundResult = components["schemas"]["DrawRoundResult"];
export type DrawRound = components["schemas"]["DrawRound"];
export type DrawRoom = components["schemas"]["DrawRoom"];
export type CreateDrawRoomRequest = components["schemas"]["CreateDrawRoomRequest"];
export type CreateDrawRoomResponse = components["schemas"]["CreateDrawRoomResponse"];
export type UpdateDrawRoomRequest = components["schemas"]["UpdateDrawRoomRequest"];
export type AddCandidatesResponse = components["schemas"]["AddCandidatesResponse"];
export type ExecuteDrawRoundRequest = components["schemas"]["ExecuteDrawRoundRequest"];
export type ExecuteDrawRoundResponse = components["schemas"]["ExecuteDrawRoundResponse"];

export type AvailabilityEntry = components["schemas"]["AvailabilityEntry"];
export type ScheduleParticipant = components["schemas"]["ScheduleParticipant"];
export type RecommendedWindow = components["schemas"]["RecommendedWindow"];
export type FinalizedSlot = components["schemas"]["FinalizedSlot"];
export type SchedulePoll = components["schemas"]["SchedulePoll"];
export type CreateSchedulePollRequest = components["schemas"]["CreateSchedulePollRequest"];
export type CreateSchedulePollResponse = components["schemas"]["CreateSchedulePollResponse"];
export type UpdateSchedulePollRequest = components["schemas"]["UpdateSchedulePollRequest"];
export type UpsertScheduleResponseRequest = components["schemas"]["UpsertScheduleResponseRequest"];
export type UpsertScheduleResponseResult = components["schemas"]["UpsertScheduleResponseResult"];

type ErrorResponsePayload = components["schemas"]["ErrorResponse"];

export class ApiError extends Error {
  status: number;
  code: string;
  requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export async function requestJSON<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    manageToken?: string;
    participantToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  const { body } = options;
  if (body !== undefined && !(body instanceof Blob)) {
    headers["Content-Type"] = "application/json";
  }
  if (options.manageToken) {
    headers["X-Manage-Token"] = options.manageToken;
  }
  if (options.participantToken) {
    headers["X-Participant-Token"] = options.participantToken;
  }

  const resp = await fetch(url, {
    signal: options.signal,
    method: options.method ?? "GET",
    headers,
    body: body instanceof Blob ? body : JSON.stringify(body),
  });

  if (!resp.ok) {
    let payload: ErrorResponsePayload | null = null;
    try {
      payload = (await resp.json()) as ErrorResponsePayload;
    } catch {
      payload = null;
    }
    if (payload?.error) {
      throw new ApiError(
        resp.status,
        payload.error.code,
        payload.error.message,
        payload.requestId,
      );
    }
    throw new ApiError(resp.status, "HTTP_ERROR", `请求失败 (${resp.status})`);
  }

  if (resp.status === 202 || resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

export type ToolId = components["schemas"]["ToolId"];
export type AccessMode = components["schemas"]["AccessMode"];
export type AccessInfo = components["schemas"]["AccessInfo"];
export type AccessChange = components["schemas"]["AccessChange"];
export type CreateAccess = components["schemas"]["CreateAccess"];
export type WorkspaceStatus = components["schemas"]["WorkspaceStatus"];
export type WorkspaceItem = components["schemas"]["WorkspaceItem"];

export const ACCESS_LABELS: Record<AccessMode, string> = {
  private: "仅自己", link: "持有链接", password: "需要口令",
};

const workspacePath = "/api/v1/workspace/session";
export const workspaceApi = {
  status: () => requestJSON<WorkspaceStatus>(workspacePath),
  unlock: (passphrase: string) => requestJSON<WorkspaceStatus>(workspacePath, {
    method: "POST", body: { passphrase },
  }),
  lock: () => requestJSON<void>(workspacePath, { method: "DELETE" }),
  items: () => requestJSON<WorkspaceItem[]>("/api/v1/workspace/items"),
  counts: () => requestJSON<{ pendingMessages: number; pendingSubmissions: number }>("/api/v1/workspace/counts"),
};

export type NoteState = components["schemas"]["NoteState"];
export type NoteFont = components["schemas"]["NoteFont"];
export type NoteDocument = components["schemas"]["NoteDocument"];
export type NoteNode = components["schemas"]["NoteNode"];
export type NoteMark = components["schemas"]["NoteMark"];
export type NoteImage = components["schemas"]["NoteImage"];
export type NoteDraft = components["schemas"]["NoteDraft"];
export type CreateNoteRequest = components["schemas"]["CreateNoteRequest"];
export type NotePreview = components["schemas"]["NotePreview"];
export type WorkspaceNote = components["schemas"]["WorkspaceNote"];
export type NoteFeed = components["schemas"]["NoteFeed"];
export type PublishedNote = components["schemas"]["PublishedNote"];
export type SubmissionStatus = components["schemas"]["SubmissionStatus"];
export type SubmissionNoteState = components["schemas"]["SubmissionNoteState"];
export type NewSubmission = components["schemas"]["NewSubmission"];
export type WorkspaceSubmission = components["schemas"]["WorkspaceSubmission"];
export type SubmissionInbox = components["schemas"]["SubmissionInbox"];
export type AcceptSubmission = components["schemas"]["AcceptSubmission"];

const drafts = "/api/v1/workspace/notes";
const draftPath = (code: string) => `${drafts}/${encodeURIComponent(code)}`;
const submissionsPath = "/api/v1/workspace/submissions";

export const notesApi = {
  feed: () => requestJSON<NoteFeed>("/api/v1/notes"),
  published: (code: string) => requestJSON<PublishedNote>(`/api/v1/notes/${encodeURIComponent(code)}`),
  list: () => requestJSON<WorkspaceNote[]>(drafts),
  draft: (code: string) => requestJSON<NoteDraft>(draftPath(code)),
  uploadImage: (file: File) => requestJSON<NoteImage>("/api/v1/workspace/note-images", { method: "POST", body: file }),
  create: (body: CreateNoteRequest) => requestJSON<NoteDraft>(drafts, { method: "POST", body }),
  preview: (body: CreateNoteRequest) => requestJSON<NotePreview>(`${drafts}/preview`, { method: "POST", body }),
  setHome: (code: string, body: components["schemas"]["SetHomeNoteRequest"]) =>
    requestJSON<void>(`${draftPath(code)}/home`, { method: "PUT", body }),
  save: (code: string, body: components["schemas"]["SaveNoteRequest"]) =>
    requestJSON<NoteDraft>(draftPath(code), { method: "PUT", body }),
  publish: (code: string, revision: number) => requestJSON<NoteDraft>(`${draftPath(code)}/publish`, {
    method: "POST", body: { revision },
  }),
  withdraw: (code: string, revision: number) => requestJSON<NoteDraft>(`${draftPath(code)}/withdraw`, {
    method: "POST", body: { revision },
  }),
  remove: (code: string, revision: number) => requestJSON<void>(draftPath(code), {
    method: "DELETE", body: { revision },
  }),
};

export const submissionsApi = {
  submit: (body: NewSubmission) => requestJSON<void>("/api/v1/submissions", { method: "POST", body }),
  inbox: (status: SubmissionStatus, before?: number) => requestJSON<SubmissionInbox>(
    `${submissionsPath}?status=${status}` + (before === undefined ? "" : `&before=${before}`),
  ),
  accept: (id: number, body: AcceptSubmission) => requestJSON<NoteDraft>(`${submissionsPath}/${id}/accept`, {
    method: "POST", body,
  }),
  archive: (id: number, revision: number) => requestJSON<void>(`${submissionsPath}/${id}`, {
    method: "PUT", body: { status: "archived", revision },
  }),
  remove: (id: number, revision: number) => requestJSON<void>(`${submissionsPath}/${id}`, {
    method: "DELETE", body: { revision },
  }),
};

export type MessageStatus = components["schemas"]["MessageStatus"];
export type NewMessage = components["schemas"]["NewMessage"];
export type PublicMessage = components["schemas"]["PublicMessage"];
export type InboxMessage = components["schemas"]["InboxMessage"];
export type MessageThread = components["schemas"]["MessageThread"];
export type MessageInbox = components["schemas"]["MessageInbox"];
export type ModerateMessage = components["schemas"]["ModerateMessage"];
export type CommentSettings = components["schemas"]["CommentSettings"];

const threadPath = (code?: string) => code === undefined ? "/api/v1/guestbook" : `/api/v1/notes/${encodeURIComponent(code)}/comments`;
const inboxPath = "/api/v1/workspace/messages";
export const messagesApi = {
  thread: (code?: string, before?: number) => requestJSON<MessageThread>(
    threadPath(code) + (before === undefined ? "" : `?before=${before}`),
  ),
  submit: (body: NewMessage, code?: string) => requestJSON<void>(threadPath(code), { method: "POST", body }),
  inbox: (status: MessageStatus, before?: number) => requestJSON<MessageInbox>(
    `${inboxPath}?status=${status}` + (before === undefined ? "" : `&before=${before}`),
  ),
  moderate: (id: number, body: ModerateMessage) => requestJSON<void>(`${inboxPath}/${id}`, { method: "PUT", body }),
  remove: (id: number, revision: number) => requestJSON<void>(`${inboxPath}/${id}`, { method: "DELETE", body: { revision } }),
  settings: (code: string) => requestJSON<CommentSettings>(`${draftPath(code)}/comments`),
  setSettings: (code: string, body: CommentSettings) => requestJSON<CommentSettings>(`${draftPath(code)}/comments`, { method: "PUT", body }),
};

const collections: Record<ToolId, string> = { draw: "rooms", schedule: "polls", gantt: "boards" };
export function projectApi(tool: ToolId, code: string) {
  const path = `/api/v1/${tool}/${collections[tool]}/${encodeURIComponent(code)}`;
  return {
    get: (manageToken: string) => requestJSON<AccessInfo>(`${path}/access`, { manageToken }),
    unlock: (passphrase: string) => requestJSON<AccessInfo>(`${path}/session`, {
      method: "POST", body: { passphrase },
    }),
    leave: () => requestJSON<void>(`${path}/session`, { method: "DELETE" }),
    update: (manageToken: string, body: AccessChange) => requestJSON<AccessInfo>(`${path}/access`, {
      method: "PATCH", manageToken, body,
    }),
    claim: (manageToken: string, version: number) => requestJSON<AccessInfo>(`${path}/claim`, {
      method: "POST", manageToken, body: { version },
    }),
    issue: (version: number) => requestJSON<components["schemas"]["ManagementLink"]>(`${path}/management-link`, {
      method: "POST", body: { version },
    }),
    revoke: (version: number) => requestJSON<AccessInfo>(`${path}/management-link`, {
      method: "DELETE", body: { version },
    }),
  };
}

export type GanttBoard = components["schemas"]["GanttBoard"];
export type GanttSummary = components["schemas"]["GanttSummary"];
export type UpdateGanttBoardRequest = components["schemas"]["UpdateGanttBoardRequest"];
const boardsPath = "/api/v1/gantt/boards";
const boardPath = (code: string) => `${boardsPath}/${encodeURIComponent(code)}`;

export const ganttApi = {
  list: () => requestJSON<GanttSummary[]>("/api/v1/workspace/gantt"),
  summary: (code: string, manageToken: string) =>
    requestJSON<GanttSummary>(`${boardPath(code)}/summary`, { manageToken }),
  remove: (code: string, manageToken: string, body: components["schemas"]["DeleteGanttBoardRequest"]) =>
    requestJSON<void>(boardPath(code), { method: "DELETE", manageToken, body }),
  create(body: components["schemas"]["CreateGanttBoardRequest"]) {
    return requestJSON<components["schemas"]["CreateGanttBoardResponse"]>(boardsPath, {
      method: "POST", body,
    });
  },
  get(code: string, manageToken: string) {
    return requestJSON<GanttBoard>(boardPath(code), { manageToken });
  },
  update(code: string, manageToken: string, body: UpdateGanttBoardRequest) {
    return requestJSON<GanttBoard>(boardPath(code), { method: "PATCH", manageToken, body });
  },
  events(code: string) {
    return `${boardPath(code)}/events`;
  },
};

export const drawApi = {
  createRoom(body: CreateDrawRoomRequest) {
    return requestJSON<CreateDrawRoomResponse>("/api/v1/draw/rooms", {
      method: "POST",
      body,
    });
  },
  getRoom(code: string, manageToken?: string) {
    return requestJSON<DrawRoom>(`/api/v1/draw/rooms/${encodeURIComponent(code)}`, {
      manageToken,
    });
  },
  updateRoom(code: string, manageToken: string, body: UpdateDrawRoomRequest) {
    return requestJSON<DrawRoom>(`/api/v1/draw/rooms/${encodeURIComponent(code)}`, {
      method: "PATCH",
      manageToken,
      body,
    });
  },
  addCandidates(code: string, names: string[], manageToken?: string) {
    return requestJSON<AddCandidatesResponse>(
      `/api/v1/draw/rooms/${encodeURIComponent(code)}/candidates`,
      {
        method: "POST",
        manageToken,
        body: { names },
      },
    );
  },
  deleteCandidate(code: string, candidateId: number, manageToken: string) {
    return requestJSON<DrawRoom>(
      `/api/v1/draw/rooms/${encodeURIComponent(code)}/candidates/${candidateId}`,
      {
        method: "DELETE",
        manageToken,
      },
    );
  },
  executeRound(code: string, manageToken: string, body: ExecuteDrawRoundRequest) {
    return requestJSON<ExecuteDrawRoundResponse>(
      `/api/v1/draw/rooms/${encodeURIComponent(code)}/rounds`,
      {
        method: "POST",
        manageToken,
        body,
      },
    );
  },
  resetPool(code: string, manageToken: string) {
    return requestJSON<DrawRoom>(
      `/api/v1/draw/rooms/${encodeURIComponent(code)}/reset-pool`,
      {
        method: "POST",
        manageToken,
      },
    );
  },
};

export const scheduleApi = {
  createPoll(body: CreateSchedulePollRequest) {
    return requestJSON<CreateSchedulePollResponse>("/api/v1/schedule/polls", {
      method: "POST",
      body,
    });
  },
  getPoll(code: string, manageToken?: string, participantToken?: string) {
    return requestJSON<SchedulePoll>(`/api/v1/schedule/polls/${encodeURIComponent(code)}`, {
      manageToken,
      participantToken,
    });
  },
  upsertResponse(
    code: string,
    body: UpsertScheduleResponseRequest,
    participantToken?: string,
    manageToken?: string,
  ) {
    return requestJSON<UpsertScheduleResponseResult>(
      `/api/v1/schedule/polls/${encodeURIComponent(code)}/responses`,
      {
        method: "PUT",
        participantToken,
        manageToken,
        body,
      },
    );
  },
  deleteParticipant(
    code: string,
    participantId: number,
    manageToken?: string,
    participantToken?: string,
  ) {
    return requestJSON<SchedulePoll>(
      `/api/v1/schedule/polls/${encodeURIComponent(code)}/participants/${participantId}`,
      {
        method: "DELETE",
        manageToken,
        participantToken,
      },
    );
  },
  updatePoll(code: string, manageToken: string, body: UpdateSchedulePollRequest) {
    return requestJSON<SchedulePoll>(`/api/v1/schedule/polls/${encodeURIComponent(code)}`, {
      method: "PATCH",
      manageToken,
      body,
    });
  },
  icsUrl(code: string) {
    return `/api/v1/schedule/polls/${encodeURIComponent(code)}/calendar.ics`;
  },
};
