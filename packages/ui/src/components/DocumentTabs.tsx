// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useTranslate } from '../language';
import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import type { DocumentSession } from '../session';
import { displayDocumentName } from '../documentName';
import { allowOpeningDocument } from '../desktopUpdates';
import { Icon } from './Icon';

export function DocumentTabs({
  session,
  onClose,
  onNewLayout, extraTab, activeExtra, onActivate,
}: {
  extraTab?: ReactNode; activeExtra?: boolean | undefined; onActivate?: (() => void) | undefined;
  session: DocumentSession;
  onClose?: (id: string) => void;
  onNewLayout: () => void;
}): JSX.Element {
  const tr = useTranslate();
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const cancelRename = useRef(false);
  const commitRename = (): void => {
    if (editing && !cancelRename.current) session.rename(editing.id, editing.name);
    setEditing(null);
  };
  return (
    <nav className="pf-document-tabs" aria-label={tr('Open documents')} data-tauri-drag-region>
      <NewDocumentButton onNewDrawing={() => { if (allowOpeningDocument()) session.newDrawing(); }} onNewModel={() => { if (allowOpeningDocument()) session.newModel(); }} onNewLayout={onNewLayout} />
      {session.tabs.map((tab) => {
        const name = displayDocumentName(tab);
        const typeLabel = tab.type === 'model' ? '3D model' : tab.doc.state.settings.drawing ? 'Scale drawing' : '2D drawing';
        return (
          <div
            key={tab.id}
            className={`pf-document-tab${!activeExtra && tab.id === session.activeId ? ' is-active' : ''}`}
          >
            {editing?.id === tab.id ? <input
              className="pf-document-tab-rename"
              aria-label={tr('Document name')}
              autoFocus
              value={editing.name}
              onFocus={event => event.currentTarget.select()}
              onChange={event => setEditing({ id: tab.id, name: event.target.value })}
              onBlur={commitRename}
              onKeyDown={event => {
                event.stopPropagation();
                if (event.key === 'Enter') { event.preventDefault(); commitRename(); }
                if (event.key === 'Escape') { cancelRename.current = true; setEditing(null); }
              }}
            /> : <button
              type="button"
              className="pf-document-tab-select"
              data-guidance-id={`tab:${tab.id}`}
              aria-label={`${tr(typeLabel)}: ${name}`}
              aria-current={!activeExtra && tab.id === session.activeId ? 'page' : undefined}
              onClick={() => { session.activate(tab.id); onActivate?.(); }}
              onDoubleClick={() => { cancelRename.current = false; setEditing({ id: tab.id, name }); }}
            >
              <Icon name={tab.type === 'model' ? 'document-model' : tab.doc.state.settings.drawing ? 'document-drawing' : 'document-layout'} size={16} />
              <span className="pf-document-tab-name">{name}</span>
              {session.isDirty(tab) ? <span className="pf-document-tab-dirty" aria-label={tr('Unsaved changes')}>•</span> : null}
            </button>}
            {session.tabs.length > 1 ? (
              <button
                type="button"
                className="pf-document-tab-close"
                aria-label={`${tr('Close')} ${name}`}
                onClick={() => {
                  if (onClose) onClose(tab.id);
                  else if (!session.isDirty(tab)) session.close(tab.id);
                }}
              >
                ×
              </button>
            ) : null}
          </div>
        );
      })}
      {extraTab}
    </nav>
  );
}

/**
 * The tab bar's single + button. It opens a menu with Model, Drawing and Layout entries, each
 * carrying its document-type icon. The menu is fixed-positioned under the button because the tab
 * strip scrolls horizontally and would clip an absolutely positioned dropdown.
 */
function NewDocumentButton({
  onNewDrawing,
  onNewModel,
  onNewLayout,
}: {
  onNewDrawing: () => void;
  onNewModel: () => void;
  onNewLayout: () => void;
}): JSX.Element {
  const tr = useTranslate();
  const [menu, setMenu] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', close);
    };
  }, [menu]);

  const choose = (action: () => void): void => {
    setMenu(null);
    action();
  };

  return (
    <div ref={ref} className="pf-document-new-wrap">
      <button
        type="button"
        className="pf-document-new"
        aria-label={tr('New document')}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(e) => {
          if (menu) {
            setMenu(null);
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ left: rect.left, top: rect.bottom + 2 });
        }}
      >
        <Icon name="plus" size={16} />
      </button>
      {menu ? (
        <ul
          className="pf-menu pf-document-new-menu"
          role="menu"
          aria-label={tr('New document')}
          style={{ left: menu.left, top: menu.top }}
        >
          <li role="none">
            <button type="button" role="menuitem" className="pf-menu-item" onClick={() => choose(onNewModel)}>
              <Icon name="document-model" size={16} />
              <span>{tr('Model')}</span>
            </button>
          </li>
          <li role="none"><button type="button" role="menuitem" className="pf-menu-item" onClick={() => choose(onNewDrawing)}><Icon name="document-drawing" size={16} /><span>{tr('Drawing')}</span></button></li>
          <li role="none">
            <button type="button" role="menuitem" className="pf-menu-item" onClick={() => choose(onNewLayout)}>
              <Icon name="document-layout" size={16} />
              <span>{tr('Layout')}</span>
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
