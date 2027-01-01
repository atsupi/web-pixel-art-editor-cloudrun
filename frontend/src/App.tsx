// src/App.tsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  DEFAULT_PALETTE,
  type EncodingFormat,
  type PixelArtData,
  encodePixels,
  decodePixels,
} from './utils/encoder';
import { floodFill } from './utils/floodFill';
import { usePixelHistory } from './hooks/usePixelHistory';
import {
  type StoredExample,
  generatePixelArt,
  fetchExamples,
  saveExample,
  deleteExample,
} from './api/pixelArtApi';
import { PixelThumbnail } from './components/PixelThumbnail';
import { FileToolbar } from "./components/FileToolbar";
import type { ParsedPixelArt } from "./utils/pixelFileFormat";

export type EditorTool = 'pen' | 'fill' | 'eyedropper';

export function App() {
  const { pixels, canUndo, canRedo, commit, undo, redo } = usePixelHistory(
    Array(1024).fill(0)
  );

  const [draftPixels, setDraftPixels] = useState<number[] | null>(null);
  const draftPixelsRef = useRef<number[] | null>(null);
  const isDrawingRef = useRef<boolean>(false);

  const [tool, setTool] = useState<EditorTool>('pen');
  const [palette, setPalette] = useState<string[]>(DEFAULT_PALETTE);
  const [selectedColor, setSelectedColor] = useState<number>(8);
  const [name, setName] = useState<string>('untitled_sprite');
  const [comment, setComment] = useState<string>('');
  const [encoding, setEncoding] = useState<EncodingFormat>('base64');

  // AI生成 & Few-Shotストック用ステート
  const [prompt, setPrompt] = useState<string>('');
  const [fewShotCount, setFewShotCount] = useState<number>(4);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isSavingExample, setIsSavingExample] = useState<boolean>(false);
  const [examples, setExamples] = useState<StoredExample[]>([]);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const displayPixels = draftPixels ?? pixels;

  // 初回マウント時の Few-Shot 一覧取得
  useEffect(() => {
    let isCancelled = false;
    fetchExamples()
      .then((list) => {
        if (!isCancelled) setExamples(list);
      })
      .catch(() => {
        // バックエンド未起動時もローカルエディタ単体で動作するよう無視
      });
    return () => {
      isCancelled = true;
    };
  }, []);

  const reloadExamples = useCallback(async () => {
    try {
      const list = await fetchExamples();
      setExamples(list);
    } catch {
      // 無視
    }
  }, []);

  /**
   * キャンバス上のピクセル押下時の処理（選択中ツールに応じて分岐）
   */
  const handlePixelMouseDown = (index: number, e: React.MouseEvent) => {
    // 右クリックはどのツール選択中でも即座にスポイトとして動作
    if (e.button === 2) {
      e.preventDefault();
      const picked = displayPixels[index];
      if (picked !== undefined) setSelectedColor(picked);
      return;
    }

    if (tool === 'eyedropper') {
      const picked = displayPixels[index];
      if (picked !== undefined) setSelectedColor(picked);
      setTool('pen'); // 色を取得したらすぐ描けるようペンに戻す
      return;
    }
    if (tool === 'fill') {
      const filled = floodFill(pixels, index, selectedColor);
      commit(filled);
      return;
    }

    // ペンツール: ストローク開始
    isDrawingRef.current = true;
    const next = [...pixels];
    next[index] = selectedColor;
    draftPixelsRef.current = next;
    setDraftPixels(next);
  };

  const continueStroke = (index: number) => {
    if (tool !== 'pen' || !isDrawingRef.current || !draftPixelsRef.current) return;
    if (draftPixelsRef.current[index] === selectedColor) return;

    const next = [...draftPixelsRef.current];
    next[index] = selectedColor;
    draftPixelsRef.current = next;
    setDraftPixels(next);
  };

  const finishStroke = useCallback(() => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const finalDraft = draftPixelsRef.current;
    draftPixelsRef.current = null;
    setDraftPixels(null);

    if (finalDraft) {
      commit(finalDraft);
    }
  }, [commit]);

  useEffect(() => {
    window.addEventListener('mouseup', finishStroke);
    return () => window.removeEventListener('mouseup', finishStroke);
  }, [finishStroke]);

  // キーボードショートカット (Undo/Redo + ツール切替 P / G / I)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (
        activeTag === 'input' ||
        activeTag === 'textarea' ||
        (document.activeElement as HTMLElement)?.isContentEditable
      ) {
        if (activeTag === 'input') {
          const inputType = (document.activeElement as HTMLInputElement).type;
          if (['text', 'search', 'url', 'email', 'password', 'number'].includes(inputType)) {
            return;
          }
        } else {
          return;
        }
      }

      const key = e.key.toLowerCase();
      const isMod = e.ctrlKey || e.metaKey;

      // 修飾キーなしの単キーショートカット（ツール切替）
      if (!isMod && !e.altKey && !e.shiftKey) {
        if (key === 'p') {
          setTool('pen');
          return;
        }
        if (key === 'g') {
          setTool('fill');
          return;
        }
        if (key === 'i') {
          setTool('eyedropper');
          return;
        }
      }

      if (!isMod) return;

      if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (canRedo && !isDrawingRef.current) {
          e.preventDefault();
          redo();
        }
        return;
      }
      if (key === 'z' && !e.shiftKey) {
        if (canUndo && !isDrawingRef.current) {
          e.preventDefault();
          undo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canUndo, canRedo, undo, redo]);

  const handlePaletteColorChange = (index: number, newHex: string) => {
    setPalette((prev) => {
      const next = [...prev];
      next[index] = newHex.toUpperCase();
      return next;
    });
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || isGenerating) return;

    setIsGenerating(true);
    setStatusMessage(null);
    try {
      const generated = await generatePixelArt(trimmed, fewShotCount);
      const decodedPixels = decodePixels(generated.data, generated.encoding);
      setName(generated.name || 'ai_sprite');
      setComment('');
      setPalette(generated.palette);
      setEncoding(generated.encoding);
      commit(decodedPixels);
      setStatusMessage({
        type: 'ok',
        text: `「${trimmed}」を生成しました。必要に応じてドットを手直しし、コメントを添えてFew-Shotに登録できます。`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成エラーが発生しました';
      setStatusMessage({ type: 'err', text: msg });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRegisterFewShot = async () => {
    if (isSavingExample) return;
    setIsSavingExample(true);
    setStatusMessage(null);

    try {
      const payload: PixelArtData = {
        name: name.trim() || 'untitled_sprite',
        comment: comment.trim(),
        width: 32,
        height: 32,
        palette,
        encoding: 'base64',
        data: encodePixels(pixels, 'base64'),
      };
      await saveExample(payload);
      await reloadExamples();
      setStatusMessage({
        type: 'ok',
        text: `「${payload.name}」をFew-Shot成功例に登録しました（次回生成時から自動参照されます）。`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '登録エラーが発生しました';
      setStatusMessage({ type: 'err', text: msg });
    } finally {
      setIsSavingExample(false);
    }
  };

  const handleLoadExampleToCanvas = (ex: StoredExample) => {
    try {
      const decoded = decodePixels(ex.data, ex.encoding);
      setName(ex.name);
      setComment(ex.comment);
      setPalette(ex.palette);
      setEncoding(ex.encoding);
      commit(decoded);
      setStatusMessage({ type: 'ok', text: `ストック「${ex.name}」をキャンバスに読み込みました。` });
    } catch {
      setStatusMessage({ type: 'err', text: 'ストックデータのデコードに失敗しました。' });
    }
  };

  const handleDeleteExample = async (id: string, targetName: string) => {
    try {
      await deleteExample(id);
      setExamples((prev) => prev.filter((item) => item.id !== id));
      setStatusMessage({ type: 'ok', text: `「${targetName}」をストックから削除しました。` });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '削除に失敗しました';
      setStatusMessage({ type: 'err', text: msg });
    }
  };

  const handleFileImport = (parsed: ParsedPixelArt) => {
    setName(parsed.meta.name);
    setComment(parsed.meta.comment);
    setPalette(parsed.meta.palette);
    setEncoding(parsed.meta.encoding);
    commit(parsed.pixels);
    setStatusMessage({
      type: 'ok',
      text: `「${parsed.meta.name || 'pixel-art'}」を読み込みました。`,
    });
  };

  const canvasCursor =
    tool === 'eyedropper' ? 'copy' : tool === 'fill' ? 'cell' : 'crosshair';

  return (
    <div style={{ fontFamily: 'sans-serif', maxWidth: '880px', margin: '20px auto', padding: '0 16px' }}>
      <h1>32x32 Pixel Art Editor &amp; AI Generator</h1>

      {/* プロンプト生成フォーム */}
      <form
        onSubmit={handleGenerate}
        style={{
          display: 'flex',
          gap: '8px',
          flexWrap: 'wrap',
          alignItems: 'center',
          padding: '12px',
          marginBottom: '16px',
          backgroundColor: '#f5f7fa',
          border: '1px solid #d0d7de',
          borderRadius: '6px',
        }}
      >
        <input
          type="text"
          aria-label="AI Prompt"
          placeholder="生成したいドット絵のお題を入力 (例: 赤いポーションの瓶, 炎の剣)"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={isGenerating}
          style={{ flex: 1, minWidth: '240px', padding: '8px 10px', fontSize: '14px' }}
        />
        <label style={{ fontSize: '13px', display: 'flex', alignItems: 'center', gap: '4px' }}>
          Few-Shot件数:
          <select
            value={fewShotCount}
            onChange={(e) => setFewShotCount(Number(e.target.value))}
            disabled={isGenerating}
            style={{ padding: '6px' }}
          >
            {[0, 1, 2, 3, 4, 5, 6, 8].map((n) => (
              <option key={n} value={n}>
                {n}件
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={isGenerating || !prompt.trim()}
          style={{
            padding: '8px 18px',
            fontWeight: 'bold',
            backgroundColor: isGenerating ? '#8c959f' : '#0969da',
            color: '#fff',
            border: 'none',
            borderRadius: '4px',
            cursor: isGenerating ? 'wait' : 'pointer',
          }}
        >
          {isGenerating ? '生成中...' : 'AIで生成'}
        </button>
      </form>

      {/* ステータスメッセージ */}
      {statusMessage && (
        <div
          role="status"
          style={{
            padding: '8px 12px',
            marginBottom: '16px',
            borderRadius: '4px',
            fontSize: '13px',
            backgroundColor: statusMessage.type === 'ok' ? '#dafbe1' : '#ffebe9',
            border: `1px solid ${statusMessage.type === 'ok' ? '#4ac26b' : '#ff8182'}`,
            color: statusMessage.type === 'ok' ? '#116329' : '#cf222e',
          }}
        >
          {statusMessage.text}
        </div>
      )}

      {/* メインエディタ領域 */}
      <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
        {/* 32x32 キャンバス */}
        <div
          role="grid"
          aria-label="Pixel Canvas"
          onContextMenu={(e) => e.preventDefault()}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(32, 14px)',
            gridTemplateRows: 'repeat(32, 14px)',
            border: '2px solid #333',
            userSelect: 'none',
            cursor: canvasCursor,
          }}
        >
          {displayPixels.map((colorIdx, idx) => (
            <div
              key={idx}
              data-testid={`pixel-${idx}`}
              onMouseDown={(e) => handlePixelMouseDown(idx, e)}
              onMouseEnter={() => continueStroke(idx)}
              style={{
                width: '14px',
                height: '14px',
                backgroundColor: palette[colorIdx],
                boxSizing: 'border-box',
                border: '0.5px solid rgba(128,128,128,0.15)',
              }}
            />
          ))}
        </div>

        {/* コントロールパネル */}
        <div style={{ flex: 1, minWidth: '280px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* 描画ツール選択バー */}
          <div>
            <span style={{ display: 'block', fontWeight: 'bold', marginBottom: '6px' }}>Tools</span>
            <div style={{ display: 'flex', gap: '6px' }}>
              {(
                [
                  { id: 'pen', label: 'ペン (P)' },
                  { id: 'fill', label: '塗りつぶし (G)' },
                  { id: 'eyedropper', label: 'スポイト (I)' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={tool === item.id}
                  onClick={() => setTool(item.id)}
                  style={{
                    flex: 1,
                    padding: '6px 8px',
                    fontSize: '13px',
                    fontWeight: tool === item.id ? 'bold' : 'normal',
                    backgroundColor: tool === item.id ? '#24292f' : '#f6f8fa',
                    color: tool === item.id ? '#fff' : '#24292f',
                    border: '1px solid #d0d7de',
                    borderRadius: '4px',
                    cursor: 'pointer',
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* 16色パレット */}
          <div>
            <label style={{ display: 'block', fontWeight: 'bold', marginBottom: '8px' }}>
              16-Color Palette (Index: {selectedColor})
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: '6px' }}>
              {palette.map((hex, idx) => (
                <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  <button
                    type="button"
                    aria-label={`Select color ${idx}`}
                    onClick={() => setSelectedColor(idx)}
                    style={{
                      width: '28px',
                      height: '28px',
                      backgroundColor: hex,
                      border: selectedColor === idx ? '3px solid #000' : '1px solid #ccc',
                      outline: selectedColor === idx ? '2px solid #fff' : 'none',
                      cursor: 'pointer',
                    }}
                  />
                  <input
                    type="color"
                    value={hex}
                    onChange={(e) => handlePaletteColorChange(idx, e.target.value)}
                    style={{ width: '28px', height: '14px', padding: 0, border: 'none', marginTop: '2px' }}
                    title={`Edit color ${idx}`}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* メタデータ入力 */}
          <div>
            <label htmlFor="sprite-name" style={{ display: 'block', fontWeight: 'bold' }}>
              Name
            </label>
            <input
              id="sprite-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              style={{ width: '100%', padding: '6px', boxSizing: 'border-box' }}
            />
          </div>

          <div>
            <label htmlFor="sprite-comment" style={{ display: 'block', fontWeight: 'bold' }}>
              Comment / 成功ポイント ({comment.length}/150)
            </label>
            <textarea
              id="sprite-comment"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={150}
              placeholder="例: 輪郭線がくっきりしていて配色のコントラストが良い"
              style={{ width: '100%', padding: '6px', boxSizing: 'border-box' }}
            />
          </div>

          {/* Few-Shot 登録ボタン */}
          <button
            type="button"
            onClick={handleRegisterFewShot}
            disabled={isSavingExample}
            style={{
              padding: '10px 16px',
              fontWeight: 'bold',
              backgroundColor: '#1a7f37',
              color: '#fff',
              border: 'none',
              borderRadius: '4px',
              cursor: isSavingExample ? 'wait' : 'pointer',
            }}
          >
            {isSavingExample ? '登録中...' : '★ 成功例としてFew-Shotに登録'}
          </button>

          {/* Undo / Redo */}
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" onClick={undo} disabled={!canUndo} style={{ padding: '6px 12px', flex: 1 }}>
              Undo (Ctrl+Z)
            </button>
            <button type="button" onClick={redo} disabled={!canRedo} style={{ padding: '6px 12px', flex: 1 }}>
              Redo (Ctrl+Y)
            </button>
          </div>

          {/* エンコード形式選択 */}
          <div>
            <span style={{ display: 'block', fontWeight: 'bold', marginBottom: '4px' }}>Pixel Encoding</span>
            <label style={{ marginRight: '16px' }}>
              <input
                type="radio"
                name="encoding"
                value="hex"
                checked={encoding === 'hex'}
                onChange={() => setEncoding('hex')}
              />
              Hex (1024 chars)
            </label>
            <label>
              <input
                type="radio"
                name="encoding"
                value="base64"
                checked={encoding === 'base64'}
                onChange={() => setEncoding('base64')}
              />
              Base64 (684 chars)
            </label>
          </div>

                    {/* ローカルファイル入出力・クリア */}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <FileToolbar
              name={name}
              comment={comment}
              palette={palette}
              pixels={pixels}
              encoding={encoding}
              onImport={handleFileImport}
              onError={(msg) => setStatusMessage({ type: 'err', text: msg })}
            />
            <button
              type="button"
              onClick={() => commit(Array(1024).fill(0))}
              style={{ padding: '8px 14px', marginLeft: 'auto' }}
            >
              Clear
            </button>
          </div>
        </div>
      </div>

      {/* 登録済み Few-Shot ストック一覧 */}
      <hr style={{ margin: '28px 0 20px', border: 'none', borderTop: '1px solid #d0d7de' }} />
      <section aria-label="Few-Shot Examples Stock">
        <h2 style={{ fontSize: '18px', marginBottom: '12px' }}>
          登録済み Few-Shot ストック ({examples.length} / 100件)
        </h2>

        {examples.length === 0 ? (
          <p style={{ color: '#57606a', fontSize: '14px' }}>
            まだ成功例が登録されていません。生成または手描きした作品にコメントを付けて「★ 成功例としてFew-Shotに登録」を押すとここに蓄積されます。
          </p>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              gap: '12px',
            }}
          >
            {examples.map((ex) => (
              <div
                key={ex.id}
                style={{
                  display: 'flex',
                  gap: '10px',
                  padding: '10px',
                  border: '1px solid #d0d7de',
                  borderRadius: '6px',
                  backgroundColor: '#fff',
                  alignItems: 'flex-start',
                }}
              >
                <PixelThumbnail data={ex.data} encoding={ex.encoding} palette={ex.palette} size={64} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 'bold',
                      fontSize: '14px',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                    title={ex.name}
                  >
                    {ex.name}
                  </div>
                  <div
                    style={{
                      fontSize: '12px',
                      color: '#57606a',
                      marginTop: '4px',
                      minHeight: '32px',
                      wordBreak: 'break-word',
                    }}
                  >
                    {ex.comment || '（コメントなし）'}
                  </div>
                  <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                    <button
                      type="button"
                      onClick={() => handleLoadExampleToCanvas(ex)}
                      style={{ fontSize: '11px', padding: '3px 8px', cursor: 'pointer' }}
                    >
                      読込
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteExample(ex.id, ex.name)}
                      style={{
                        fontSize: '11px',
                        padding: '3px 8px',
                        color: '#cf222e',
                        cursor: 'pointer',
                      }}
                    >
                      削除
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default App;
