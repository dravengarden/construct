import { RegistryContext } from '@effect/atom-react';
import { AtomRegistry } from 'effect/reactivity';
import { createRoot } from 'react-dom/client';
import { application } from './app-runtime.ts';
import { ItemsConnector } from './items.connector.tsx';
import { ItemsLive } from './items.live.ts';

const registry = AtomRegistry.make();
application.seedLive(registry, ItemsLive);
createRoot(document.getElementById('root') as HTMLElement).render(
  <RegistryContext.Provider value={registry}>
    <ItemsConnector />
  </RegistryContext.Provider>,
);
