/**
 * コメントの上の CodeLens に出す、訳文の1行目を作る（vscode に依存しない純粋関数）。
 */
import { displayWidth, toPlainText, truncateWidth } from './inlineLayout.ts';

/**
 * CodeLens のタイトルの `$(name)` を、アイコンではなく文字として表示させる。
 * VS Code はタイトルの `$(name)` をアイコンに置き換え、`\$(name)` なら文字のまま出す。
 * シェルの `$(pwd)` などを含むコメントの訳文から、その部分が消えないようにするため。
 */
export function escapeCodicons(s: string): string {
  return s.replace(/\$\([A-Za-z0-9-]+(?:~[A-Za-z]+)?\)/g, '\\$&');
}

/**
 * 訳文の最初の空でない行を、表示幅 width に収める。
 * 続きの行があれば「…」で示す。全体は、コメントのホバーと CodeLens の tooltip で読めるため。
 * CodeLens は Markdown を描画しないので、コード用の記号は外す。
 */
export function lensTitle(translation: string, width: number): string {
  const [first, ...rest] = translation
    .split('\n')
    .map((line) => toPlainText(line).replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '');
  if (first === undefined) return '';
  const more = rest.length > 0 ? ' …' : '';
  if (displayWidth(first + more) <= width) return escapeCodicons(first + more);
  // 末尾を「…」にすれば、続きがあることも示せる
  return escapeCodicons(truncateWidth(first, Math.min(width, displayWidth(first) - 1)));
}
