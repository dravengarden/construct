import { canvas, frame, section, variants } from './src/construct/canvas';
import { Overview, SeededPatch as Patch, SearchAndCommit } from './src/stories/review.stories';

export default canvas({
  title: 'Matrix review spike',
  sections: [
    section('States', [
      frame('Commit overview', Overview, { device: 'phone' }),
      frame('Search and commit', SearchAndCommit, { device: 'tablet' }),
      frame('Patch reader', Patch, { device: 'phone', fixture: 'seeded' }),
    ]),
    section('Drafts', [variants(Overview, './drafts/commit/*.variant.tsx')]),
  ],
});
