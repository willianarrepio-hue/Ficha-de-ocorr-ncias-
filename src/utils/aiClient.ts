export interface AiFetchResult<T = any> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  timedOut?: boolean;
  staticHost?: boolean;
}

export function isStaticPagesMode(): boolean {
  if (import.meta.env.VITE_STATIC_PAGES === 'true') return true;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    return true;
  }
  return false;
}

export async function postAiWithTimeout<T = any>(
  endpoint: string,
  payload: unknown,
  timeoutMs = 12000
): Promise<AiFetchResult<T>> {
  if (isStaticPagesMode()) {
    return {
      ok: false,
      status: 503,
      staticHost: true,
      error:
        'IA via servidor indisponível nesta hospedagem estática (GitHub Pages). Utilizando processamento local.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    let data: any = null;
    if (contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const isStatic404 =
        (response.status === 404 || response.status === 405) &&
        !contentType.includes('application/json');

      return {
        ok: false,
        status: response.status,
        data,
        staticHost: isStatic404,
        error: isStatic404
          ? 'Servidor de IA não disponível nesta hospedagem estática. Utilizando processamento local.'
          : data?.error || `Falha na requisição (${response.status}).`,
      };
    }

    return {
      ok: true,
      status: response.status,
      data: data as T,
    };
  } catch (err: any) {
    const timedOut = err?.name === 'AbortError';
    return {
      ok: false,
      status: timedOut ? 408 : 0,
      timedOut,
      error: timedOut
        ? 'O servidor de IA demorou mais de 12 segundos para responder.'
        : err?.message || 'Sem conexão com o servidor.',
    };
  } finally {
    clearTimeout(timer);
  }
}
