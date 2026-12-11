import { defineVariant } from '@construct/core/variant';
import { Queue } from '../../queue.stories';

export default defineVariant(Queue, {
  args: { title: 'Compact queue' },
  fixture: 'huge',
  modules: [{ from: '../../input.view.tsx', to: './compact/input.view.tsx' }],
});
