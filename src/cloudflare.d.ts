/** The few Cloudflare types Mort uses. The full package redefines globals that Node's types also define. */
declare module 'cloudflare:workers' {
  export interface ExecutionContext {
    waitUntil(promise: Promise<unknown>): void;
  }
  export interface DurableObjectState extends ExecutionContext {
    storage: {
      sql: { exec(sql: string, ...values: (string | number | null)[]): { toArray(): Record<string, unknown>[] } };
      transactionSync<T>(fn: () => T): T;
    };
  }
  export interface Namespace {
    idFromName(name: string): object;
    get(id: object): { fetch(request: Request): Promise<Response> };
  }
  export class DurableObject {
    protected ctx: DurableObjectState;
    constructor(ctx: DurableObjectState, env: object);
  }
}
declare module 'cloudflare:node' {
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}
