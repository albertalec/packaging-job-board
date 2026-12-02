import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function curlWorkday(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ ok: boolean; status: number; text: string }> {
  const method = init.method ?? "GET";
  const args = ["-sS", "-X", method, url];
  for (const [key, value] of Object.entries(init.headers ?? {})) {
    args.push("-H", `${key}: ${value}`);
  }
  if (init.body) args.push("-d", init.body);
  try {
    const { stdout } = await execFileAsync("curl", args);
    return { ok: true, status: 200, text: stdout };
  } catch {
    return { ok: false, status: 500, text: "" };
  }
}

/**
 * Some Workday tenants reject Node fetch with HTTP 500 but accept curl.
 * Also retries 429 rate limits with exponential backoff.
 */
export async function workdayFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<{ ok: boolean; status: number; text: string }> {
  const method = init.method ?? "GET";
  const maxAttempts = 5;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetch(url, {
      method,
      headers: init.headers,
      body: init.body,
    });
    const text = await res.text();

    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.max(retryAfter * 1000, 5_000)
        : Math.min(30_000, 5_000 * 2 ** attempt);
      await sleep(waitMs);
      continue;
    }

    if (res.ok) {
      return { ok: true, status: res.status, text };
    }

    if (res.status === 500) {
      return curlWorkday(url, init);
    }

    return { ok: false, status: res.status, text };
  }

  return { ok: false, status: 429, text: "" };
}
