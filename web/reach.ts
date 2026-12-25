/** False if nobody answers, or only something in between that does not reach the server either. The browser only knows about its own network, so the server is asked as well. */
export async function reachable(): Promise<boolean> {
  if (!navigator.onLine) return false
  const r = await fetch("/healthz", { cache: "no-store", signal: AbortSignal.timeout(5000) }).catch(() => null)
  return !!r && ![502, 503, 504].includes(r.status)
}
