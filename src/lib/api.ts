/** Same-origin JSON call used by the browser. */
export async function api(path: string, method: "POST" | "PUT" | "DELETE", body: object): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  try {
    const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return { ok: true };
    const data = await response.json().catch(() => ({}));
    return { ok: false, status: response.status, error: data.error ?? "Request failed" };
  } catch {
    return { ok: false, status: 0, error: "Could not reach the server" };
  }
}
