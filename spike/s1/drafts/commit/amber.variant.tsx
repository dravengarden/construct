import type { CommitPatchProps } from '../../src/matrix/commit/CommitPatch.view';
import { DraftPatchView } from './draft-patch.view';

export const moduleOverride = { from: '../../src/matrix/commit/CommitPatch.view.tsx', to: './amber.variant.tsx' };
export function CommitPatchView(props: CommitPatchProps) {
  return <DraftPatchView {...props} variant="amber" accent="#e0b260" />;
}
