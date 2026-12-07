import { createContext, useContext } from 'react';
export type EditorTheme = 'dark' | 'light';
export const EditorThemeContext = createContext<EditorTheme>('dark');
export const useEditorTheme = () => useContext(EditorThemeContext);
