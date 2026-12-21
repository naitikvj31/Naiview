/** The one thing we use from the Workers runtime; its full types clash with Node's. */
declare module 'cloudflare:workers' {
  export abstract class WorkerEntrypoint<Env> {
    protected env: Env;
    protected ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void; readonly props: unknown };
    constructor(ctx: unknown, env: Env);
  }
}
