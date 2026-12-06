import { createContext, useContext } from 'react';
import { AppSettings } from '../../types';

const FALLBACK_EDITOR_SETTINGS: Partial<AppSettings> = {
  defaultMediaSpeed: 1,
  mediaSkipSeconds: 5,
  mediaDefaultLoop: false,
  defaultVideoWidth: 'full',
  defaultImageWidth: 'full',
  showMediaSourceBar: true,
  autoExpandMediaAdvancedTray: false,
  enableFootnoteHoverPreview: true,
  newToggleDefaultOpen: true,
};

export const EditorSettingsContext = createContext<Partial<AppSettings>>(FALLBACK_EDITOR_SETTINGS);

export function useEditorSettings(): Partial<AppSettings> {
  return useContext(EditorSettingsContext);
}
