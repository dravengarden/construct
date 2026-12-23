import { defineAppRuntime } from '@construct/runtime';
import type { ReadUnavailable } from './task.domain';
import type { Marker, Tasks } from './task.service';

export const application = defineAppRuntime<Tasks | Marker, ReadUnavailable>();
export const AppRuntime = application.AppRuntime;
