// Test helpers: a scripted Jira transport and a fake clock. Only imported by
// *.test.ts files, never by src/index.ts, so it is not bundled into the function.
import type { Route } from '@forge/api';
import type { Clock, HttpMethod, Transport, TransportResponse } from '../resolvers/jira';

export interface RecordedRequest {
  method: HttpMethod;
  path: string;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

type Responder = FakeResponse | ((req: RecordedRequest) => FakeResponse | Promise<FakeResponse>);

interface Rule {
  method: HttpMethod;
  pattern: RegExp;
  responders: Responder[];
}

export function response(status: number, body?: unknown, headers: Record<string, string> = {}): TransportResponse {
  const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    headers: { get: (name: string) => lower[name.toLowerCase()] ?? null },
    text: async () => text,
  };
}

/**
 * Scripted transport. `on(method, pattern, ...responders)` registers answers;
 * when several responders are given they are used in order and the last one
 * repeats. Unmatched requests answer 599 so tests fail loudly.
 */
export class FakeJira {
  readonly requests: RecordedRequest[] = [];
  private readonly rules: Rule[] = [];

  on(method: HttpMethod, pattern: RegExp, ...responders: Responder[]): this {
    this.rules.push({ method, pattern, responders });
    return this;
  }

  readonly transport: Transport = async (method, path: Route, body) => {
    const req: RecordedRequest = { method, path: path.value, body: body === undefined ? undefined : JSON.parse(body) };
    this.requests.push(req);
    const rule = this.rules.find((r) => r.method === method && r.pattern.test(req.path));
    if (!rule) return response(599, { errorMessages: [`No fake for ${method} ${req.path}`] });
    const responder = rule.responders.length > 1 ? rule.responders.shift()! : rule.responders[0];
    const r = typeof responder === 'function' ? await responder(req) : responder;
    return response(r.status ?? 200, r.body, r.headers);
  };

  paths(method?: HttpMethod): string[] {
    return this.requests.filter((r) => !method || r.method === method).map((r) => r.path);
  }
}

/** Clock whose sleep advances time instantly; random() is fixed at 0 (no jitter). */
export class FakeClock implements Clock {
  current = 1_000_000;
  readonly sleeps: number[] = [];
  now = (): number => this.current;
  sleep = async (ms: number): Promise<void> => {
    this.sleeps.push(ms);
    this.current += ms;
  };
  random = (): number => 0;
  advance(ms: number): void {
    this.current += ms;
  }
}
