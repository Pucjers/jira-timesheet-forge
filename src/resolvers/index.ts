import Resolver from '@forge/resolver';
import type { ResolverName } from '../shared/contract';
import { handlers } from './handlers';

// Registers every resolver of the contract (src/shared/contract.ts). The
// implementations live in handlers.ts; each returns a ResolverResult envelope
// and never throws.
const resolver = new Resolver();

for (const name of Object.keys(handlers) as ResolverName[]) {
  const handler = handlers[name] as (payload: unknown) => Promise<unknown>;
  resolver.define(name, ({ payload }) => handler(payload));
}

export const handler = resolver.getDefinitions();
