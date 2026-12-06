import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalize } from '../../src/core/normalize.ts';
import { placeTranslation, type InlineMode } from '../../src/core/placement.ts';
import { extractComments } from './helpers.ts';

const SOURCE = [
  '// Load the configuration.', //                 0: line
  'const a = 1; // trailing note here', //          1: trailing
  '/** Single line block comment. */', //           2: 1行のブロック
  '/**', //                                         3: 複数行のブロック
  ' * Summary of the function.', //
  ' * @param x - The value.', //
  ' */', //
  'function g(x) {}', //
].join('\n');

async function placements(mode: InlineMode, codeLens: boolean): Promise<Record<number, string | undefined>> {
  const units = normalize(await extractComments('a.ts', SOURCE), { targetLang: 'ja' });
  return Object.fromEntries(units.map((u) => [u.startLine, placeTranslation(u, mode, codeLens)]));
}

test('placeTranslation: above は、行末コメントだけ右側に、ほかはコメントの上に出す', async () => {
  assert.deepEqual(await placements('above', true), { 0: 'above', 1: 'beside', 2: 'above', 3: 'above' });
});

test('placeTranslation: CodeLens が無効なら、above は short と同じにする', async () => {
  assert.deepEqual(await placements('above', false), await placements('short', true));
});

test('placeTranslation: short は複数行のブロックに出さず、all はすべて右側に出す', async () => {
  assert.deepEqual(await placements('short', true), { 0: 'beside', 1: 'beside', 2: 'beside', 3: undefined });
  assert.deepEqual(await placements('all', true), { 0: 'beside', 1: 'beside', 2: 'beside', 3: 'beside' });
});

test('placeTranslation: off と、訳さないコメントには出さない', async () => {
  assert.deepEqual(await placements('off', true), { 0: undefined, 1: undefined, 2: undefined, 3: undefined });
  const [directive] = normalize(await extractComments('a.ts', '// eslint-disable-next-line no-console\nlog();'), { targetLang: 'ja' });
  assert.equal(placeTranslation(directive!, 'above', true), undefined);
});
