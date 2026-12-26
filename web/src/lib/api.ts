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

async function requestJSON<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    manageToken?: string;
    participantToken?: string;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.manageToken) {
    headers["X-Manage-Token"] = options.manageToken;
  }
  if (options.participantToken) {
    headers["X-Participant-Token"] = options.participantToken;
  }

  const resp = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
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

  if (resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

export type GanttBoard = components["schemas"]["GanttBoard"];
export type UpdateGanttBoardRequest = components["schemas"]["UpdateGanttBoardRequest"];
const boardsPath = "/api/v1/gantt/boards";
const boardPath = (code: string) => `${boardsPath}/${encodeURIComponent(code)}`;

export const ganttApi = {
  create(body: components["schemas"]["CreateGanttBoardRequest"]) {
    return requestJSON<components["schemas"]["CreateGanttBoardResponse"]>(boardsPath, {
      method: "POST", body,
    });
  },
  get(code: string, manageToken: string) {
    return requestJSON<GanttBoard>(boardPath(code), { manageToken });
  },
  unlock(code: string, body: components["schemas"]["UnlockGanttBoardRequest"]) {
    return requestJSON<GanttBoard>(`${boardPath(code)}/session`, { method: "POST", body });
  },
  leave(code: string) {
    return requestJSON<void>(`${boardPath(code)}/session`, { method: "DELETE" });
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
