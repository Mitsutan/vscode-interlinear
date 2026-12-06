import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeCodicons, lensTitle } from '../../src/core/lensTitle.ts';

test('lensTitle: 1行だけの訳文は、そのまま出す', () => {
  assert.equal(lensTitle('設定ファイルを読み込む。', 80), '設定ファイルを読み込む。');
});

test('lensTitle: 続きの行があれば「…」を付け、空行と前後の空白は読み飛ばす', () => {
  assert.equal(lensTitle('\n  二つの数を足す。  \n\n@param a - 一つ目の数。', 80), '二つの数を足す。 …');
});

test('lensTitle: 幅を超える行は、表示幅（全角は2桁）で切って「…」にする', () => {
  assert.equal(lensTitle('あいうえおかきくけこ', 10), 'あいうえ…');
  assert.equal(lensTitle('abcdefghijkl', 10), 'abcdefghi…');
});

test('lensTitle: 1行目がちょうど収まっても、続きの「…」が入らなければ1行目を切る', () => {
  assert.equal(lensTitle('abcdefghij\n続き', 10), 'abcdefgh…');
});

test('lensTitle: コード用の記号を外す', () => {
  assert.equal(lensTitle('`retry` を呼ぶ。{@link Options} と [手順](https://example.com) を参照。', 80), 'retry を呼ぶ。Options と 手順 を参照。');
});

test('lensTitle: 文字のない訳文は空にする', () => {
  assert.equal(lensTitle('\n  \n', 80), '');
});

test('escapeCodicons: $(name) の形だけをアイコンとして読まれないようにする', () => {
  assert.equal(escapeCodicons('$(pwd) の結果'), '\\$(pwd) の結果');
  assert.equal(escapeCodicons('$(sync~spin)'), '\\$(sync~spin)');
  assert.equal(escapeCodicons('$HOME と $(ls -a)'), '$HOME と $(ls -a)');
});

test('lensTitle: 訳文の $(name) はアイコンにしない', () => {
  assert.equal(lensTitle('$(pwd) を表示する。', 80), '\\$(pwd) を表示する。');
});
