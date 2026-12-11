import { expect, test } from 'bun:test';
import { keyboardStateSchema } from '../../packages/construct-core/src/canvas-bridge';
import {
  DEVICES,
  frameGeometry,
  KEYBOARD_LAYOUTS,
  keyboardPlan,
  ORIENTATIONS,
  SHELLS,
} from '../../packages/device-catalogue/src';

test('T9 one bounded catalogue plan covers every assigned geometry', () => {
  for (const d of DEVICES)
    for (const orientation of ORIENTATIONS)
      for (const shell of SHELLS)
        for (const layout of KEYBOARD_LAYOUTS) {
          const base = frameGeometry(d.id, orientation, shell).viewport;
          const plan = keyboardPlan(d.id, orientation, shell, layout, null);
          expect(plan.viewport.width).toBe(base.width);
          expect(plan.viewport.height).toBeGreaterThan(0);
          expect(plan.height).toBeLessThan(base.height);
          if (shell === 'native') {
            expect(plan.overlap).toBe(0);
            expect(plan.viewport.height).toBe(base.height - plan.height);
          } else {
            expect(plan.viewport.height).toBe(base.height);
            expect(plan.overlap).toBeLessThanOrEqual(plan.height);
          }
          expect(
            keyboardStateSchema.safeParse({
              layout: plan.layout,
              height: plan.height,
              overlap: plan.overlap,
              viewport: plan.viewport,
            }).success,
          ).toBe(true);
        }
  expect(() => keyboardPlan('iphone18Pro', 'portrait', 'browser', 'ios-en', 729)).toThrow();
  expect(() => keyboardPlan('iphone18Pro', 'portrait', 'browser', 'ios-en', -1)).toThrow();
  expect(() => keyboardPlan('iphone18Pro', 'portrait', 'browser', 'none', 100)).toThrow();
  expect(() => keyboardPlan('iphone18Pro', 'portrait', 'browser', 'ios-en', Infinity)).toThrow();
  expect(keyboardPlan('iphone18Pro', 'portrait', 'browser', 'ios-en', 0).height).toBe(0);
});
