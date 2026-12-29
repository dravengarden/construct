// Queries and a user for play functions. The runtime imports this module only
// for a Story with a play function.
import { configure, within } from '@testing-library/dom';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { flushSync } from 'react-dom';

export { fireEvent, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/dom';
export { default as userEvent, type UserEvent } from '@testing-library/user-event';

export interface StoryTools {
  readonly canvas: ReturnType<typeof within>;
  readonly userEvent: UserEvent;
}
// The next line of a play function sees the result of the event before it.
configure({
  eventWrapper: (dispatch) => {
    let result: unknown;
    flushSync(() => {
      result = dispatch();
    });
    return result;
  },
});
export function storyTools(root: HTMLElement): StoryTools {
  return { canvas: within(root), userEvent: userEvent.setup({ document: root.ownerDocument }) };
}
