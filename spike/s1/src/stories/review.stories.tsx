import { Box, Stack } from '@mui/material';
import { Layer } from 'effect';
import preview from '../../.storybook/preview';
import { fixtureAnnotation, scene } from '../construct/annotations';
import { record, tracedAfter, tracedBefore, tracedDecorator, tracedLoader } from '../construct/lifecycle';
import { seed } from '../matrix/app-runtime';
import { ReviewCommitConnector } from '../matrix/commit/ReviewCommit.connector';
import { selectedPath } from '../matrix/commit/review-commit.model';
import { DiagnosticsConnector } from '../matrix/Diagnostics.connector';
import { DocumentLoadErrorView } from '../matrix/document/DocumentLoadError.view';
import { fixtureAudit, marker, reviewFixture, sampleCommit } from '../matrix/review.fixtures';
import { ReviewSearchConnector } from '../matrix/search/ReviewSearch.connector';
import { modeAtom, queryAtom } from '../matrix/search/review-search.model';

interface ReviewArgs {
  sessionId: string;
  title: string;
  search: boolean;
  path: string;
}

function ReviewScene({ sessionId, title, search }: ReviewArgs) {
  // The same two Models use the frame service. The persistent observer
  // displays nothing; idle and disposal tests inspect its lifetime.
  return (
    <Stack data-scene-title={title} sx={{ height: '100%', overflow: 'hidden' }}>
      <DiagnosticsConnector />
      {search ? (
        <Box sx={{ flex: '0 0 42%', minHeight: 0, overflow: 'auto', borderBottom: 1, borderColor: 'divider' }}>
          <ReviewSearchConnector sessionId={sessionId} />
        </Box>
      ) : null}
      <Box sx={{ flex: 1, minHeight: 0 }}>
        <ReviewCommitConnector sessionId={sessionId} commit={sampleCommit} />
      </Box>
    </Stack>
  );
}

const metaAnnotation = fixtureAnnotation({ fixtureName: 'meta', fixtures: marker('meta') });
const meta = preview.meta({
  title: 'Matrix/Review',
  component: ReviewScene,
  args: { sessionId: 'fixture-session', title: 'Commit', search: false, path: 'web/src/review/reader.ts' },
  globals: { theme: 'dark' },
  parameters: metaAnnotation.parameters,
  loaders: [...metaAnnotation.loaders, tracedLoader('meta')],
  beforeEach: tracedBefore('meta'),
  afterEach: tracedAfter('meta'),
  decorators: [tracedDecorator('meta')],
});
export default meta;

const data = reviewFixture('story', { audit: fixtureAudit });
const ready = Layer.merge(data, marker('story'));

const overviewAnnotation = scene({ fixtureName: 'story', fixtures: ready });
export const Overview = meta.story({
  ...overviewAnnotation,
  args: { title: 'Overview' },
  render: (args) => <ReviewScene {...args} />,
  loaders: [...overviewAnnotation.loaders, tracedLoader('story')],
  beforeEach: tracedBefore('story'),
  afterEach: tracedAfter('story'),
  decorators: [tracedDecorator('story')],
});

const extendAnnotation = fixtureAnnotation({ fixtureName: 'extend', fixtures: marker('extend') });
export const PlayedPatch = Overview.extend({
  ...extendAnnotation,
  args: { ...Overview.composed.args, title: 'Played patch' },
  globals: { theme: 'light' },
  loaders: [...extendAnnotation.loaders, tracedLoader('extend')],
  beforeEach: tracedBefore('extend'),
  afterEach: tracedAfter('extend'),
  decorators: [tracedDecorator('extend')],
  play: async ({ args, canvas, userEvent, step, loaded, globals }) => {
    record(`play:${args.title}:${globals.theme}:${loaded.preview}/${loaded.meta}/${loaded.story}/${loaded.extend}`);
    await step('Open changed file', async () => {
      await userEvent.click(await canvas.findByText(args.path));
      await canvas.findByText('+const selection = previous.path;');
    });
  },
});

export const SearchAndCommit = meta.story({
  ...scene({ fixtureName: 'search', fixtures: ready, atoms: [seed(queryAtom, 'reader'), seed(modeAtom, 'files')] }),
  args: { title: 'Search and commit', search: true },
  render: (args) => <ReviewScene {...args} />,
});

export const SeededPatch = meta.story({
  ...scene({ fixtureName: 'seeded', fixtures: ready, atoms: [seed(selectedPath, 'docs/review-navigation.md')] }),
  args: { title: 'Seeded patch' },
  render: (args) => <ReviewScene {...args} />,
});

export const FailedRead = meta.story({
  ...scene({ fixtureName: 'failure', fixtures: reviewFixture('failure', { fail: true }) }),
  render: (args) => <ReviewScene {...args} />,
});

export const Missing = meta.story({
  ...scene({ fixtureName: 'missing', fixtures: Layer.empty }),
  render: (args) => <ReviewScene {...args} />,
});

export const DocumentError = meta.story({
  render: () => <DocumentLoadErrorView error="network" targetKind="source" onRetry={() => record('retry')} />,
});

// Used only by the pool benchmark (a heavier but bounded full-screen state).
export const ManyFiles = Overview.extend({
  ...fixtureAnnotation({
    fixtureName: 'many',
    fixtures: reviewFixture('many', { files: 80, storyId: 'matrix-review--many-files', audit: fixtureAudit }),
  }),
  args: { ...Overview.composed.args, title: 'Many files' },
});

// An arbitrary custom construct field is not normalized into StoryContext.
const rawConstruct = { construct: { fixtures: ready } };
export const RawAnnotation = meta.story({
  ...rawConstruct,
  render: (args) => <ReviewScene {...args} />,
});
