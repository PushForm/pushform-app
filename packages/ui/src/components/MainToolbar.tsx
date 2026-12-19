// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useTranslate } from '../language';
import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import type { CommandInfo } from '@pushform/commands';
import { useApp } from '../AppContext';
import { useAppStore } from '../store';
import { Icon } from './Icon';
import { ToolButton } from './ToolButton';
import { ToolStack } from './ToolStack';
import { resolveGroups } from './toolbarLayout';

/** Horizontal tool row beneath document tabs, ordered by `TOOLBAR_LAYOUT`. */
export function MainToolbar({ onCommons }: { onCommons?: (() => void) | undefined }): JSX.Element {
  const tr = useTranslate();
  const app = useApp();
  const activeToolId = useAppStore((s) => s.activeToolId);
  const [commands, setCommands] = useState<CommandInfo[]>(() => app.commands.list());

  useEffect(() => {
    const refresh = () => setCommands(app.commands.list());
    refresh();
    return app.commands.events.on('registered', refresh);
  }, [app]);

  const groups = useMemo(
    () => resolveGroups(commands, (id) => app.keymap.label(id)),
    [app, commands],
  );

  const activate = (commandId: string) => {
    app.commands.tryExecute(commandId);
    app.viewport.container?.focus();
  };

  return (
    <nav
      className="pf-toolbar pf-modeling-ribbon pf-layout-ribbon"
      data-orientation="horizontal"
      aria-label={tr('Tools')}
    >
      {groups.map((group) => (
        <div
          key={group.title}
          className="pf-layout-ribbon-group"
          role="group"
          aria-label={tr(group.title)}
        >
          <div className="pf-layout-ribbon-buttons">
            {group.slots.map((slot, i) => {
              if (slot.kind === 'sep') return <div key={`sep-${i}`} className="pf-toolbar-sep" />;
              if (slot.kind === 'stack') {
                return (
                  <ToolStack
                    key={slot.title}
                    title={tr(slot.title)}
                    tools={slot.tools}
                    activeId={activeToolId ?? ''}
                    onSelect={(id) => {
                      const item = slot.tools.find((t) => t.id === id);
                      if (item) activate(item.commandId);
                    }}
                  />
                );
              }
              const t = slot.tool;
              return (
                <ToolButton
                  key={t.id}
                  data-guidance-id={`toolbar:${t.id}`}
                  type="button"
                  className={`pf-toolbtn${activeToolId === t.id ? ' is-active' : ''}`}
                  title={t.key ? `${tr(t.title)} (${t.key})` : tr(t.title)}
                  aria-label={tr(t.title)}
                  aria-pressed={activeToolId === t.id}
                  onClick={() => activate(t.commandId)}
                >
                  <Icon name={t.icon} size={24} />
                </ToolButton>
              );
            })}
          </div>
          <span className="pf-layout-ribbon-caption" aria-hidden="true">
            {tr(group.title)}
          </span>
        </div>
      ))}
      {onCommons && <div className="pf-layout-ribbon-group" role="group" aria-label={tr('Import')}>
        <div className="pf-layout-ribbon-buttons">
          <ToolButton type="button" className="pf-toolbtn" title={tr('From file')} aria-label={tr('From file')}
            data-guidance-id="toolbar:import" data-guidance-action="file.import" data-guidance-route="Toolbar > Import > From file"
            onClick={() => app.commands.tryExecute('file.import')}><Icon name="import" size={24}/></ToolButton>
          <ToolButton type="button" className="pf-toolbtn" title="Commons" aria-label="Commons"
            data-guidance-id="toolbar:commons" onClick={onCommons}><Icon name="commons" size={24}/></ToolButton>
        </div>
        <span className="pf-layout-ribbon-caption" aria-hidden="true">{tr('Import')}</span>
      </div>}
    </nav>
  );
}
