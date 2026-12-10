import { useAtom } from '@effect/atom-react';
import { useRead } from '../../construct/use-result';
import type { CommitSummary } from '../review.domain';
import { CommitPatchView } from './CommitPatch.view';
import { CommitScreenView } from './CommitScreen.view';
import { CommitOverviewView } from './ReviewCommit.view';
import {
  commitDetail,
  commitKey,
  commitPatch,
  overviewText,
  patchKey,
  scrollPositions,
  selectedPath,
} from './review-commit.model';

function PatchConnector({ modelKey, path }: { modelKey: string; path: string }) {
  const patch = useRead(commitPatch(patchKey(modelKey, path)));
  const [positions, setPositions] = useAtom(scrollPositions);
  const key = `${modelKey}:${path}:patch`;
  return (
    <CommitPatchView
      patch={patch.value}
      error={patch.failed}
      scrollTop={positions[key] ?? 0}
      onScroll={(top) => setPositions((old) => ({ ...old, [key]: top }))}
    />
  );
}

export function ReviewCommitConnector({ sessionId, commit }: { sessionId: string; commit: CommitSummary }) {
  const [path, setPath] = useAtom(selectedPath);
  const [positions, setPositions] = useAtom(scrollPositions);
  const modelKey = commitKey(sessionId, commit.oid);
  const detail = useRead(commitDetail(modelKey));
  const scrollKey = `${modelKey}:overview`;
  return (
    <CommitScreenView path={path} onBack={() => setPath(undefined)}>
      {path ? (
        <PatchConnector key={path} modelKey={modelKey} path={path} />
      ) : (
        <CommitOverviewView
          commit={commit}
          detail={detail.value}
          error={detail.failed}
          {...overviewText(detail.value, commit.subject)}
          scrollTop={positions[scrollKey] ?? 0}
          onSelectPath={setPath}
          onScroll={(top) => setPositions((old) => ({ ...old, [scrollKey]: top }))}
        />
      )}
    </CommitScreenView>
  );
}
