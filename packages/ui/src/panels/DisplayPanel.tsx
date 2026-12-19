// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useCameraProjection } from '../hooks/useCameraProjection';
import { useTranslate } from '../language';
import { Fragment, useEffect } from 'react';
import type { JSX } from 'react';
import { useDocumentState } from '../hooks/useDocument';
import { useEditContext } from '../hooks/useEditContext';
import type { DisplayKey, FaceStyle } from '@pushform/commands';
import { useApp } from '../AppContext';
import { installUiServices } from '../engine/uiServices';
import { useAppStore } from '../store';

const TOGGLES: readonly (readonly [Exclude<DisplayKey, 'faceStyle'>, string])[] = [
  ['hiddenGeometry', 'Hidden Geometry'],
  ['edges', 'Edges'],
  ['profiles', 'Profiles'],
  ['guides', 'Guides'],
  ['axes', 'Axes'],
  ['backEdges', 'Back Edges (K)'],
  ['xray', 'X-ray (I)'],
];

const FACE_STYLE_LABELS: readonly (readonly [FaceStyle, string])[] = [
  ['shaded', 'Shaded'],
  ['shadedTextures', 'Shaded with Textures'],
  ['wireframe', 'Wireframe'],
  ['hiddenLine', 'Hidden Line'],
  ['monochrome', 'Monochrome'],
];

/** Display: edge/face toggles routed through `view.set` into `store.display`. */
export function DisplayPanel(): JSX.Element {
  const tr = useTranslate();
  const app = useApp();
  const projection = useCameraProjection();
  useDocumentState();
  useEditContext();
  const display = useAppStore((s) => s.display);
  const navigationCube = useAppStore((s) => s.navigationCube);
  useEffect(() => installUiServices(app.commands), [app]);
  const set = (key: DisplayKey, value: boolean | FaceStyle): void => {
    app.commands.tryExecute('view.set', { key, value });
  };
  return (
    <div className="pf-form">
      <div className="pf-form-section">{tr('Display')}</div>
      {TOGGLES.map(([key, label]) => (
        <Fragment key={key}>
          <label className="pf-form-check">
            <input type="checkbox" checked={display[key]} onChange={(e) => set(key, e.target.checked)} />
            {tr(label)}
          </label>
          {key === 'hiddenGeometry' && (
            <div className="pf-form-row">
              <button type="button" className="pf-btn" disabled={!app.commands.isEnabled('edit.unhideLast')} onClick={() => app.commands.tryExecute('edit.unhideLast')}>{tr('Unhide Last')}</button>
              <button type="button" className="pf-btn" disabled={!app.commands.isEnabled('edit.unhideAll')} onClick={() => app.commands.tryExecute('edit.unhideAll')}>{tr('Unhide All')}</button>
            </div>
          )}
        </Fragment>
      ))}
      <label className="pf-form-check">
        <input type="checkbox" checked={navigationCube} onChange={(e) => app.commands.tryExecute('view.navigationCube', { value: e.target.checked })} />
        {tr('Navigation Cube')}
      </label>
      <div className="pf-form-section">{tr('Camera projection')}</div>
      <div role="radiogroup" aria-label={tr('Camera projection')} className="pf-form">
        {(['perspective', 'parallel'] as const).map((mode) => (
          <label key={mode} className="pf-form-check">
            <input
              type="radio"
              name="pf-camera-projection"
              value={mode}
              checked={projection === mode}
              onChange={() => app.commands.tryExecute(`camera.projection.${mode}`)}
            />
            {tr(mode === 'perspective' ? 'Perspective' : 'Parallel Projection')}
          </label>
        ))}
      </div>
      <div className="pf-form-section">{tr('Face Style')}</div>
      <div role="radiogroup" aria-label={tr('Face style')} className="pf-form">
        {FACE_STYLE_LABELS.map(([style, label]) => (
          <label key={style} className="pf-form-check">
            <input
              type="radio"
              name="pf-face-style"
              value={style}
              checked={display.faceStyle === style}
              onChange={() => app.commands.tryExecute('view.faceStyle', { style })}
            />
            {tr(label)}
          </label>
        ))}
      </div>
    </div>
  );
}
