// Plain Node ESM: package exports, file extensions and one shared instance.
import assert from 'node:assert/strict';
import * as core from '@construct/core';
import { checkAuthoring } from '@construct/core/authoring';
import * as runtime from '@construct/runtime';
import { useConstructResult } from '@construct/runtime/react';

for (const [name, value] of Object.entries(runtime)) assert.equal(Reflect.get(core, name), value, name);
const atom = {};
runtime.persistent(atom);
assert.equal(core.isPersistent(atom), true);
assert.equal(typeof checkAuthoring, 'function');
assert.equal(typeof useConstructResult, 'function');
