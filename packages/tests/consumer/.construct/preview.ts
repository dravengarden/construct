import './environment.ts';

import type { ConstructParameters } from '@construct/core';
import { reactLifecycle } from '@construct/react';
import { definePreview } from '@construct/react/story';
import { application } from '../src/app-runtime.ts';
import { environment } from './environment.ts';

const lifecycle = reactLifecycle(application, environment);

export default definePreview({
  beforeEach: lifecycle.beforeEach,
  decorators: [lifecycle.decorator],
}).type<{ parameters: ConstructParameters }>();
