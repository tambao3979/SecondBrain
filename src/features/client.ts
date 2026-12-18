export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string,
    public extra: Record<string, unknown>,
  ) {
    super(message);
  }
}
export async function api<T = unknown>(
  path: string,
  body?: object,
  method = body ? "POST" : "GET",
): Promise<T> {
  let res: Response;
  const workspace =
    document.querySelector<HTMLElement>("[data-workspace]")?.dataset.workspace;
  const headers = new Headers();
  if (workspace) headers.set("X-Workspace", workspace);
  if (body && !(body instanceof FormData))
    headers.set("Content-Type", "application/json");
  try {
    res = await fetch("/api/" + path, {
      method,
      cache: "no-store",
      headers,
      body:
        body instanceof FormData
          ? body
          : body
            ? JSON.stringify(body)
            : undefined,
    });
  } catch {
    throw new ApiError(
      0,
      "Không kết nối được. Vui lòng thử lại.",
      "offline",
      {},
    );
  }
  if (res.status === 401) window.location.reload();
  const result = await res.json().catch(() => null);
  if (!res.ok || !result)
    throw new ApiError(
      res.status,
      result?.message || "Không thể xử lý. Vui lòng thử lại.",
      result?.code || "invalid",
      result?.extra ?? {},
    );
  return result as T;
}
export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Đã xảy ra lỗi.";
