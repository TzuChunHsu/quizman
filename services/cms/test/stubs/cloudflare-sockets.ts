// workerd's `cloudflare:sockets` is not available under Node; tests pass their own connect().
export function connect(): never {
  throw new Error('cloudflare:sockets is not available in tests');
}
