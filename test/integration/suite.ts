/**
 * VS Code の Extension Host 内で動く統合テスト（esbuild で dist-test/suite.cjs にバンドルして使う）。
 * llama-server の代わりに、"[訳]" を付けて返すモックサーバーを立てる。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import type { ExtensionApi } from '../../src/extension.ts';

const EXTENSION_ID = 'mitsutan.interlinear';

// ---------------------------------------------------------------------------
// モックサーバー

interface MockServer {
  url: string;
  /** /completion で受け取った原文 */
  requests: string[];
  /** /completion で受け取ったプロンプト全体 */
  prompts: string[];
  close(): Promise<void>;
}

const INPUT = /<\|plamo:tag\|>input(?:<\|plamo:key\|>lang<\|plamo:val\|>[\w-]+)?<\|plamo:msg\|>([\s\S]*?)<\|plamo:tag\|>output/;

async function startMockServer(): Promise<MockServer> {
  const requests: string[] = [];
  const prompts: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const send = (body: unknown) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(body));
      };
      if (req.url === '/health') return send({ status: 'ok' });
      if (req.url === '/props') return send({ model_path: '/models/mock-model.gguf' });
      if (req.url === '/completion' && req.method === 'POST') {
        const { prompt } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { prompt: string };
        const text = INPUT.exec(prompt)?.[1] ?? '';
        requests.push(text);
        prompts.push(prompt);
        return send({ content: `[訳]${text}`, stop_type: 'eos', timings: { prompt_n: 1, prompt_ms: 1, predicted_n: 1, predicted_ms: 1, predicted_per_second: 1 } });
      }
      res.statusCode = 404;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    prompts,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// ---------------------------------------------------------------------------
// ヘルパー

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(what: string, cond: () => boolean, timeoutMs = 10_000, poll?: () => Promise<void>): Promise<void> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    await poll?.();
    if (cond()) return;
    if (Date.now() > until) throw new Error(`timeout: ${what}`);
    await sleep(poll ? 500 : 50);
  }
}

async function writeTempTs(content: string): Promise<vscode.Uri> {
  const dir = await mkdtemp(path.join(tmpdir(), 'interlinear-doc-'));
  const file = path.join(dir, 'math.ts');
  await writeFile(file, content);
  return vscode.Uri.file(file);
}

async function hoverText(doc: vscode.TextDocument, line: number, character: number): Promise<string> {
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    'vscode.executeHoverProvider',
    doc.uri,
    new vscode.Position(line, character),
  );
  return hovers
    .flatMap((h) => h.contents)
    .map((c) => (typeof c === 'string' ? c : c.value))
    .join('\n---\n');
}

async function openTs(content: string): Promise<vscode.TextDocument> {
  const doc = await vscode.workspace.openTextDocument({ language: 'typescript', content });
  await vscode.window.showTextDocument(doc);
  return doc;
}

const config = () => vscode.workspace.getConfiguration('interlinear');
const setConfig = (key: string, value: unknown) => config().update(key, value, vscode.ConfigurationTarget.Global);

/** 開いているエディターをすべて閉じる */
async function closeAllEditors(): Promise<void> {
  const count = () => vscode.window.tabGroups.all.reduce((n, g) => n + g.tabs.length, 0);
  for (let n = count(); n > 0; ) {
    // 単に閉じないのは、未保存の無題のドキュメントで保存を確かめるダイアログが出て、テストからは答えられないため
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    const left = count();
    if (left >= n) throw new Error(`エディターを閉じられない（残り ${left}）`);
    n = left;
  }
}

/** カーソルを置いてホバーを開く（撮影用。内容の確認は hoverText で行う） */
async function showHoverAt(editor: vscode.TextEditor, pos: vscode.Position): Promise<void> {
  editor.selection = new vscode.Selection(pos, pos);
  await vscode.commands.executeCommand('editor.action.showHover');
}

// ---------------------------------------------------------------------------

const FIXTURE = [
  '// eslint-disable-next-line no-console', //       0
  'console.log(1);', //                              1
  '', //                                             2
  '/**', //                                          3
  ' * Parses the configuration file.', //            4
  ' *', //                                           5
  ' * @param path - Absolute path to the file.', //  6
  ' */', //                                          7
  'export function parse(path: string) {', //        8
  '  return path; // return as is', //               9
  '}', //                                            10
  '', //                                             11
  '// 日本語のコメント', //                           12
  'const x = 1;', //                                 13
].join('\n');

/** llama-server の代わりに起動する偽サーバー（引数の --port で待ち受け、訳文にプロセス ID を入れて返す） */
const FAKE_LLAMA_SERVER = `#!/usr/bin/env node
const http = require('node:http');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]);
const model = args[args.indexOf('-m') + 1];
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/health') return res.end(JSON.stringify({ status: 'ok' }));
    if (req.url === '/props') return res.end(JSON.stringify({ model_path: model }));
    if (req.url === '/completion') return res.end(JSON.stringify({ content: '[自動管理:' + process.pid + ']', stop_type: 'eos' }));
    res.statusCode = 404; res.end('{}');
  });
}).listen(port, '127.0.0.1');
`;

async function writeFakeServer(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'interlinear-fake-'));
  const file = path.join(dir, 'llama-server');
  await writeFile(file, FAKE_LLAMA_SERVER);
  await chmod(file, 0o755);
  return file;
}

const DOC_FIXTURE = [
  '/**', //                                                      0
  ' * Adds two numbers and returns the sum.', //                  1
  ' *', //                                                       2
  ' * @param a - The first number.', //                          3
  ' */', //                                                      4
  'export function add(a: number, b: number): number {', //      5
  '  return a + b;', //                                          6
  '}', //                                                       7
  'add(1, 2);', //                                               8
].join('\n');

// gopls が返すホバーと同じ形式（go/doc/comment の Markdown 出力。コード例はタブで字下げする）
const GO_DOC_HOVER = [
  '```go',
  'package units',
  '```',
  '',
  '---',
  '',
  'Use [ToFeet] and [ToMeters] to convert lengths between metric and imperial units.',
  '',
  '\tft := units.ToFeet(3.5)',
  '\tm := units.ToMeters(ft)',
  '',
  'Both functions accept negative values.',
].join('\n');

export async function run(): Promise<void> {
  const mock = await startMockServer();
  await setConfig('endpoint', mock.url);
  await setConfig('prefetch', false); // 前半はホバーだけでリクエスト数を確かめる
  await setConfig('inlineTranslation', 'off'); // 行末表示も画面内を訳すので、専用のテストでだけ有効にする

  const ext = vscode.extensions.getExtension<ExtensionApi>(EXTENSION_ID);
  assert.ok(ext, 'extension not found');
  const api = await ext.activate();
  const doc = await openTs(FIXTURE);

  const tests: Array<[string, () => Promise<void>]> = [
    [
      'JSDoc にホバーすると、説明文とタグの説明だけが訳される',
      async () => {
        const text = await hoverText(doc, 4, 6);
        assert.match(text, /\[訳\]Parses the configuration file\./);
        assert.match(text, /@param path - \[訳\]Absolute path to the file\./);
        assert.match(text, /mock-model/);
        assert.deepEqual(mock.requests, ['Parses the configuration file.', 'Absolute path to the file.']);
      },
    ],
    [
      '2回目はキャッシュから返し、サーバーに問い合わせない',
      async () => {
        const text = await hoverText(doc, 6, 10);
        assert.match(text, /\[訳\]Parses/);
        assert.equal(mock.requests.length, 2);
      },
    ],
    [
      '行末コメントは、コメント部分にホバーしたときだけ訳す',
      async () => {
        const line = doc.lineAt(9).text;
        assert.match(await hoverText(doc, 9, line.indexOf('//') + 4), /\[訳\]return as is/);
        assert.doesNotMatch(await hoverText(doc, 9, 4), /\[訳\]/);
      },
    ],
    [
      'ディレクティブと、すでに日本語のコメントは訳さない',
      async () => {
        assert.doesNotMatch(await hoverText(doc, 0, 5), /\[訳\]/);
        assert.doesNotMatch(await hoverText(doc, 12, 5), /\[訳\]/);
      },
    ],
    [
      '無効にするとホバーを出さない',
      async () => {
        await setConfig('enabled', false);
        try {
          assert.doesNotMatch(await hoverText(doc, 4, 6), /\[訳\]/);
        } finally {
          await setConfig('enabled', true);
        }
        assert.match(await hoverText(doc, 4, 6), /\[訳\]/);
      },
    ],
    [
      '先読み: 表示中のコメントがホバーなしで翻訳される',
      async () => {
        const before = mock.requests.length;
        await setConfig('prefetch', true);
        await openTs(['// First visible comment.', 'a();', '// Second visible comment.', 'b();'].join('\n'));
        await waitFor('prefetch', () =>
          ['First visible comment.', 'Second visible comment.'].every((t) => mock.requests.includes(t)),
        );
        assert.equal(mock.requests.length, before + 2);
        await setConfig('prefetch', false);
      },
    ],
    [
      '行末表示: short は行コメントと1行のコメント、all は JSDoc にも出し、コマンドで切り替えられる',
      async () => {
        const inlineDoc = await openTs(
          [
            '// Load the configuration.', //            0
            'const a = 1; // trailing note here', //     1
            '// First paragraph that is', //            2
            '// wrapped over two lines.', //            3
            'f();', //                                  4
            '/**', //                                   5
            ' * Summary of the function.', //           6
            ' * @param x - The value.', //              7
            ' */', //                                   8
            'function g(x) {}', //                      9
          ].join('\n'),
        );
        const shown = () => Object.fromEntries(api.inlineLines(inlineDoc.uri).map((l) => [l.line, l.text]));

        await setConfig('inlineTranslation', 'short');
        await waitFor('short', () => Object.keys(shown()).length === 3);
        assert.deepEqual(shown(), {
          0: '[訳]Load the configuration.',
          1: '[訳]trailing note here',
          2: '[訳]First paragraph that is wrapped over two lines.',
        });

        await setConfig('inlineTranslation', 'all');
        await waitFor('all', () => shown()[7] !== undefined);
        assert.equal(shown()[6], '[訳]Summary of the function.');
        assert.equal(shown()[7], '[訳]The value.');

        await vscode.commands.executeCommand('interlinear.toggleInline');
        await waitFor('toggle off', () => Object.keys(shown()).length === 0);
        assert.equal(config().get('inlineTranslation'), 'off');
        await vscode.commands.executeCommand('interlinear.toggleInline');
        await waitFor('toggle on', () => shown()[7] !== undefined);
        assert.equal(config().get('inlineTranslation'), 'all', '直前の範囲に戻る');

        await setConfig('inlineTranslation', 'off');
      },
    ],
    [
      'above: 行末コメント以外は、上の CodeLens に訳文の1行目を押せない文字で出し、CodeLens を切ると short と同じ表示にする',
      async () => {
        const lensDoc = await openTs(
          [
            '// Load the lens settings.', //            0
            '/**', //                                   1
            ' * Summary of the lens target.', //        2
            ' * @param x - The lens value.', //         3
            ' */', //                                   4
            'function h(x) {}', //                      5
            'const b = 2; // trailing lens note', //     6
          ].join('\n'),
        );
        const lenses = async () =>
          (await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', lensDoc.uri)) ?? [];
        const besides = () => Object.fromEntries(api.inlineLines(lensDoc.uri).map((l) => [l.line, l.text]));
        assert.deepEqual(await lenses(), [], 'off のうちは出さない');

        const editorConfig = () => vscode.workspace.getConfiguration('editor');
        await setConfig('inlineTranslation', 'above');
        try {
          let found: vscode.CodeLens[] = [];
          await waitFor(
            'lens titles',
            () => found.length === 2 && found.every((l) => l.command?.title.startsWith('[訳]')),
            10_000,
            async () => {
              found = await lenses();
            },
          );
          assert.deepEqual(
            found.map((l) => [l.range.start.line, l.command?.title]),
            [
              [0, '[訳]Load the lens settings.'],
              [1, '[訳]Summary of the lens target. …'],
            ],
          );
          // tooltip（訳文の全体）は確かめられない。executeCodeLensProvider の結果に戻すときに、VS Code が落とすため
          assert.ok(found.every((l) => l.command?.command === ''), '押せない（コマンドがない）');
          await waitFor('trailing comment beside', () => besides()[6] !== undefined);
          assert.deepEqual(besides(), { 6: '[訳]trailing lens note' }, '右側に出すのは行末コメントだけ');

          await editorConfig().update('codeLens', false, vscode.ConfigurationTarget.Global);
          await waitFor('fallback to short', () => besides()[0] !== undefined);
          assert.deepEqual(besides(), { 0: '[訳]Load the lens settings.', 6: '[訳]trailing lens note' });
          assert.deepEqual(await lenses(), []);
        } finally {
          await editorConfig().update('codeLens', undefined, vscode.ConfigurationTarget.Global);
          await setConfig('inlineTranslation', 'off');
        }
      },
    ],
    [
      'キャッシュ削除コマンドでキャッシュが空になる',
      async () => {
        assert.ok(api.service.cache.size > 0);
        await vscode.commands.executeCommand('interlinear.clearCache');
        assert.equal(api.service.cache.size, 0);
      },
    ],
    [
      'ドキュメント: TypeScript のホバーに、説明文とタグの説明の訳を追加する（シグネチャは重複させない）',
      async () => {
        const docUri = await writeTempTs(DOC_FIXTURE);
        const tsDoc = await vscode.workspace.openTextDocument(docUri);
        await vscode.window.showTextDocument(tsDoc);
        const before = mock.prompts.length;
        // TypeScript のサーバーが起動するまで待つ
        let text = '';
        await waitFor(
          'TypeScript hover',
          () => /\[訳\]Adds two numbers/.test(text),
          60_000,
          async () => {
            text = await hoverText(tsDoc, 8, 1);
          },
        );
        assert.match(text, /\[訳\]Adds two numbers and returns the sum\./);
        assert.match(text, /\*@param\* `a` \u2014 \[訳\]The first number\./);
        assert.equal(text.match(/function add\(/g)?.length, 1, 'シグネチャは元のホバーにだけ出る');
        const docPrompts = mock.prompts.slice(before);
        assert.ok(docPrompts.length >= 2);
        assert.ok(
          docPrompts.every((p) => p.includes('Documentation shown on hover') && p.includes('Symbol: function add(a: number, b: number): number')),
          docPrompts.join('\n'),
        );

        // 2回目はキャッシュから返す
        const count = mock.requests.length;
        assert.match(await hoverText(tsDoc, 8, 1), /\[訳\]Adds two numbers/);
        assert.equal(mock.requests.length, count);

        // コメントの中ではコメントの翻訳だけを出し、ドキュメントの翻訳を重ねない
        const inComment = await hoverText(tsDoc, 1, 5);
        assert.equal(inComment.match(/\[訳\]Adds two numbers/g)?.length, 1, inComment);

        // 設定で無効にできる
        await setConfig('translateDocumentation', false);
        try {
          const off = await hoverText(tsDoc, 8, 1);
          assert.match(off, /Adds two numbers/);
          assert.doesNotMatch(off, /\[訳\]/);
        } finally {
          await setConfig('translateDocumentation', true);
        }
      },
    ],
    [
      'ドキュメント: 字下げのコード例（gopls の形式）は訳さず、行と字下げを元のまま訳文に残す',
      async () => {
        // CI には gopls がないので、gopls と同じ形式の Markdown を返すホバーを登録する
        const provider = vscode.languages.registerHoverProvider('go', {
          provideHover: () => new vscode.Hover(new vscode.MarkdownString(GO_DOC_HOVER)),
        });
        try {
          const goDoc = await vscode.workspace.openTextDocument({ language: 'go', content: 'package main\n\nfunc main() { units.ToFeet(1) }\n' });
          await vscode.window.showTextDocument(goDoc);
          const translation = async () => {
            const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', goDoc.uri, new vscode.Position(2, 16));
            return hovers
              .flatMap((h) => h.contents)
              .map((c) => (typeof c === 'string' ? c : c.value))
              .find((v) => v.includes('[訳]'));
          };
          const expected = [
            '[訳]Use [ToFeet] and [ToMeters] to convert lengths between metric and imperial units.',
            '',
            '\tft := units.ToFeet(3.5)',
            '\tm := units.ToMeters(ft)',
            '',
            '[訳]Both functions accept negative values.',
          ].join('\n');
          const before = mock.prompts.length;
          assert.equal(await translation(), expected);
          const prompts = mock.prompts.slice(before);
          assert.equal(prompts.length, 2, 'コードはモデルに送らない');
          assert.ok(prompts.every((p) => p.includes('Symbol: package units')), prompts.join('\n'));

          // 2回目はキャッシュから同じ訳文を返す
          assert.equal(await translation(), expected);
          assert.equal(mock.prompts.length, before + 2);
        } finally {
          provider.dispose();
        }
      },
    ],
    [
      '自動管理: 未セットアップなら、ホバーに理由とセットアップへのリンクを出す',
      async () => {
        await setConfig('server.mode', 'managed');
        try {
          await waitFor('needsSetup', () => api.server.needsSetup);
          const d = await openTs('// Needs setup first.\nf();');
          const text = await hoverText(d, 0, 5);
          assert.match(text, /Run setup/);
          assert.match(text, /command:interlinear\.setup/);
        } finally {
          await setConfig('server.mode', undefined);
        }
        await waitFor('external again', () => !api.server.needsSetup);
      },
    ],
    [
      '自動管理: 指定した llama-server を空いているポートで起動して翻訳し、再起動コマンドで起動し直す',
      async () => {
        const fake = await writeFakeServer();
        await setConfig('server.llamaServerPath', fake);
        await setConfig('server.modelPath', '/models/fake-managed.gguf');
        await setConfig('server.mode', 'managed');
        try {
          await waitFor('managed ready', () => !api.server.needsSetup);
          const d = await openTs('// Managed server comment.\nf();');
          const first = await hoverText(d, 0, 5);
          assert.match(first, /\[自動管理:\d+\]/);
          assert.match(first, /fake-managed/);
          assert.deepEqual(api.service.serverState, { status: 'ok', model: 'fake-managed' });
          const pid = /\[自動管理:(\d+)\]/.exec(first)?.[1];

          await vscode.commands.executeCommand('interlinear.restartServer');
          assert.equal(api.service.serverState.status, 'ok');
          // 別のコメントを訳させて、新しいプロセスが応答していることを確かめる
          const d2 = await openTs('// Another managed comment.\nf();');
          const second = await hoverText(d2, 0, 5);
          const pid2 = /\[自動管理:(\d+)\]/.exec(second)?.[1];
          assert.ok(pid && pid2 && pid !== pid2, `${pid} → ${pid2}`);
        } finally {
          await setConfig('server.mode', undefined);
          await setConfig('server.llamaServerPath', undefined);
          await setConfig('server.modelPath', undefined);
        }
      },
    ],
    [
      '接続先で別のアプリが動いているときは、llama-server ではないと伝える',
      async () => {
        const other = http.createServer((_req, res) => {
          res.setHeader('content-type', 'text/html');
          res.end('<html>another project</html>');
        });
        await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
        try {
          await setConfig('endpoint', `http://127.0.0.1:${(other.address() as AddressInfo).port}`);
          const text = await hoverText(doc, 4, 6);
          assert.match(text, /is not llama-server/);
        } finally {
          await setConfig('endpoint', mock.url);
          await new Promise<void>((resolve) => other.close(() => resolve()));
        }
      },
    ],
    [
      'サーバーに接続できないときは、ホバーに理由を出す',
      async () => {
        await mock.close();
        const text = await hoverText(doc, 4, 6);
        assert.match(text, /Translation failed/);
        assert.match(text, /Cannot connect/);
        assert.equal(api.service.serverState.status, 'down');
      },
    ],
  ];

  // 本物の llama-server を相手にした確認（INTERLINEAR_E2E_ENDPOINT を指定したときだけ）
  const e2eEndpoint = process.env.INTERLINEAR_E2E_ENDPOINT;
  if (e2eEndpoint) {
    tests.push([
      `E2E: ${e2eEndpoint} の実モデルでホバーに日本語訳が出る`,
      async () => {
        await setConfig('endpoint', e2eEndpoint);
        const e2eDoc = await openTs(
          [
            '/**',
            ' * Returns the number of listeners listening for the event named `eventName`.',
            ' *',
            ' * @param eventName - The name of the event being listened for.',
            ' */',
            'declare function listenerCount(eventName: string): number;',
          ].join('\n'),
        );
        const started = Date.now();
        const text = await hoverText(e2eDoc, 1, 6);
        const elapsed = Date.now() - started;
        console.log(`    ${elapsed} ms\n${text.replace(/^/gm, '    | ')}`);
        assert.match(text, /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u);
        assert.match(text, /`eventName`/);
        assert.match(text, /@param eventName - /);
        assert.equal(api.service.serverState.status, 'ok');
      },
    ]);
    tests.push([
      `E2E: ${e2eEndpoint} の実モデルで、TypeScript 標準ライブラリのドキュメント（JSON.stringify）が訳される`,
      async () => {
        await setConfig('endpoint', e2eEndpoint);
        const uri = await writeTempTs('const s = JSON.stringify({ a: 1 }, null, 2);\n');
        const e2eDoc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(e2eDoc);
        const col = e2eDoc.lineAt(0).text.indexOf('stringify') + 2;
        let text = '';
        const started = Date.now();
        await waitFor(
          'translated documentation',
          () => /Local translation/.test(text),
          120_000,
          async () => {
            text = await hoverText(e2eDoc, 0, col);
          },
        );
        console.log(`    ${Date.now() - started} ms（TypeScript の起動待ちを含む）\n${text.replace(/^/gm, '    | ')}`);
        const translated = text.slice(text.lastIndexOf('```') + 3);
        assert.match(translated, /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u);
        assert.match(translated, /\*@param\* `value` — /);
        // 2回目はキャッシュから即座に返る
        const t2 = Date.now();
        await hoverText(e2eDoc, 0, col);
        console.log(`    2回目: ${Date.now() - t2} ms`);
      },
    ]);
  }

  const realServer = process.env.INTERLINEAR_REAL_LLAMA_SERVER;
  const realModel = process.env.INTERLINEAR_REAL_MODEL;
  if (realServer && realModel) {
    tests.push([
      `実モデル（自動管理）: ${path.basename(realModel)} を拡張が起動して、日本語に訳す`,
      async () => {
        await setConfig('server.llamaServerPath', realServer);
        await setConfig('server.modelPath', realModel);
        await setConfig('server.mode', 'managed');
        try {
          const d = await openTs('// Returns the number of listeners for the event.\nf();');
          const started = Date.now();
          const text = await hoverText(d, 0, 5);
          console.log(`    ${Date.now() - started} ms（モデルの読み込みを含む）\n${text.replace(/^/gm, '    | ')}`);
          assert.match(text, /[\p{Script=Hiragana}\p{Script=Han}]/u);
        } finally {
          await setConfig('server.mode', undefined);
          await setConfig('server.llamaServerPath', undefined);
          await setConfig('server.modelPath', undefined);
        }
      },
    ]);
  }

  // 実モデルで訳した状態を表示し、外から撮影されるのを待つ（INTERLINEAR_SCREENSHOT_DIR を指定したときだけ）。
  // 撮影する側（scripts/screenshots.sh）は、ready-<名前> ができたら画面を撮って <名前>.png を置く
  const shotDir = process.env.INTERLINEAR_SCREENSHOT_DIR;
  if (e2eEndpoint && shotDir) {
    const shoot = async (name: string) => {
      await sleep(1000);
      await writeFile(path.join(shotDir, `ready-${name}`), '');
      await waitFor(`screenshot (${name})`, () => existsSync(path.join(shotDir, `${name}.png`)), 30_000);
    };
    // 拡張の場所（ext.extensionPath）から探さないのは、INTERLINEAR_EXTENSION_PATH で VSIX の中身を読み込むと、そこに test/ がないため
    const fixture = (name: string) => vscode.Uri.file(path.resolve(__dirname, '..', 'test', 'fixtures', name));
    const showInline = async (uri: vscode.Uri, mode: 'short' | 'all') => {
      await setConfig('inlineTranslation', mode);
      await sleep(500);
      await waitFor(`translations (${mode})`, () => api.service.queue.pending === 0 && api.inlineLines(uri).length > 0, 120_000);
    };
    /** above にして、コメントの上の CodeLens がすべて訳文になるまで待つ */
    const showAbove = async (uri: vscode.Uri) => {
      await setConfig('inlineTranslation', 'above');
      await sleep(500);
      let titles: string[] = [];
      await waitFor(
        'translations (above)',
        () => api.service.queue.pending === 0 && titles.length > 0 && titles.every((t) => !t.startsWith('$(')),
        120_000,
        async () => {
          const lenses = (await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', uri)) ?? [];
          titles = lenses.map((l) => l.command?.title ?? '');
        },
      );
    };

    tests.push([
      'スクリーンショット: test/fixtures/edge-cases.ts の、コメントの上と右の訳文（見た目の確認用）',
      async () => {
        await setConfig('endpoint', e2eEndpoint);
        const sample = fixture('edge-cases.ts');
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(sample));
        await showAbove(sample);
        await shoot('inline-above');
        for (const mode of ['short', 'all'] as const) {
          await showInline(sample, mode);
          await shoot(`inline-${mode}`);
        }
        await setConfig('inlineTranslation', 'off');
      },
    ]);

    // README の画像。en は英語の README 用（日本語のコメントを英語に訳す）、ja は日本語の README 用（英語のコメントを日本語に訳す）。
    // 既定で ja を撮らないのは、テスト用の VS Code が英語で表示されるため。撮り直すと、ホバーの下の「ローカル翻訳」などが英語になってしまう
    const readmeLangs = (process.env.INTERLINEAR_SCREENSHOT_LANGS ?? 'en').split(',');
    const readmeShots = [
      // 英語版のドキュメントのホバーに fixture の関数を使うのは、標準ライブラリのドキュメントは英語で、英語には訳さないため
      { lang: 'en', fixture: 'showcase-ja.ts', suffix: '.en', comment: '待ち時間は', doc: { line: 'await sleep(', word: 'sleep' } },
      // 説明の短い Math.random にするのは、ホバーの高さに上限があり、長い説明だと訳文がスクロールの先に隠れるため
      { lang: 'ja', fixture: 'showcase.ts', suffix: '', comment: 'The delay doubles', doc: { line: 'Math.random', word: 'random' } },
    ].filter((s) => readmeLangs.includes(s.lang));
    const translated = /Local translation|ローカル翻訳/;

    tests.push([
      `スクリーンショット: README 用の、コメントの上と右の訳文とホバー（${readmeShots.map((s) => s.fixture).join('、')}）`,
      async () => {
        await setConfig('endpoint', e2eEndpoint);
        // 前のテストのタブ、通知、サイドバーを写さない
        await closeAllEditors();
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
        await vscode.commands.executeCommand('workbench.action.closePanel');
        await vscode.commands.executeCommand('notifications.clearAll');
        const look: Array<[section: string, key: string, value: unknown]> = [
          ['editor', 'minimap.enabled', false],
          ['editor', 'lightbulb.enabled', 'off'],
          ['breadcrumbs', 'enabled', false], // 開発用のフォルダのパスを写さない
          ['git', 'decorations.enabled', false],
          // 撮影用に広げたウィンドウの幅に合わせ、訳文をなるべく省略せずに見せる
          ['interlinear', 'inlineMaxWidth', 170],
        ];
        for (const [section, key, value] of look) {
          await vscode.workspace.getConfiguration(section).update(key, value, vscode.ConfigurationTarget.Global);
        }
        const targetLanguage = config().inspect('targetLanguage')?.globalValue;
        // テーマを比べるときは、INTERLINEAR_SCREENSHOT_THEMES にカンマ区切りで指定する（画像の名前にテーマ名が付く）
        const themes = process.env.INTERLINEAR_SCREENSHOT_THEMES?.split(',') ?? ['Dark Modern'];
        try {
          for (const shot of readmeShots) {
            await setConfig('targetLanguage', shot.lang);
            const sample = fixture(shot.fixture);
            const open = async () => vscode.window.showTextDocument(await vscode.workspace.openTextDocument(sample));
            for (const theme of themes) {
              await vscode.workspace.getConfiguration('workbench').update('colorTheme', theme, vscode.ConfigurationTarget.Global);
              const suffix = `${themes.length > 1 ? `-${theme.toLowerCase().replace(/\W+/g, '')}` : ''}${shot.suffix}`;
              await closeAllEditors();
              const editor = await open();
              // 開き直しても前のカーソル位置が戻るので、先頭に置く
              editor.selection = new vscode.Selection(0, 0, 0, 0);
              const lineOf = (text: string) => editor.document.getText().split('\n').findIndex((l) => l.includes(text));

              // README の冒頭では、既定の above を見せる。all は、右側に出す表示の例として README の後ろで使う
              await showAbove(sample);
              await shoot(`readme-inline-above${suffix}`);
              await showInline(sample, 'all');
              await shoot(`readme-inline-all${suffix}`);
              await setConfig('inlineTranslation', 'short');

              const comment = new vscode.Position(lineOf(shot.comment), 8);
              let text = '';
              await waitFor('comment hover', () => translated.test(text), 60_000, async () => {
                text = await hoverText(editor.document, comment.line, comment.character);
              });
              await showHoverAt(editor, comment);
              await shoot(`readme-hover${suffix}`);

              const docLine = lineOf(shot.doc.line);
              const doc = new vscode.Position(docLine, editor.document.lineAt(docLine).text.indexOf(shot.doc.word) + 2);
              text = '';
              await waitFor('documentation hover', () => translated.test(text), 120_000, async () => {
                text = await hoverText(editor.document, doc.line, doc.character);
              });
              // 開き直すのは、コマンドで開いたホバーはカーソルを動かしても閉じず、次のホバーが出ないため
              await closeAllEditors();
              await showHoverAt(await open(), doc);
              await shoot(`readme-doc-hover${suffix}`);
              await setConfig('inlineTranslation', 'off');
            }
          }
        } finally {
          await setConfig('targetLanguage', targetLanguage);
          await setConfig('inlineTranslation', 'off');
          await vscode.workspace.getConfiguration('workbench').update('colorTheme', undefined, vscode.ConfigurationTarget.Global);
          for (const [section, key] of look) {
            await vscode.workspace.getConfiguration(section).update(key, undefined, vscode.ConfigurationTarget.Global);
          }
        }
      },
    ]);
  }

  const failures: string[] = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ✔ ${name}`);
    } catch (e) {
      console.log(`  ✖ ${name}\n${e instanceof Error ? e.stack : String(e)}`);
      failures.push(name);
    }
  }
  await mock.close().catch(() => {});
  console.log(`\n${tests.length - failures.length}/${tests.length} passed`);
  if (failures.length > 0) throw new Error(`${failures.length} test(s) failed`);
}
