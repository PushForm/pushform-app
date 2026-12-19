// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { expect, it } from 'vitest';
import { resolveLanguage, translator } from './language';

it('prefers a saved language, then supported browser locales, then English', () => {
  expect(resolveLanguage('en', ['fr-CA'])).toBe('en');
  expect(resolveLanguage(null, ['de', 'es-MX'])).toBe('es');
  expect(resolveLanguage('unknown', ['fr-CA'])).toBe('fr');
  expect(resolveLanguage(null, ['ja'])).toBe('en');
});

it('leaves unlisted titles intact', () => {
  expect(translator('fr')('Extension command')).toBe('Extension command');
});
