// supabase/human_reviewed.sql is applied by hand and may be run again; it must
// change the schema only, never publish data (GitHub issue #60).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function statements(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '')
    .split(';')
    .map(s => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

test('human_reviewed.sql is schema only', () => {
  const sql = readFileSync(new URL('../../supabase/human_reviewed.sql', import.meta.url), 'utf8');
  const stmts = statements(sql);
  assert.ok(stmts.length > 0);
  for (const s of stmts) {
    assert.match(s, /^(ALTER TABLE (\w+\.)?\w+ ADD COLUMN IF NOT EXISTS \w+ \w+|CREATE INDEX IF NOT EXISTS)\b/i, `not schema-only: ${s.slice(0, 80)}`);
    // No defaults (they fill existing rows), extra clauses or data changes.
    assert.doesNotMatch(s, /\b(DEFAULT|DROP|INSERT|UPDATE|DELETE|TRUNCATE)\b|,/i, `not schema-only: ${s.slice(0, 80)}`);
  }
});
