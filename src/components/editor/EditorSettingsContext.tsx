import { createContext, useContext } from 'react';
import { AppSettings } from '../../types';

export interface EditorContextSettings extends Partial<AppSettings> {
  __isReadingMode?: boolean;
}

const FALLBACK_EDITOR_SETTINGS: EditorContextSettings = {
  defaultMediaSpeed: 1,
  mediaSkipSeconds: 5,
  mediaDefaultLoop: false,
  defaultVideoWidth: 'full',
  defaultImageWidth: 'full',
  showMediaSourceBar: true,
  autoExpandMediaAdvancedTray: false,
  enableFootnoteHoverPreview: true,
  newToggleDefaultOpen: true,
  __isReadingMode: false,
};

export const EditorSettingsContext = createContext<EditorContextSettings>(FALLBACK_EDITOR_SETTINGS);

export function useEditorSettings(): EditorContextSettings {
  return useContext(EditorSettingsContext);
}
