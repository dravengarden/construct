import { canvas, frame, section, variants } from '@construct/core/canvas';
import { Queue } from './queue.stories';

export default canvas({
  title: 'T12 queue workload',
  sections: [
    section('Queue A', [
      frame('A1 Large queue', Queue, { device: 'ipadMini', theme: 'light' }),
      frame('A2 Large queue', Queue, { device: 'ipadMini', theme: 'dark' }),
      frame('A3 Huge fixture', Queue, { device: 'ipadMini', fixture: 'huge' }),
      frame('A4 Large queue', Queue, { device: 'ipadMini' }),
      frame('A5 Large queue', Queue, { device: 'ipadMini', theme: 'dark' }),
      frame('A6 Empty fixture', Queue, { device: 'ipadMini', fixture: 'empty' }),
    ]),
    section('Queue B', [
      frame('B1 Large queue', Queue, { device: 'ipadMini', theme: 'dark' }),
      frame('B2 Large queue', Queue, { device: 'ipadMini', theme: 'light' }),
      frame('B3 Huge fixture', Queue, { device: 'ipadMini', fixture: 'huge' }),
      frame('B4 Large queue', Queue, { device: 'ipadMini' }),
      frame('B5 Large queue', Queue, { device: 'ipadMini', theme: 'light' }),
      frame('B6 Empty fixture', Queue, { device: 'ipadMini', fixture: 'empty' }),
    ]),
    section('Scoped alternatives', [variants(Queue, './drafts/tone/*.variant.tsx')]),
  ],
});
