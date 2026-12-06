/**
 * コメントの上に、訳文の1行目を CodeLens で出す（interlinear.inlineTranslation が above のとき）。
 * 行と行の間に文字を出せる公開 API は CodeLens だけなので、これを使う（CSS の注入はしない）。
 * CodeLens は1行で Markdown も描画されないので、全体はコメントのホバーで読む（CodeLens の tooltip にも入れる）。
 *
 * CodeLens は押せないようにしている（コマンド ID を空にすると、VS Code はリンクではなく文字として描く）。
 * 押したら全体をコメントの下に開く案（Comments API のスレッド）を採らなかった理由は、DEVELOPMENT.md にある。
 */
import * as vscode from 'vscode';
import { displayWidth, toPlainText } from '../core/inlineLayout.ts';
import { lensTitle } from '../core/lensTitle.ts';
import { placeTranslation, type InlineMode } from '../core/placement.ts';
import type { TranslationService } from '../translation/service.ts';
import type { DocumentIndex } from './documentIndex.ts';

export interface LensSettings {
  enabled: boolean;
  mode: InlineMode;
  /** 字下げと訳文を合わせた1行の表示幅の目安（行末表示と同じ設定を使う） */
  maxWidth: number;
}

/** 字下げが深くても、訳文に最低限これだけの幅を使う */
const MIN_WIDTH = 20;
/** 翻訳が次々終わったときに、CodeLens を問い合わせ直す回数を抑える */
const REFRESH_DELAY_MS = 150;

/** そのドキュメントで CodeLens が表示されるか（言語ごとの設定もある） */
export function isCodeLensEnabled(doc: vscode.TextDocument): boolean {
  return vscode.workspace.getConfiguration('editor', doc).get<boolean>('codeLens', true);
}

/** 押せない CodeLens。tooltip には訳文の全体を入れる */
function label(title: string, tooltip?: string): vscode.Command {
  return { title, tooltip, command: '' };
}

export class TranslationLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly index: DocumentIndex;
  private readonly service: TranslationService;
  private readonly settings: () => LensSettings;
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  readonly onDidChangeCodeLenses = this.changed.event;

  constructor(index: DocumentIndex, service: TranslationService, settings: () => LensSettings) {
    this.index = index;
    this.service = service;
    this.settings = settings;
    this.disposables.push(
      this.changed,
      service.onDidTranslate(() => this.refresh(REFRESH_DELAY_MS)),
      service.onDidChangeState(() => this.refresh(0)),
    );
  }

  /** CodeLens を問い合わせ直してもらう。続けて呼ばれたら、最初の予定時刻にまとめる */
  refresh(delay = 0): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.changed.fire();
    }, delay);
  }

  async provideCodeLenses(doc: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.CodeLens[]> {
    const s = this.settings();
    // 接続できないうちは何も出さない。押せないので「翻訳中…」のまま残ってしまうため
    if (!s.enabled || s.mode !== 'above' || !isCodeLensEnabled(doc) || this.service.serverState.status !== 'ok') return [];
    const units = await this.index.units(doc);
    if (token.isCancellationRequested) return [];
    return units
      .filter((unit) => placeTranslation(unit, s.mode, true) === 'above')
      .map((unit) => {
        const range = new vscode.Range(unit.startLine, unit.startColumn, unit.startLine, unit.startColumn);
        const text = this.service.peek(unit);
        if (text !== undefined) {
          // CodeLens はコメントの字下げにそろえて出るので、その分を幅から引く
          const indent = displayWidth(doc.lineAt(unit.startLine).text.slice(0, unit.startColumn));
          const title = lensTitle(text, Math.max(MIN_WIDTH, s.maxWidth - indent));
          if (title !== '') return new vscode.CodeLens(range, label(title, toPlainText(text)));
        }
        // 訳し終わる前から行を空けておく。訳文が届くたびに、コードが1行ずつ下にずれないようにするため
        return new vscode.CodeLens(range, label(`$(loading~spin) ${vscode.l10n.t('Translating…')}`));
      });
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }
}
