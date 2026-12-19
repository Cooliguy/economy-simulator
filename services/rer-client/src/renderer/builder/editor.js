// The Lua script editor used by the builder (CodeMirror 6 with the Lua mode and a dark theme).
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { StreamLanguage, HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { tags as t } from '@lezer/highlight';

const theme = EditorView.theme(
	{
		'&': { color: '#e3e5ea', backgroundColor: '#1e1f24' },
		'.cm-content': { caretColor: '#fff' },
		'.cm-cursor, .cm-dropCursor': { borderLeftColor: '#fff' },
		'&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#264f78 !important' },
		'.cm-gutters': { backgroundColor: '#1a1b20', color: '#6c7280', border: 'none' },
		'.cm-activeLine': { backgroundColor: '#25272d' },
		'.cm-activeLineGutter': { backgroundColor: '#25272d', color: '#c9ccd3' },
		'.cm-matchingBracket': { backgroundColor: '#3a4a5a', outline: 'none' },
		'.cm-searchMatch': { backgroundColor: '#5c4a17' },
		'.cm-panels': { backgroundColor: '#24272e', color: '#e3e5ea' },
		'.cm-tooltip': { backgroundColor: '#24272e', border: '1px solid #3a3f4a' },
		'.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: '#17405f' },
	},
	{ dark: true },
);

const highlight = HighlightStyle.define([
	{ tag: t.keyword, color: '#f08f6a' },
	{ tag: [t.controlKeyword, t.operatorKeyword], color: '#f08f6a' },
	{ tag: [t.string, t.special(t.string)], color: '#a8d58a' },
	{ tag: t.number, color: '#f5c66b' },
	{ tag: [t.bool, t.null, t.atom], color: '#f5c66b' },
	{ tag: t.comment, color: '#7d8590', fontStyle: 'italic' },
	{ tag: [t.function(t.variableName), t.standard(t.variableName)], color: '#7cc7ff' },
	{ tag: t.variableName, color: '#e3e5ea' },
	{ tag: t.operator, color: '#d2d6de' },
	{ tag: t.bracket, color: '#b9bec8' },
]);

/**
 * Create an editor in `parent`. onChange(text) runs after every edit.
 * Returns { view, getText(), focus(), destroy() }.
 */
export function createScriptEditor(parent, text, onChange) {
	const view = new EditorView({
		parent,
		state: EditorState.create({
			doc: text,
			extensions: [
				basicSetup,
				keymap.of([indentWithTab]),
				indentUnit.of('  '),
				EditorState.tabSize.of(2),
				StreamLanguage.define(lua),
				theme,
				syntaxHighlighting(highlight),
				EditorView.updateListener.of((u) => {
					if (u.docChanged) onChange(u.state.doc.toString());
				}),
			],
		}),
	});
	return {
		view,
		getText: () => view.state.doc.toString(),
		focus: () => view.focus(),
		destroy: () => view.destroy(),
	};
}
