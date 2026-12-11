import { defineVariant } from '@construct/core/variant';
import { Queue } from '../../queue.stories';

export default defineVariant(Queue, {
  args: { title: 'Spacious queue' },
  modules: [{ from: '../../input.view.tsx', to: './spacious/input.view.tsx' }],
});
