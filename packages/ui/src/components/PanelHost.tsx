// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useTranslate } from '../language';
import type { JSX } from 'react';
import { useAppStore } from '../store';
import { PANELS } from '../panels';
import { Icon } from './Icon';
import { StylesPanel } from '../panels/StylesPanel';

export function PanelHost(): JSX.Element | null {
  const tr = useTranslate();
  const openPanel = useAppStore((s) => s.openPanel);
  const closePanel = useAppStore((s) => s.closePanel);
  const panel = PANELS.find((p) => p.id === (openPanel === 'shadows' ? 'styles' : openPanel));
  if (!panel) return null;
  const Body = panel.component;
  return (
    <aside className="pf-panel" aria-label={tr(panel.title)}>
      <div className="pf-panel-head">
        <h2>{tr(panel.title)}</h2>
        <button type="button" className="pf-iconbtn" aria-label={tr('Close panel')} onClick={closePanel}>
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="pf-panel-body">
        {openPanel === 'shadows' ? <StylesPanel environment/> : <Body />}
      </div>
    </aside>
  );
}
