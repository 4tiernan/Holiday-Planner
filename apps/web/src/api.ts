export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export const api = <T = void>(method: string, path: string, body?: unknown, signal?: AbortSignal) =>
  request<T>(method, path, body === undefined ? { signal } : { signal, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

const offline = () => new ApiError(0, 'offline', "Can't reach the server. Check your connection and try again");

async function request<T>(method: string, path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...init });
  } catch {
    throw offline();
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => {
    if (res.ok) throw offline(); // cut off part-way
    return {};
  });
  // Errors without our own error code come from Cloudflare or the tunnel: the app itself is unreachable.
  if (res.status >= 502 && !data.error) throw offline();
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'Something went wrong', data.fields);
  return data as T;
}

export async function upload<T>(method: string, path: string, file: Blob): Promise<T> {
  // Sent as plain bytes: the server decides what the file is from its content.
  return request<T>(method, path, { body: file, headers: { 'content-type': 'application/octet-stream' } });
}
