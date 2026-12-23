import type { ConstructParameters, FrameEnvironment } from '@construct/core';
import { reactLifecycle } from '@construct/react';
import { definePreview } from '@storybook/react-vite';
import { application } from '../src/app-runtime.ts';

export const lifecycle = (environment: FrameEnvironment) => reactLifecycle(application, environment);
export default definePreview({ addons: [] }).type<{ parameters: ConstructParameters }>();
