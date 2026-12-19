// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useTranslate } from '../language';
import { useEffect, useRef, type JSX } from 'react';
import { createPortal } from 'react-dom';
import { modelImportFormat, type ImportProgress, type ModelImportReport } from '@pushform/io';
import { stallNote, useStallSeconds } from './useStallSeconds';

interface ModelImportDialogProps { fileName: string; progress?: ImportProgress; report?: ModelImportReport; onClose: () => void }

/** The progress line of an import: stage, count, detail and how long a silent stage has been running. */
function ProgressStatus({ fileName, progress }: { fileName: string; progress?: ImportProgress | undefined }): JSX.Element {
  const stalled = useStallSeconds(`${progress?.stage}:${progress?.current}:${progress?.detail}`);
  const format = modelImportFormat(fileName).name;
  return <div role="status" aria-live="polite">
    <p>{progress?.stage ?? 'Reading file…'}{progress && progress.total > 1 ? ` ${progress.current.toLocaleString('en-US')} of ${progress.total.toLocaleString('en-US')}` : ''}{progress?.detail ? ` · ${progress.detail}` : ''}{stallNote(stalled)}</p>
    {progress && progress.total > 0 ? <progress max={progress.total} value={progress.current} aria-label={`${format} import progress`} /> : <progress aria-label={`${format} import progress`} />}
  </div>;
}

/**
 * An import's progress and report. While the model is drawn as it is read (`previewing`), progress shows in a
 * small panel that leaves the viewport visible and usable; otherwise, and for the report, in a modal dialog.
 */
export function ModelImportDialog(props: ModelImportDialogProps & { previewing?: boolean | undefined }): JSX.Element {
  return props.previewing && !props.report ? <ModelImportPanel {...props} /> : <ModelImportModal {...props} />;
}

/** Non-modal import progress over the viewport's lower right corner, with Cancel. */
function ModelImportPanel({ fileName, progress, onClose }: ModelImportDialogProps): JSX.Element {
  const tr = useTranslate();
  const format = modelImportFormat(fileName).name;
  return createPortal(<section className="pf-import-panel" aria-label={`Importing ${format} model`}>
    <h2>Importing {format} model</h2>
    <p className="pf-import-panel-file"><strong>{fileName}</strong></p>
    <ProgressStatus fileName={fileName} progress={progress} />
    <div className="pf-modal-actions"><button type="button" onClick={onClose}>{tr('Cancel')}</button></div>
  </section>, document.body);
}

function ModelImportModal({ fileName, progress, report, onClose }: ModelImportDialogProps): JSX.Element {
  const tr = useTranslate();
  const button = useRef<HTMLButtonElement>(null), close = useRef(onClose);
  const content = useRef<HTMLDivElement>(null), format = report?.format ?? modelImportFormat(fileName).name;
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const app = document.querySelector<HTMLElement>('.pf-app'), wasInert = app?.inert ?? false;
    if (app) app.inert = true;
    button.current?.focus();
    const keydown = (event: KeyboardEvent): void => {
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key === 'Tab') {
        event.preventDefault();
        if (document.activeElement === button.current) content.current?.focus();
        else button.current?.focus();
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      if (app) app.inert = wasInert;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return createPortal(<div className="pf-modal-backdrop">
    <div className="pf-modal pf-model-import-dialog" role="dialog" aria-modal="true" aria-labelledby="model-import-title" aria-describedby="model-import-description">
      <h2 id="model-import-title">{report ? `${format} import report` : `Importing ${format} model`}</h2>
      <div ref={content} className="pf-import-dialog-content" role="region" aria-label="Import compatibility messages" tabIndex={0}>
      <p id="model-import-description"><strong>{fileName}</strong></p>
      {report ? <>
        <p>{report.bodies} solids · {report.sheetFaces} sheet faces · {report.looseEdges} loose edges{report.meshParts ? <> · {report.meshParts} mesh parts ({(report.meshPartTriangles ?? 0).toLocaleString('en-US')} triangles)</> : null}</p>
        <p>{report.definitions} definitions · {report.instances} instances · {report.materials} materials · {report.tags} tags{report.scenes ? <> · {report.scenes} scenes</> : null}{report.texts ? <> · {report.texts} texts</> : null}{report.images ? <> · {report.images} images</> : null}</p>
        {report.sectionPlanes || report.guides || report.dimensions ? <p>{report.sectionPlanes} section planes · {report.guides} guides · {report.dimensions} dimensions</p> : null}
        <p>Counts describe stored geometry; repeated instances share their definition.</p>
        {report.warnings.length ? <><h3>Import notes</h3><ul>{report.warnings.map(w => <li key={w}>{w}</li>)}</ul></> : null}
      </> : <ProgressStatus fileName={fileName} progress={progress} />}
      </div>
      <div className="pf-modal-actions"><button ref={button} type="button" onClick={onClose}>{report ? 'Continue' : tr('Cancel')}</button></div>
    </div>
  </div>, document.body);
}
