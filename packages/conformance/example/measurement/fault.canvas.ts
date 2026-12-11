import { canvas, frame, section } from '@construct/core/canvas';
import { Uncooperative } from '../task.stories';

export default canvas({
  title: 'T12 intentional loader timeout',
  sections: [section('Timeout', [frame('Nonsettling loader', Uncooperative, { device: 'ipadMini' })])],
});
