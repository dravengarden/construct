import './environment.ts';

import type { ConstructParameters } from '@construct/core';
import { reactLifecycle } from '@construct/react';
import { definePreview } from '@storybook/react-vite';
import { application } from '../src/app-runtime.ts';
import { environment } from './environment.ts';

const lifecycle = reactLifecycle(application, environment);
if (location.pathname.endsWith('/iframe.html')) lifecycle.nativeDriver((error) => console.error(error));

export default definePreview({
  addons: [],
  beforeEach: lifecycle.beforeEach,
  decorators: [lifecycle.decorator],
}).type<{ parameters: ConstructParameters }>();
