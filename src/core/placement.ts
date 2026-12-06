/**
 * ホバーしなくても見える訳文を、コメントのどこに出すかを決める（vscode に依存しない純粋関数）。
 */
import type { TranslationUnit } from './normalize.ts';

/**
 * interlinear.inlineTranslation の値。
 * - above: コメントの上（CodeLens）に訳文の1行目を出す。行末コメントだけは右側に出す
 * - short / all: コメントの右側（行末）に出す
 */
export type InlineMode = 'off' | 'above' | 'short' | 'all';

export type Placement = 'above' | 'beside';

/**
 * 訳文を出す場所。出さないなら undefined。
 *
 * above でも、行末コメントは右側に出す。CodeLens はその行のコードの上に出るので、コードの説明に見えてしまうため。
 * CodeLens が無効（editor.codeLens）なら、above は以前の既定値の short と同じにする。何も出なくならないように。
 *
 * short では、行コメント・行末コメントと、1行で書かれたコメントだけに出す。
 * JSDoc のような複数行のブロックまで出さないのは、タグや例と並んで行の右側が埋まり、コードが読みにくくなるため。
 */
export function placeTranslation(unit: TranslationUnit, mode: InlineMode, codeLens: boolean): Placement | undefined {
  if (mode === 'off' || unit.skip) return undefined;
  if (mode === 'above' && codeLens) return unit.kind === 'trailing' ? 'beside' : 'above';
  if (mode === 'all') return 'beside';
  return unit.kind === 'line' || unit.kind === 'trailing' || unit.startLine === unit.endLine ? 'beside' : undefined;
}
