import type {
  ApiError,
  CreateGameBody,
  GameDetail,
  GameSummary,
  PostActionsBody,
  PostActionsResponse,
} from '@firstfall/protocol';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

/** Thrown for any non-2xx response. status 0 means the server could not be reached. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: Partial<ApiError> & { message?: string },
  ) {
    super(body.error ?? body.message ?? `Request failed (${status})`);
  }

  get isNetworkError(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, { error: 'Server unreachable.' });
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) throw new ApiRequestError(res.status, (data ?? {}) as ApiError);
  return data as T;
}

export const api = {
  me: () => request<{ user: SessionUser }>('GET', '/api/me').then((r) => r.user),
  signUp: (name: string, email: string, password: string) =>
    request<unknown>('POST', '/api/auth/sign-up/email', { name, email, password }),
  signIn: (email: string, password: string) =>
    request<unknown>('POST', '/api/auth/sign-in/email', { email, password }),
  signOut: () => request<unknown>('POST', '/api/auth/sign-out', {}),

  listGames: () => request<{ games: GameSummary[] }>('GET', '/api/games').then((r) => r.games),
  createGame: (body: CreateGameBody) => request<GameDetail>('POST', '/api/games', body),
  getGame: (id: string) => request<GameDetail>('GET', `/api/games/${id}`),
  deleteGame: (id: string) => request<void>('DELETE', `/api/games/${id}`),
  postActions: (id: string, body: PostActionsBody) =>
    request<PostActionsResponse>('POST', `/api/games/${id}/actions`, body),
};
