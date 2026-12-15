import { fireEvent, screen } from '@testing-library/react';

export function pickOption(input: HTMLElement, value: string) {
  fireEvent.click(input);
  const label = value === '1' ? 'First' : value || 'Clear selection';
  fireEvent.click(screen.getByRole('option', { name: new RegExp('^' + label + '$', 'i') }));
}
