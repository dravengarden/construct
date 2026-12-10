import type { CommitPatchProps } from '../../src/matrix/commit/CommitPatch.view';
import { DraftPatchView } from './draft-patch.view';

export const moduleOverride = { from: '../../src/matrix/commit/CommitPatch.view.tsx', to: './blue.variant.tsx' };
export function CommitPatchView(props: CommitPatchProps) {
  return <DraftPatchView {...props} variant="blue" accent="#68ade0" />;
}
