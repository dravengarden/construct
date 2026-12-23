import { defineAppRuntime } from '@construct/runtime';
import type { ItemsUnavailable } from './items.domain.ts';
import type { Items } from './items.service.ts';

export const application = defineAppRuntime<Items, ItemsUnavailable>();
export const AppRuntime = application.AppRuntime;
