import type { Locator } from '@playwright/test';

export async function pickOption(input: Locator, value: string) {
  await input.click();
  const label = value === '1' ? 'First' : value;
  await input
    .page()
    .getByRole('option', { name: new RegExp('^' + label + '$', 'i') })
    .click();
}
