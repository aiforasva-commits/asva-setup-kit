// Sheet data must not be able to run script on the site (GitHub issue #57):
// evidence links are http(s) only, and the overview map escapes names it puts
// into innerHTML.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('evidence URLs: only http(s) survive', async () => {
  const { httpUrlOrEmpty } = await import('../../lib/safe-url.js');
  assert.equal(httpUrlOrEmpty('https://hansard.parliament.uk/x'), 'https://hansard.parliament.uk/x');
  assert.equal(httpUrlOrEmpty(' http://example.org/a?b=1 '), 'http://example.org/a?b=1');
  assert.equal(httpUrlOrEmpty('https:example.org/x'), 'https://example.org/x');
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)',
                     'data:text/html,<script>alert(1)</script>', 'vbscript:x', '//evil.example', 'not a url', '']) {
    assert.equal(httpUrlOrEmpty(bad), '', bad);
  }
});

test('fetch-data runs sheet evidence URLs through the http(s) check', () => {
  const src = readFileSync(new URL('../../scripts/fetch-data.js', import.meta.url), 'utf8');
  for (let i = 1; i <= 4; i++) {
    assert.match(src, new RegExp(`const ev${i}url\\s*=\\s*httpUrlOrEmpty\\(`), `ev${i}url`);
  }
});

test('stored-rating sources and the static pages go through the check too', () => {
  const fetchData = readFileSync(new URL('../../scripts/fetch-data.js', import.meta.url), 'utf8');
  for (let i = 0; i < 6; i++) {
    assert.ok(fetchData.includes(`evidence${i + 1}_url: httpUrlOrEmpty(sources[${i}]?.url)`), `overlay evidence${i + 1}_url`);
  }
  const pages = readFileSync(new URL('../../scripts/build-constituency-pages.js', import.meta.url), 'utf8');
  assert.match(pages, /const url\s*=\s*httpUrlOrEmpty\(/);
});

test('overview.html escapes names it writes into innerHTML', () => {
  const src = readFileSync(new URL('../../overview.html', import.meta.url), 'utf8');
  // Any ${h.name}, ${mpName} or ${partyName} interpolation must be escaped.
  const raw = [...src.matchAll(/\$\{\s*(h\.name|h\.mpName|mpName|partyName)\s*\}/g)].map(m => m[0]);
  assert.deepEqual(raw, [], 'unescaped interpolations');
  // The tooltip concatenates mpName directly.
  assert.doesNotMatch(src, /\(mpName \? mpName \+/);
});
