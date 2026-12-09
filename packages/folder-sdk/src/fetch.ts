// fetch, failing with why it couldn't reach the server. Node's fetch says
// only "fetch failed", with what went wrong - a lookup, a refused
// connection, a timeout, one for each address tried - in its cause; a
// browser's says nothing more, so neither does this. An abort is left as it
// is.
export async function reach(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new Error(`couldn't reach ${new URL(url).host}: ${fetchFailure(error)}`, { cause: error });
  }
}

export function fetchFailure(error: unknown): string {
  const describe = (each: unknown): string => {
    if (each instanceof AggregateError && each.errors.length) return each.errors.map(describe).join('; ');
    if (!(each instanceof Error)) return String(each);
    const { code } = each as { code?: unknown };
    return typeof code === 'string' && !each.message.includes(code) ? `${code} ${each.message}` : each.message;
  };
  const cause = error instanceof Error ? error.cause : undefined;
  return describe(cause ?? error);
}
