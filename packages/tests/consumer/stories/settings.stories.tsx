import { useEffect, useRef } from 'react';
import preview from '../.storybook/preview.ts';

const meta = preview.meta({ title: 'Settings' });
export default meta;

// What a page can observe of its orientation, shell, safe area, theme, text
// size and motion preference. The second one is a page of its own in a frame.
const probe = `<style>
#safe { padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
</style><div id="safe">Page</div>`;
// Only pictures need this to stand still.
const moving = `<style>
@keyframes slide { to { transform: translateX(80px); } }
i { display: block; width: 20px; height: 20px; background: teal; animation: slide 0.7s linear infinite; }
</style><i></i><input autofocus value="Text">`;
function read(page: Document, view: Window) {
  const matches = (query: string) => view.matchMedia(query).matches;
  return {
    safe: view.getComputedStyle(page.getElementById('safe')!).padding,
    dark: matches('(prefers-color-scheme: dark)'),
    still: matches('(prefers-reduced-motion: reduce)'),
    text: view.getComputedStyle(page.documentElement).fontSize,
  };
}
const plain = { safe: '0px', dark: false, still: false, text: '16px' };
const expected: Record<string, typeof plain> = {
  '402x728 portrait-primary': plain,
  '402x874 portrait-primary': { ...plain, safe: '62px 0px 34px' },
  '874x402 landscape-primary': { safe: '0px 62px 21px', dark: true, still: true, text: '24px' },
  '834x1120 portrait-primary': plain,
  '834x1194 portrait-primary': { ...plain, safe: '24px 0px 20px' },
};
function Pages() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current!.innerHTML = probe;
  }, []);
  return (
    <>
      <div ref={ref} />
      <iframe title="page" srcDoc={probe + moving} />
    </>
  );
}
export const Device = meta.story({
  render: () => <Pages />,
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector('iframe')!;
    while (!frame.contentDocument?.getElementById('safe')) await new Promise((done) => setTimeout(done, 20));
    const key = `${innerWidth}x${innerHeight} ${screen.orientation.type}`;
    const variable = getComputedStyle(document.documentElement).getPropertyValue('--construct-safe-area-bottom');
    const inset = getComputedStyle(document.getElementById('safe')!).paddingBottom;
    if ((variable || '0px') !== inset) throw new Error(`${key}: variable ${variable}, env() ${inset}`);
    for (const actual of [read(document, window), read(frame.contentDocument, frame.contentWindow!)])
      if (JSON.stringify(actual) !== JSON.stringify(expected[key]))
        throw new Error(`Unexpected settings, ${key}: ${JSON.stringify(actual)}`);
  },
});
