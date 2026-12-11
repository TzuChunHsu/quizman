/** Test stand-in for `cloudflare:workers`: just enough of DurableObject for the CMS container class. */
export class DurableObject<Env = unknown> {
  constructor(
    protected ctx: DurableObjectState,
    protected env: Env,
  ) {}
}
