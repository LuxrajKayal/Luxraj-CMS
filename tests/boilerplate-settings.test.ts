import { expect, test } from 'vitest';
import { boilerplateStatus, inspectBoilerplate, isExcluded, readBoilerplateSettings } from '../src/features/code-injector/boilerplate-settings';
import { identification, prepareBoilerplate } from '../src/features/code-injector/boilerplate';
const target = { category: 'blog', pageType: 'privacyPolicy' };
test('settings validate existing classifications and exclusions are not an allowlist', () => {
  const rules = readBoilerplateSettings(JSON.stringify({ exclude: ['site/partials/**', 'site/callback.html'], files: { 'site/privacy.html': target } }));
  expect(rules.files['site/privacy.html']).toEqual(target);
  expect(isExcluded('site/partials/deep/header.html', rules.exclude)).toBe(true);
  expect(isExcluded('site/callback.html', rules.exclude)).toBe(true);
  expect(isExcluded('site/other.html', rules.exclude)).toBe(false);
  expect(isExcluded('site/partials-other/header.html', rules.exclude)).toBe(false);
  expect(() => readBoilerplateSettings('{"exclude":["../x/**"],"files":{}}')).toThrow();
  expect(() => readBoilerplateSettings('{"exclude":[],"files":{"a.html":{"category":"blog","pageType":"unknown"}}}')).toThrow();
});
test('distinguishes missing, partial, mismatch, both and complete false flags', () => {
  const complete = prepareBoilerplate('<html lang="en"><head></head></html>', identification('blog','privacyPolicy')!).source;
  const status = (source: string) => boilerplateStatus(inspectBoilerplate(source), target);
  expect(status('<html><body></body></html>')).toBe('No Boilerplate');
  expect(status('<html data-cms-seo="false"></html>')).toBe('Partial');
  expect(status('<html data-cms-seo="true"></html>')).toBe('Partial + Mismatch');
  expect(status(complete)).toBe('Available');
  expect(status(complete.replace('data-cms-seo="false"','data-cms-seo="true"'))).toBe('Mismatch');
  expect(status(complete.replace('<html','<html data-cms-ad="false"'))).toBe('Mismatch');
  expect(status('<!-- <html> --><body></body>')).toBe('Invalid / Unreadable');
  expect(status('')).toBe('Invalid / Unreadable');
  expect(status('<html><body><html data-cms-seo="false"></body></html>')).toBe('No Boilerplate');
  expect(boilerplateStatus(inspectBoilerplate(complete))).toBe('Unmapped');
});
