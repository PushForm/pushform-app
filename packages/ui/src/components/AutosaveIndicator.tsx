// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useTranslate } from '../language';
import { useEffect, useState, useSyncExternalStore, type JSX } from 'react';
import { LuCheck, LuCloud, LuCloudOff, LuLoaderCircle } from 'react-icons/lu';
import type { CloudAutosave } from '../cloudAutosave';
import { cloudLocation } from '../cloudDocuments';
import type { CloudFilesApi } from '@pushform/cloud';
import type { DocumentSession, DocumentTab } from '../session';

/** Save details live beside the active document's tool hints, with recovery actions above the footer. */
export function AutosaveIndicator({ autosave, tab, onSaveCopy, onSave, session, files }: {
  autosave: CloudAutosave; tab: DocumentTab; session: DocumentSession; files?: CloudFilesApi | undefined;
  onSaveCopy?: (() => void) | undefined; onSave?: (() => void) | undefined;
}): JSX.Element {
  const tr = useTranslate();
  useSyncExternalStore(autosave.subscribe, autosave.getSnapshot);
  useSyncExternalStore(session.subscribeLocal, session.getLocalRevision);
  useSyncExternalStore(session.subscribe, () => session.revision);
  const [number, setNumber] = useState<number | null>(null);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    let alive = true; setNumber(null); setDetails(false);
    const location = cloudLocation(tab.identity);
    if (location && files) void files.head(location.fileId).then(head => { if (alive) setNumber(head.file.revision_number); }, () => {});
    return () => { alive = false; };
  }, [tab.id, tab.identity, files]);
  const state = autosave.state(tab), local = session.localSaveState(tab);
  const localLabel = local === 'saved' ? tr('Saved on device') : local === 'waiting' ? tr('Saving on device…') : local === 'error' ? tr('Local save failed') : tr('Local recovery unavailable');
  const trashed = state.code === 'trashed';
  const cloudLabel = state.status === 'saving' ? tr('Saving cloud version…') : state.status === 'offline' ? tr('Offline') : state.status === 'conflict' ? tr('Cloud conflict') : state.status === 'error' ? trashed ? tr('In the Trash') : tr('Cloud save failed') : number !== null ? tr('Cloud v') + number : cloudLocation(tab.identity) ? tr('Cloud saved') : tr('Not saved to cloud');
  const label = autosave.automatic ? cloudLabel : localLabel + ' · ' + cloudLabel + (state.status === 'waiting' ? ' · ' + tr('local changes') : '');
  const Glyph = state.status === 'saving' ? LuLoaderCircle : state.status === 'offline' || state.status === 'error' ? LuCloudOff : local === 'saved' || state.status === 'saved' ? LuCheck : LuCloud;
  const expanded = details || !!state.error || local === 'error';
  return <div className={`pf-autosave is-${state.status}${local === 'error' ? ' is-local-error' : ''}`}>
    <button type="button" className="pf-save-status-trigger" aria-label={tr('Save details')} aria-expanded={expanded} onClick={() => setDetails(value => !value)} title={label}>
      <span role="status" aria-label={tr('Cloud save status')}><Glyph aria-hidden="true"/><span>{label}</span></span>
    </button>
    {expanded && <section className="pf-save-status-panel" aria-label={tr('Save details')}>
      <strong>{tr('Document save status')}</strong>
      <dl><div><dt>{tr('On this device')}</dt><dd>{localLabel}</dd></div><div><dt>{tr('Cloud')}</dt><dd>{cloudLabel}</dd></div></dl>
      {state.error && <p role="alert">{state.error}</p>}
      {local === 'error' && <p role="alert">{session.recoveryError ?? 'The local recovery copy could not be saved.'}</p>}
      <div className="pf-save-status-actions">
        {trashed ? <><button type="button" className="pf-dialog-btn" onClick={() => { void autosave.restore(tab).catch(() => {}); }}>{tr('Restore')}</button>
          {onSaveCopy && <button type="button" className="pf-dialog-btn" onClick={() => { setDetails(false); onSaveCopy(); }}>{tr('Save a copy')}</button>}</>
          : state.error && state.status !== 'conflict' ? <button type="button" className="pf-dialog-btn" onClick={() => { void autosave.saveNow(tab).catch(() => {}); }}>{tr('Retry')}</button> : null}
        {!state.error && onSave && <button type="button" className="pf-dialog-btn is-primary" onClick={() => { setDetails(false); onSave(); }}>{tr('Save version')}</button>}
        {!state.error && local !== 'error' && <button type="button" className="pf-dialog-btn" onClick={() => setDetails(false)}>{tr('Close')}</button>}
      </div>
    </section>}
  </div>;
}
