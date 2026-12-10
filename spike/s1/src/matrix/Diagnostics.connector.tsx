import { useAtomValue } from '@effect/atom-react';
import { requestCount } from './diagnostics.model';

export function DiagnosticsConnector() {
  useAtomValue(requestCount);
  return null;
}
