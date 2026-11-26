import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, placeholder as cmPlaceholder, drawSelection, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { ContentFormat } from '@moiradi/theme-sdk';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface CodeMirrorEditorHandle {
  readonly insertWrap: (before: string, after: string, fallbackText: string) => void;
  readonly insertText: (text: string) => void;
  readonly focus: () => void;
}

export interface CodeMirrorEditorProps {
  readonly value: string;
  readonly format: ContentFormat;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly minHeightPx: number;
  readonly onChange: (next: string) => void;
}

const moiradiHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700', color: 'var(--mr-text)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--mr-text-muted)' },
  { tag: tags.link, color: 'var(--mr-accent)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--mr-accent)' },
  { tag: tags.monospace, fontFamily: 'var(--mr-font-mono)', color: 'var(--mr-accent)' },
  { tag: tags.quote, color: 'var(--mr-text-muted)', fontStyle: 'italic' },
  { tag: tags.meta, color: 'var(--mr-text-muted)' },
  { tag: tags.processingInstruction, color: 'var(--mr-text-muted)' },
]);

function createMoiradiTheme(minHeightPx: number) {
  return EditorView.theme({
    '&': {
      backgroundColor: 'var(--mr-surface)',
      color: 'var(--mr-text)',
      fontSize: '0.875rem',
      fontFamily: 'var(--mr-font-mono)',
      borderRadius: 'var(--mr-radius-sm)',
      border: '1px solid var(--mr-border)',
    },
    '&.cm-focused': {
      outline: '2px solid color-mix(in srgb, var(--mr-accent) 40%, transparent)',
      outlineOffset: '-1px',
      borderColor: 'var(--mr-accent)',
    },
    '.cm-scroller': {
      minHeight: `${minHeightPx}px`,
      maxHeight: '32rem',
      overflow: 'auto',
      lineHeight: '1.65',
      fontFamily: 'var(--mr-font-mono)',
    },
    '.cm-content': {
      padding: '0.75rem 0.875rem',
      caretColor: 'var(--mr-accent)',
    },
    '.cm-line': {
      padding: '0',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--mr-accent)',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--mr-accent) 22%, transparent)',
    },
    '.cm-placeholder': {
      color: 'var(--mr-text-muted)',
      opacity: '0.75',
    },
  });
}

const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor({ value, format, placeholder, disabled, minHeightPx, onChange }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const formatCompartment = useRef(new Compartment());
    const placeholderCompartment = useRef(new Compartment());
    const readOnlyCompartment = useRef(new Compartment());

    // Mount CodeMirror once on the client
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional one-time mount; dynamic props sync via compartments
    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;

      const state = EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          bracketMatching(),
          EditorView.lineWrapping,
          keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          syntaxHighlighting(moiradiHighlight),
          createMoiradiTheme(minHeightPx),
          formatCompartment.current.of(
            format === 'markdown' ? markdown({ base: markdownLanguage }) : [],
          ),
          placeholderCompartment.current.of(cmPlaceholder(placeholder)),
          readOnlyCompartment.current.of(EditorState.readOnly.of(disabled)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      });

      const view = new EditorView({ state, parent: host });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
    }, []);

    // Sync external value mutations (convert, delete attachment, clear on submit)
    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      const current = view.state.doc.toString();
      if (current !== value) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        });
      }
    }, [value]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: formatCompartment.current.reconfigure(
          format === 'markdown' ? markdown({ base: markdownLanguage }) : [],
        ),
      });
    }, [format]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: placeholderCompartment.current.reconfigure(cmPlaceholder(placeholder)),
      });
    }, [placeholder]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(disabled)),
      });
    }, [disabled]);

    useImperativeHandle(
      ref,
      () => ({
        insertWrap(before: string, after: string, fallbackText: string) {
          const view = viewRef.current;
          if (!view) return;
          const { from, to } = view.state.selection.main;
          const selected = view.state.sliceDoc(from, to) || fallbackText;
          const inserted = `${before}${selected}${after}`;
          view.dispatch({
            changes: { from, to, insert: inserted },
            selection: {
              anchor: from + before.length,
              head: from + before.length + selected.length,
            },
          });
          view.focus();
        },
        insertText(text: string) {
          const view = viewRef.current;
          if (!view) return;
          const { from, to } = view.state.selection.main;
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length },
          });
          view.focus();
        },
        focus() {
          viewRef.current?.focus();
        },
      }),
      [],
    );

    return <div ref={containerRef} className="w-full" data-testid="cm-editor" />;
  },
);

export default CodeMirrorEditor;
