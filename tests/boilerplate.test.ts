import { expect, test } from 'vitest';
import { defaultSelection, identification, openingTag, pagesFor, prepareBoilerplate } from '../src/features/code-injector/boilerplate';
import config from '../docs/Luxraj_CMS_Working_Sheet_Config.json';

test('filters page options by category and reproduces the JSON generator output', () => {
  expect(pagesFor('blog').map(page => page.cms_page_type_key)).toContain('BlogPosting');
  expect(pagesFor('blog').map(page => page.cms_page_type_key)).toContain('QAPage');
  expect(pagesFor('blog').filter(page => page.cms_page_type_key === 'NewsArticle')).toHaveLength(1);
  expect(pagesFor('news').filter(page => page.cms_page_type_key === 'NewsArticle')).toHaveLength(1);
  expect(identification('blog', 'NewsArticle')).toEqual({
    lang: 'en', 'data-cms-seo': 'true', 'data-cms-website': 'blog', 'data-cms-seo-type': 'NewsArticle',
    'data-cms-page-id': 'true', 'data-cms-ad': 'true',
  });
  expect(identification('news', 'NewsArticle')).toEqual({
    lang: 'en', 'data-cms-seo': 'true', 'data-cms-website': 'news', 'data-cms-seo-type': 'NewsArticle',
    'data-cms-page-id': 'true', 'data-cms-ad': 'true',
  });
  expect(identification('portfolio', 'NewsArticle')).toBeNull();
  expect(identification('universal', 'QAPage')).toBeNull();
  expect(openingTag(identification(defaultSelection.category_key, defaultSelection.cms_page_type_key)!))
    .toBe(config.generator.current_boilerplate);
});

test('updates only the real opening tag and preserves non-CMS attributes and line endings', () => {
  const source = '\uFEFF<!DOCTYPE html>\r\n<!-- <html data-cms-seo="false"> -->\r\n' +
    '<HTML LANG=fr title="a > b" data-CMS-SEO=false data-cms-seo="old" data-cms-seo-type="Old" class = "keep" >' +
    '\r\n<head></head><body><script>const x = "<html>";</script></body></HTML>';
  const attrs = identification('blog', 'BlogPosting')!;
  const edited = prepareBoilerplate(source, attrs);
  expect(edited.replacesMarkers).toBe(true);
  expect(edited.source).toBe(source.replace(
    '<HTML LANG=fr title="a > b" data-CMS-SEO=false data-cms-seo="old" data-cms-seo-type="Old" class = "keep" >',
    '<HTML LANG=fr title="a > b" data-cms-seo="true" data-cms-seo-type="BlogPosting" class = "keep" data-cms-website="blog" data-cms-page-id="true" data-cms-ad="true" >',
  ));
  expect(prepareBoilerplate(edited.source, attrs)).toEqual({ source: edited.source, replacesMarkers: false });
});

test('adds the configured language when absent and refuses fragments or unsafe root syntax', () => {
  const attrs = identification('blog', 'BlogPosting')!;
  expect(prepareBoilerplate('<html><body>Example</body></html>', attrs).source)
    .toBe('<html lang="en" data-cms-seo="true" data-cms-website="blog" data-cms-seo-type="BlogPosting" data-cms-page-id="true" data-cms-ad="true"><body>Example</body></html>');
  expect(() => prepareBoilerplate('<!-- <html> --><body>Fragment</body>', attrs)).toThrow('No explicit opening');
  expect(() => prepareBoilerplate('<html/>', attrs)).toThrow('cannot be edited safely');
});


test('expands the catalog and resolves three independent eligibility flags for every selectable page', () => {
  expect(config.page_categories).toHaveLength(54);
  const universal = ['termsAndConditions', 'cookiePolicy', 'advertising', 'archive', 'searchResults', 'errorPage', 'attributionPage'];
  for (const website of config.website_categories) {
    const pages = pagesFor(website.category_key);
    expect(new Set(pages.map(page => page.cms_page_type_key)).size).toBe(pages.length);
    for (const key of universal) expect(pages.some(page => page.cms_page_type_key === key)).toBe(true);
    for (const page of pages) {
      const attrs = identification(website.category_key, page.cms_page_type_key)!;
      expect(attrs['data-cms-seo']).toBe(String(page.eligibility.seo));
      expect(attrs['data-cms-page-id']).toBe(String(page.eligibility.page_id));
      expect(attrs['data-cms-ad']).toBe(String(page.eligibility.ad));
      expect(Object.values(attrs).every(value => !value.includes('{'))).toBe(true);
    }
  }
  expect(identification('blog', 'opinionEditorial')).toMatchObject({
    'data-cms-seo': 'true', 'data-cms-page-id': 'true', 'data-cms-ad': 'true',
  });
  for (const key of ['privacyPolicy', 'termsAndConditions', 'cookiePolicy', 'ContactPage', 'searchResults']) {
    expect(identification('blog', key)).toMatchObject({
      'data-cms-seo': 'false', 'data-cms-page-id': 'true', 'data-cms-ad': 'false',
    });
  }
  expect(identification('blog', 'errorPage')).toMatchObject({
    'data-cms-seo': 'false', 'data-cms-page-id': 'false', 'data-cms-ad': 'false',
  });
  expect(identification('blog', 'ProfilePage')).toMatchObject({
    'data-cms-seo': 'true', 'data-cms-page-id': 'true', 'data-cms-ad': 'false',
  });
});

test('updates eligibility flags independently without replacing the permanent page ID or unrelated HTML', () => {
  const source = '<html lang="fr" data-theme="dark" data-cms-seo="true" data-cms-page-id="false" data-cms-ad="true"><head><meta name="luxraj:page-id" content="KEEP-01"></head><body>Keep</body></html>';
  const attrs = identification('blog', 'privacyPolicy')!;
  const changed = prepareBoilerplate(source, attrs);
  expect(changed.replacesMarkers).toBe(true);
  expect(changed.source).toBe('<html lang="fr" data-theme="dark" data-cms-seo="false" data-cms-page-id="true" data-cms-ad="false" data-cms-website="blog" data-cms-seo-type="privacyPolicy"><head><meta name="luxraj:page-id" content="KEEP-01"></head><body>Keep</body></html>');
  expect(prepareBoilerplate(changed.source, attrs)).toEqual({ source: changed.source, replacesMarkers: false });
});
