import type { CommitPatchProps } from '../../src/matrix/commit/CommitPatch.view';

export const moduleOverride = { from: '../../src/matrix/commit/CommitPatch.view.tsx', to: './broken.variant.tsx' };
export function CommitPatchView(_props: CommitPatchProps): React.JSX.Element {
  throw new Error('Broken draft render (intentional spike fixture)');
}
