import { definePreview } from '@storybook/react-vite';
import { fixtureAnnotation } from '../src/construct/annotations';
import { frameBeforeEach, frameDecorator, record, tracedAfter, tracedLoader } from '../src/construct/lifecycle';
import { marker } from '../src/matrix/review.fixtures';

const annotation = fixtureAnnotation({ fixtureName: 'preview', fixtures: marker('preview') });

export default definePreview({
  addons: [],
  parameters: { layout: 'fullscreen', ...annotation.parameters },
  globalTypes: { theme: { toolbar: { items: ['dark', 'light'] } } },
  initialGlobals: { theme: 'dark' },
  loaders: [...annotation.loaders, tracedLoader('preview')],
  beforeAll: () => {
    record('beforeAll:preview');
    return () => {
      record('cleanup:beforeAll');
    };
  },
  beforeEach: frameBeforeEach,
  afterEach: tracedAfter('preview'),
  decorators: [frameDecorator],
}).type<{ globals: { theme: 'dark' | 'light' }; parameters: { constructFixture?: string } }>();
