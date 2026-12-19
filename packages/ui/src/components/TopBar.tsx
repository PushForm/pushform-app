// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { useTranslate } from '../language';
import { registerGuidanceTargets } from '../guidance';
import { useLayoutEffect, useEffect, useRef, useState, type ChangeEvent, type JSX } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { DEFAULT_UNITS, newGuid, type DefId } from '@pushform/core';
import { defineCommand } from '@pushform/commands';
import { z } from 'zod';
import {
  packageModelExport, encodeLayoutSnapshot, encodeModelSnapshot, modelArchiveImages, openModelFile, openLayoutFile,
  isSketchUpLayoutFile, nativeDocumentType, type LayoutRecoveryMetadata,
  isModelImportFile, isPictureFile, MAX_PICTURE_BYTES, pictureMime, exportStl, stlFileName, probeMeshImport, exportGlb, exportObj, exportCollada, exportSkp, exportStep, exportFileName, STEP_EXTENSION,
  isStepBytes, modelImportBaseName,
  type ImportProgress, type MeshExtent, type MeshFormatKind, type MeshImportOptions, type ModelImportReport, type StepPreview,
} from '@pushform/io';
import { contextMatrix } from '@pushform/model';
import type { Mat4 } from '@pushform/core';
import { ImportPreview } from '../importPreview';
import { importLayoutBytes, importSketchUpBytes, modelImportLimit, tooLarge, type PickedFile } from '../importFiles';
import { chooseSaveTarget } from '../saveFile';
import { useAppStore } from '../store';
import { layoutContentKey, modelContentKey } from '../documentContent';
import type { DocumentSession, DocumentTab, ModelTab } from '../session';
import { CommandSearch } from './CommandSearch';
import { commandSearchSourceFor } from './commandSearchSource';
import { DocumentTabs } from './DocumentTabs';
import { LayoutTemplateChooser } from './LayoutTemplateChooser';
import { LayoutImportDialog } from './LayoutImportDialog';
import { ModelImportDialog } from './ModelImportDialog';
import { ModelExportDialog, type ModelExportChoice, type ModelExportFormat, type ModelExportDialogFormat, type StlExportChoice } from './ModelExportDialog';
import { MeshImportDialog } from './MeshImportDialog';
import { rememberedMeshOptions, rememberMeshOptions } from '../meshImportOptions';
import { Icon } from './Icon';
import { defaultBrowserFileHandleStore, type BrowserDocumentHandle } from '../browserFileHandles';
import type { CloudSession, CloudFilesApi } from '@pushform/cloud';
import { AccountControl } from './AccountControl';
import { CloudBrowser } from './CloudBrowser';
import { AboutDialog } from './AboutDialog';
import { UNKNOWN_BUILD, type BuildInfo } from '../buildInfo';
import { cloudLocation, saveCloudDocument } from '../cloudDocuments';
import type { CloudAutosave } from '../cloudAutosave';
import { PublishSnapshot } from './PublishSnapshot';
import type { CommonsOpeningConfig } from './CommonsOpening';
import type { PublishingSnapshot } from './SaveVersionDialog';
import { SaveVersionDialog } from './SaveVersionDialog';
import { ToolButton } from './ToolButton';
import { UnsavedChangesDialog } from './UnsavedChangesDialog';
import { allowOpeningDocument, desktopUpdates } from '../desktopUpdates';

interface FilePickerWindow {
  showOpenFilePicker?: (options: object) => Promise<BrowserDocumentHandle[]>;
  showSaveFilePicker?: (options: object) => Promise<BrowserDocumentHandle>;
}

const SAVE_PICKER_TYPES = [
  { description: 'PushForm Model', accept: { 'application/octet-stream': ['.pf'] } },
  { description: 'PushForm Layout', accept: { 'application/octet-stream': ['.pfl'] } },
];
function savePickerTypes(tab: DocumentTab): typeof SAVE_PICKER_TYPES {
  return [SAVE_PICKER_TYPES[tab.type === 'model' ? 0 : 1]!];
}

function saveTauriFilters(tab: DocumentTab): { name: string; extensions: string[] }[] {
  return [{ name: tab.type === 'model' ? 'PushForm Model' : 'PushForm Layout',
    extensions: [tab.type === 'model' ? 'pf' : 'pfl'] }];
}

function withExtension(name: string, tab: DocumentTab): string {
  const extension = tab.type === 'model' ? '.pf' : '.pfl';
  return name.toLowerCase().endsWith(extension) ? name : `${name}${extension}`;
}

const MODEL_ACCEPT = '.skp,.skb,.dae,.obj,.3ds,.stl,.dxf,.dwg,.gltf,.glb,.step,.stp,.zip,.kmz,.png,.jpg,.jpeg,.gif,.bmp,.webp';
type ImportTarget = { tabId: string; definitionId: DefId };

function fileName(path: string): string {
  return path.split(/[\\/]/).at(-1) ?? path;
}

function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TopBar({ session, cloud, cloudFiles, buildInfo, autosave, onHome, onRequests, onObjects, onClearChat, onExtensions, commons, onBrowseCommons, onCloseCommons, commonsOpen, commonsActive, onModelTab }: {
  commons?: CommonsOpeningConfig | undefined; onBrowseCommons?: (() => void) | undefined; onCloseCommons?: (() => void) | undefined;
  commonsOpen?: boolean | undefined; commonsActive?: boolean | undefined; onModelTab?: (() => void) | undefined;
  session: DocumentSession; cloud?: CloudSession | undefined; cloudFiles?: CloudFilesApi | undefined;
  buildInfo?: BuildInfo | undefined;
  autosave?: CloudAutosave | undefined; onHome?: (() => void) | undefined;
  /** Opens the extension manager, from the account dialog and command search. */
  onExtensions?: (() => void) | undefined;
  /**
   * Toggles the AI Chat pane from command search;
   * absent when the host embeds no pipeline entry point.
   */
  onRequests?: ((anchor: HTMLElement | null, mode: 'toggle' | 'open') => void) | undefined;
  onObjects?: (() => void) | undefined;
  /** Clears the active document's AI Chat conversation. */
  onClearChat?: (() => void) | undefined;
}): JSX.Element {
  const tr = useTranslate();
  const requestsRef = useRef(onRequests);
  requestsRef.current = onRequests;
  const clearChatRef = useRef(onClearChat);
  clearChatRef.current = onClearChat;
  const [cloudBrowser, setCloudBrowser] = useState<{ saveTab?: DocumentTab; saveAsTemplate?: boolean } | null>(null);
  useEffect(() => () => { if (cloudBrowser?.saveTab && !cloudBrowser.saveAsTemplate) autosave?.pause(cloudBrowser.saveTab, false); }, [autosave, cloudBrowser]);
  const [publishSnapshot, setPublishSnapshot] = useState<PublishingSnapshot | null>(null);
  const [saveVersion, setSaveVersion] = useState<DocumentTab | null>(null);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const cloudSaving = useRef(false);
  const closingSaves = useRef(new Set<string>());
  const boundOwner = useRef(cloud?.getSnapshot().user?.id);
  const cloudOwner = (): string | null => cloud?.getSnapshot().status === 'signedIn' && cloud.getSnapshot().user?.id === boundOwner.current ? boundOwner.current ?? null : null;
  const menuOpen = useAppStore((s) => s.menuOpen);
  const setMenuOpen = useAppStore((s) => s.setMenuOpen);
  const menuRoot = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const modelImportInput = useRef<HTMLInputElement>(null);
  const importTarget = useRef<ImportTarget | null>(null);
  const modelImportRun = useRef<AbortController | null>(null);
  const modelExportRun = useRef<AbortController | null>(null);
  const handles = useRef(new Map<string, BrowserDocumentHandle>());
  const handleStore = useRef(defaultBrowserFileHandleStore());
  const handleLoad = useRef<Promise<void>>(Promise.resolve());
  const [choosingTemplate, setChoosingTemplate] = useState(false);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [closingBusy, setClosingBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<{ fileName: string; warnings: string[]; exported?: boolean; format?: string } | null>(null);
  /** The open OBJ, 3DS or unitless DXF import options and how to answer them. */
  const [meshPrompt, setMeshPrompt] = useState<{ fileName: string; kind: MeshFormatKind; extent: MeshExtent | null;
    destination: string | undefined; resolve: (options: MeshImportOptions | null) => void } | null>(null);
  const [modelExport, setModelExport] = useState<{ tabId: string; format: ModelExportDialogFormat } | null>(null);
  const [modelImportNotice, setModelImportNotice] = useState<{
    fileName: string; progress?: ImportProgress; report?: ModelImportReport; previewing?: boolean;
  } | null>(null);
  const [recoveries, setRecoveries] = useState<LayoutRecoveryMetadata[]>([]);
  const picker = window as unknown as FilePickerWindow;

  useEffect(() => () => { modelImportRun.current?.abort(); }, []);

  const importModel = (dropped?: File): void => {
    const active = session.active;
    if (active.type !== 'model' || modelImportRun.current) return;
    const target = { tabId: active.id, definitionId: active.app.document.context.definitionId };
    if (dropped || isTauri()) {
      void importIntoModel(target, dropped);
      return;
    }
    importTarget.current = target;
    modelImportInput.current?.click();
  };
  const importModelRef = useRef(importModel);
  importModelRef.current = importModel;
  useEffect(() => {
    const active = session.active;
    if (active.type !== 'model') return;
    return active.app.commands.register(defineCommand({
      id: 'file.import', title: 'Import Model…', category: 'file', menu: 'File',
      icon: 'folder', params: z.object({}), undoable: false,
      when: () => !modelImportRun.current,
      run: () => importModelRef.current(),
    }));
  }, [session, session.activeId]);
  useEffect(() => {
    const active = session.active;
    if (active.type !== 'model') return;
    return active.app.commands.register(defineCommand({
      id: 'file.exportStl', title: 'Export STL…', category: 'file', menu: 'File',
      icon: 'folder', params: z.object({}), undoable: false,
      run: () => setModelExport({ tabId: active.id, format: 'stl' }),
    }));
  }, [session, session.activeId]);
  useEffect(() => {
    const active = session.active;
    if (active.type !== 'model') return;
    const commands = ([['file.exportSkp', 'Export SketchUp…', 'skp'], ['file.exportGltf', 'Export glTF…', 'gltf'], ['file.exportObj', 'Export OBJ…', 'obj'], ['file.exportCollada', 'Export COLLADA…', 'collada'], ['file.exportStep', 'Export STEP…', 'step']] as const)
      .map(([id, title, format]) => active.app.commands.register(defineCommand({
        id, title, category: 'file', menu: 'File', icon: 'folder', params: z.object({}), undoable: false,
        run: () => setModelExport({ tabId: active.id, format }),
      })));
    return () => { for (const unregister of commands) unregister(); };
  }, [session, session.activeId]);
  useEffect(() => {
    const active = session.active;
    if (active.type !== 'model') return;
    return active.app.commands.register(defineCommand({
      id: 'file.export2dGraphic', title: 'Export 2D Graphic…', category: 'file', menu: 'File',
      icon: 'folder', params: z.object({}), undoable: false,
      run: () => setModelExport({ tabId: active.id, format: 'image' }),
    }));
  }, [session, session.activeId]);

  useEffect(() => {
    if (!cloud) return;
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'account.logout', title: 'Sign out', category: 'file',
      icon: 'account', params: z.object({}), undoable: false,
      when: () => cloud.getSnapshot().status === 'signedIn' && cloud.getSnapshot().pending === null,
      run: () => { void cloud.signOut(); },
    }));
  }, [session, session.activeId, cloud]);

  // About is app-wide, so command search offers it in whichever document type is active.
  useEffect(() => {
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'help.about', title: 'About PushForm', category: 'help', menu: 'Help',
      icon: 'help', params: z.object({}), undoable: false,
      run: () => setAboutOpen(true),
    }));
  }, [session, session.activeId]);

  useEffect(() => {
    const updates = desktopUpdates();
    if (!updates) return;
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'help.checkUpdates', title: 'Check for updates', category: 'help', menu: 'Help',
      icon: 'check-updates', params: z.object({}), undoable: false,
      when: () => updates.getSnapshot().enabled,
      run: () => { setAboutOpen(true); void updates.check(); },
    }));
  }, [session, session.activeId]);

  // AI Chat is reachable from its icon and from command search in either editor.
  useEffect(() => {
    if (!onRequests) return;
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'help.requests', title: 'AI Chat', category: 'help', menu: 'Help',
      icon: 'chat-ai', params: z.object({}), undoable: false,
      run: () => requestsRef.current?.(null, 'toggle'),
    }));
  }, [session, session.activeId, !onRequests]);

  const objectsRef = useRef(onObjects);
  objectsRef.current = onObjects;
  useEffect(() => {
    if (!onObjects) return;
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'view.objects', title: 'Object browser', category: 'view', menu: 'View',
      icon: 'object-browser', params: z.object({}), undoable: false,
      run: () => objectsRef.current?.(),
    }));
  }, [session, session.activeId, !onObjects]);

  const extensionsRef = useRef(onExtensions);
  extensionsRef.current = onExtensions;
  useEffect(() => {
    if (!onExtensions) return;
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'extensions.manage', title: 'Extensions', category: 'view', menu: 'View',
      icon: 'extensions', params: z.object({}), undoable: false,
      run: () => extensionsRef.current?.(),
    }));
  }, [session, session.activeId, !onExtensions]);

  // Clear Chat starts the active document's conversation over from command search.
  useEffect(() => {
    if (!onClearChat) return;
    const active = session.active;
    const registry = active.type === 'model' ? active.app.commands : active.commands;
    return registry.register(defineCommand({
      id: 'help.clearChat', title: 'Clear Chat', category: 'help', menu: 'Help',
      icon: 'chat-delete', params: z.object({}), undoable: false,
      run: () => clearChatRef.current?.(),
    }));
  }, [session, session.activeId, !onClearChat]);

  /** Every import attempt is reported to the cloud log, whatever its outcome. */
  const readSketchUpFile = async (
    readBytes: () => Promise<Uint8Array>, name: string,
    target?: { tabId: string; definitionId: DefId }, picked?: PickedFile,
  ): Promise<DocumentTab> => {
    if (modelImportRun.current) throw new Error('A model import is already running.');
    const controller = new AbortController();
    modelImportRun.current = controller;
    setError(null);
    setModelImportNotice({ fileName: name });
    // A STEP file is drawn as it is read: into the destination tab when importing, or into a placeholder tab
    // named after the file when opening, which closes once the model's own tab opens (unless it was drawn in).
    let preview: ImportPreview | null = null, previewTab: ModelTab | null = null, placeholder: ModelTab | null = null;
    let previewing = false;
    try {
      const bytes = await readBytes();
      const onPreview = isStepBytes(bytes) ? (batch: StepPreview): void => {
        if (controller.signal.aborted) return;
        if (!preview) {
          let base: Mat4 | undefined;
          if (target) {
            const tab = session.tabs.find(t => t.id === target.tabId);
            if (tab?.type !== 'model') return;
            previewTab = tab;
            base = contextMatrix(tab.app.document.doc.state, tab.app.document.context.path) as unknown as Mat4;
          } else {
            placeholder = previewTab = session.newModel({ placeholder: true, name: modelImportBaseName(name) });
          }
          preview = new ImportPreview(previewTab.app.viewport, base);
          previewing = true;
          setModelImportNotice(notice => notice && !notice.report ? { ...notice, previewing: true } : notice);
        }
        // A destination closed while importing draws nothing more.
        if (previewTab && session.tabs.includes(previewTab)) preview.add(batch);
      } : undefined;
      // OBJ and 3DS files record no unit (OBJ no up axis either), nor do some DXF files, so import asks first.
      const probe = probeMeshImport(bytes);
      let mesh: MeshImportOptions | undefined;
      if (probe) {
        setModelImportNotice(null);
        const chosen = await new Promise<MeshImportOptions | null>(resolve =>
          setMeshPrompt({ fileName: name, kind: probe.kind, extent: probe.extent, destination: target?.tabId, resolve }));
        if (!chosen) throw new DOMException('Import cancelled.', 'AbortError');
        rememberMeshOptions(probe.kind, chosen);
        mesh = chosen;
        setModelImportNotice({ fileName: name });
      }
      const result = await importSketchUpBytes(session, bytes, name, { target, signal: controller.signal, cloudFiles, buildInfo, picked, mesh, onPreview,
        onProgress: progress => { if (!controller.signal.aborted) setModelImportNotice({ fileName: name, progress, previewing }); } });
      setModelImportNotice({ fileName: name, report: result.report });
      return result.tab;
    } catch (cause) {
      setModelImportNotice(null);
      throw cause;
    } finally {
      (preview as ImportPreview | null)?.clear();
      const spare = placeholder as ModelTab | null;
      // Drawn in while the model was read: it stays, as an ordinary document.
      if (spare && session.tabs.includes(spare) && !session.close(spare.id)) session.keepPlaceholder(spare.id);
      if (modelImportRun.current === controller) modelImportRun.current = null;
    }
  };

  // A missing file means the desktop user requested the native picker.
  const importIntoModel = async (target: ImportTarget, file?: File): Promise<void> => {
    try {
      let name: string, size: number, readBytes: () => Promise<Uint8Array>;
      if (file) {
        ({ name, size } = file);
        readBytes = async () => new Uint8Array(await file.arrayBuffer());
      } else {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const path = await open({ multiple: false, directory: false,
          filters: [{ name: tr('Import model file'), extensions: MODEL_ACCEPT.split(',').map(ext => ext.slice(1)) }] });
        if (!path) return;
        const { readFile, stat } = await import('@tauri-apps/plugin-fs');
        name = fileName(path);
        size = (await stat(path)).size;
        readBytes = () => readFile(path);
      }
      if (isPictureFile(name)) {
        if (size > MAX_PICTURE_BYTES) throw new Error(`${name}: pictures larger than ${MAX_PICTURE_BYTES / 1048576} MiB are not supported.`);
        const tab = session.tabs.find(candidate => candidate.id === target.tabId);
        if (tab?.type !== 'model') return;
        const bytes = await readBytes();
        await tab.app.commands.execute('image.import', { bytes, name, mime: pictureMime(name) ?? file?.type ?? '' });
        tab.app.toolManager.activate('move');
        return;
      }
      if (!isModelImportFile(name)) throw new Error('Choose a .skp, .skb, .dae, .obj, .3ds, .stl, .dxf, .dwg, .gltf, .glb, .step, .stp, .zip, or .kmz model, or a .png, .jpg, .gif, .bmp or .webp picture.');
      if (size > modelImportLimit(name)) throw new Error(tooLarge(name));
      await readSketchUpFile(readBytes, name, target, file ?? { size });
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === 'AbortError')) setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const importModelFallback = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0], target = importTarget.current;
    event.target.value = '';
    if (file && target) void importIntoModel(target, file);
  };

  useEffect(() => {
    // Tauri's native drag handler is disabled so WebView2 delivers HTML file drops.
    const handleDrop = (event: DragEvent): void => {
      if (!(event.target instanceof Element) || !event.target.closest('.pf-viewport')) return;
      const data = event.dataTransfer;
      if (!data?.types.includes('Files')) return;
      event.preventDefault();
      if (event.type === 'drop' && data.files[0]) importModelRef.current(data.files[0]);
    };
    document.addEventListener('dragover', handleDrop);
    document.addEventListener('drop', handleDrop);
    return () => {
      document.removeEventListener('dragover', handleDrop);
      document.removeEventListener('drop', handleDrop);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void session.listLayoutRecoveries().then(
      (records) => { if (active) setRecoveries(records); },
      (cause: unknown) => { if (active) setError((cause as Error).message); },
    );
    return () => { active = false; };
  }, [session]);

  useEffect(() => {
    let mounted = true;
    const store = handleStore.current;
    handleLoad.current = (async () => {
      if (!store) return;
      for (const tab of session.tabs) {
        if (!tab.identity?.startsWith('browser:')) continue;
        try {
          const handle = await store.get(tab.identity);
          if (mounted && handle && session.tabs.includes(tab)) handles.current.set(tab.id, handle);
        } catch {
          // One missing handle does not prevent the other tabs from restoring.
        }
      }
    })();
    return () => { mounted = false; };
  }, [session]);

  const resolveRecovery = async (record: LayoutRecoveryMetadata, restore: boolean): Promise<void> => {
    try {
      if (restore) await session.restoreLayoutRecovery(record);
      else session.discardLayoutRecovery(record.id);
      setRecoveries((items) => items.filter((item) => item.id !== record.id));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const openBytes = async (bytes: Uint8Array, name: string, identity?: string, picked?: PickedFile, stage?: (label: string) => Promise<void>): Promise<DocumentTab> => {
    if (isModelImportFile(name)) return readSketchUpFile(() => Promise.resolve(bytes), name, undefined, picked);
    if (isSketchUpLayoutFile(name)) {
      const { tab, warnings } = await importLayoutBytes(session, bytes, name, { cloudFiles, buildInfo, picked });
      setImportNotice(warnings.length ? { fileName: name, warnings } : null);
      return tab;
    }
    const type = nativeDocumentType(name);
    if (type === 'model') {
      await stage?.('Reading model…');
      const opened = await openModelFile(bytes);
      await stage?.('Preparing workspace…');
      return session.openModelFile(opened, name, identity);
    }
    if (type === 'layout') {
      await stage?.('Reading drawing…');
      const opened = await openLayoutFile(bytes);
      await stage?.('Preparing workspace…');
      return session.openLayoutFile(opened, name, identity);
    }
    throw new Error('Choose a .pf, .pfl, .layout, .skp, .skb, .dae, .obj, .3ds, .stl, .dxf, .dwg, .gltf, .glb, .step, .stp, .zip, or .kmz file');
  };

  const openHandle = async (handle: BrowserDocumentHandle): Promise<void> => {
    await handleLoad.current;
    if (isSketchUpLayoutFile(handle.name) || isModelImportFile(handle.name)) {
      // Converted documents save as .pf/.pfl, so the original source handle is not kept.
      const file = await handle.getFile();
      if (isModelImportFile(file.name) && file.size > modelImportLimit(file.name)) throw new Error(tooLarge(file.name));
      if (isModelImportFile(file.name)) await readSketchUpFile(async () => new Uint8Array(await file.arrayBuffer()), file.name, undefined, file);
      else await openBytes(new Uint8Array(await file.arrayBuffer()), handle.name, undefined, file);
      return;
    }
    if (!nativeDocumentType(handle.name)) throw new Error('Choose a .pf, .pfl, .layout, .skp, .skb, .dae, .obj, .3ds, .stl, .dxf, .dwg, .gltf, .glb, .step, .stp, .zip, or .kmz file');
    for (const [id, current] of handles.current) {
      if (await current.isSameEntry?.(handle)) {
        session.activate(id);
        return;
      }
    }
    await session.loading.run(handle.name, 'Reading file…', async stage => {
      const file = await handle.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      let identity = handleStore.current ? `browser:${newGuid()}` : undefined;
      if (identity) {
        try {
          await handleStore.current!.put(identity, handle);
        } catch {
          // The file still opens when IndexedDB is unavailable.
          identity = undefined;
        }
      }
      let tab: DocumentTab;
      try {
        tab = await openBytes(bytes, file.name, identity, undefined, stage);
      } catch (cause) {
        if (identity) void handleStore.current?.delete(identity).catch(() => {});
        throw cause;
      }
      handles.current.set(tab.id, handle);
    });
  };

  const openDocument = async (): Promise<void> => {
    setError(null);
    if (isTauri()) {
      try {
        const { open } = await import('@tauri-apps/plugin-dialog');
        const path = await open({ multiple: false, directory: false });
        if (!path || Array.isArray(path)) return;
        const existing = session.tabs.find((tab) => tab.identity === path);
        if (existing) {
          session.activate(existing.id);
          return;
        }
        const { readFile } = await import('@tauri-apps/plugin-fs');
        const name = fileName(path);
        if (nativeDocumentType(name)) await session.loading.run(name, 'Reading file…', async stage => openBytes(await readFile(path), name, path, undefined, stage));
        else await openBytes(await readFile(path), name, path);
      } catch (cause) {
        if ((cause as Error).name !== 'AbortError') setError((cause as Error).message);
      }
      return;
    }
    if (!picker.showOpenFilePicker) {
      inputRef.current?.click();
      return;
    }
    try {
      const [handle] = await picker.showOpenFilePicker({ multiple: false, excludeAcceptAllOption: false });
      if (handle) await openHandle(handle);
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') setError((cause as Error).message);
    }
  };

  const openFallback = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (isModelImportFile(file.name) && file.size > modelImportLimit(file.name)) throw new Error(tooLarge(file.name));
      if (isModelImportFile(file.name)) await readSketchUpFile(async () => new Uint8Array(await file.arrayBuffer()), file.name, undefined, file);
      else if (nativeDocumentType(file.name)) await session.loading.run(file.name, 'Reading file…', async stage => openBytes(new Uint8Array(await file.arrayBuffer()), file.name, undefined, file, stage));
      else await openBytes(new Uint8Array(await file.arrayBuffer()), file.name, undefined, file);
      setError(null);
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') setError((cause as Error).message);
    }
  };

  const saveDocument = async (tab: DocumentTab, saveAs = false): Promise<boolean> => {
    setError(null);
    if (autosave && !saveAs) {
      try { await autosave.saveNow(tab); return true; }
      catch (cause) { setError((cause as Error).message); return false; }
    }
    const location = cloudLocation(tab.identity);
    if (!saveAs && location) {
      if (!cloudFiles) { setError('Cloud file storage is not configured. Use Save as… for a local copy.'); return false; }
      if (cloudSaving.current) return false;
      cloudSaving.current = true;
      try { await saveCloudDocument(cloudFiles, session, tab, cloudOwner, location.projectId, tab.name); return true; }
      catch (cause) { setError((cause as Error).message); return false; }
      finally { cloudSaving.current = false; }
    }
    let savedContent: string;
    let bytes: Uint8Array;
    try {
      savedContent = tab.type === 'model'
        ? modelContentKey(tab.app.document.doc) : layoutContentKey(tab.doc);
      bytes = tab.type === 'model'
        ? await encodeModelSnapshot(tab.app.document.doc.state, modelArchiveImages(tab.app.document.doc.state, tab.app.document.images)) : await encodeLayoutSnapshot(tab.doc.state);
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    }
    const markSaved = (name: string, identity?: string | null): void => {
      if (tab.type === 'model') session.markModelSaved(tab.id, name, identity, savedContent);
      else session.markLayoutSaved(tab.id, name, identity, savedContent);
    };
    if (isTauri()) {
      try {
        const { save } = await import('@tauri-apps/plugin-dialog');
        const chosen = !saveAs && tab.identity
          ? tab.identity
          : await save({ defaultPath: tab.name, filters: saveTauriFilters(tab) });
        if (!chosen) return false;
        const path = withExtension(chosen, tab);
        if (session.tabs.some((other) => other.id !== tab.id && other.identity === path)) {
          setError('This file is already open in another tab');
          return false;
        }
        const { writeFile } = await import('@tauri-apps/plugin-fs');
        await writeFile(path, bytes);
        markSaved(fileName(path), path);
        return true;
      } catch (cause) {
        setError((cause as Error).message);
        return false;
      }
    }
    let handle = saveAs ? undefined : handles.current.get(tab.id);
    let fallbackName = tab.name;
    try {
      if (!handle && picker.showSaveFilePicker) {
        handle = await picker.showSaveFilePicker({ suggestedName: tab.name, types: savePickerTypes(tab) });
      } else if (!handle && saveAs) {
        const requested = window.prompt(`Save ${tab.type === 'model' ? 'Model' : 'Layout'} as`, tab.name);
        if (!requested?.trim()) return false;
        fallbackName = withExtension(requested.trim(), tab);
      }
      if (handle) {
        await handleLoad.current;
        for (const [id, current] of handles.current) {
          if (id !== tab.id && await current.isSameEntry?.(handle)) {
            setError('This file is already open in another tab');
            return false;
          }
        }
        const writable = await handle.createWritable();
        await writable.write(bytes);
        await writable.close();
        const previousIdentity = tab.identity;
        let identity: string | null = null;
        if (handleStore.current) {
          const key = !saveAs && previousIdentity?.startsWith('browser:')
            ? previousIdentity : `browser:${newGuid()}`;
          try {
            await handleStore.current.put(key, handle);
            identity = key;
          } catch {
            // The saved file remains usable in the current session.
          }
        }
        handles.current.set(tab.id, handle);
        markSaved(handle.name, identity);
        if (previousIdentity?.startsWith('browser:') && previousIdentity !== identity)
          void handleStore.current?.delete(previousIdentity).catch(() => {});
      } else {
        download(bytes, fallbackName);
        if (saveAs) handles.current.delete(tab.id);
        if (tab.identity?.startsWith('browser:'))
          void handleStore.current?.delete(tab.identity).catch(() => {});
        markSaved(fallbackName, null);
      }
      return true;
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') setError((cause as Error).message);
      return false;
    }
  };

  /** Writes the model, or its selection, as STL; the tab keeps its own file, name, and saved state. */
  const exportModelStl = async (tabId: string, choice: StlExportChoice): Promise<void> => {
    const tab = session.tabs.find(candidate => candidate.id === tabId);
    if (tab?.type !== 'model') return;
    setError(null);
    const name = stlFileName(tab.name), host = tab.app.document;
    try {
      const { bytes, notes } = exportStl(host.doc.state, { unit: choice.unit, format: choice.format, name: tab.name,
        selection: choice.selectionOnly ? host.selection.refs : null });
      const output = packageModelExport(host.doc.state, bytes, name);
      const target = await chooseSaveTarget(output.fileName, output.packaged ? { description: 'STL with attribution', mime: 'application/zip', extension: 'zip' }
        : { description: 'STL', mime: 'model/stl', extension: 'stl' });
      if (!target) return;
      await target.write(output.bytes);
      setImportNotice(notes.length ? { fileName: name, warnings: notes, exported: true, format: 'STL' } : null);
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') setError((cause as Error).message);
    }
  };

  /**
   * Writes the model, or its selection, as glTF, OBJ or COLLADA with its textures; the tab keeps its own file,
   * name, and saved state.
   */
  const exportModelFile = async (tabId: string, format: ModelExportFormat, choice: ModelExportChoice): Promise<void> => {
    const tab = session.tabs.find(candidate => candidate.id === tabId);
    if (tab?.type !== 'model') return;
    setError(null);
    const host = tab.app.document;
    const options = { name: tab.name, selection: choice.selectionOnly ? host.selection.refs : null, image: (id: number) => {
      const blob = host.images.get(id as never), asset = host.images.asset(id as never) ?? host.doc.state.images.get(id as never);
      return blob ? { bytes: blob.bytes, mime: blob.mime, name: asset?.name ?? `image${id}` } : undefined;
    } };
    const label = { skp: 'SketchUp', gltf: 'glTF', obj: 'OBJ', collada: 'COLLADA' }[format];
    try {
      const { bytes, fileName, notes } = format === 'skp' ? exportSkp(host.doc.state, options) : format === 'gltf' ? exportGlb(host.doc.state, options)
        : format === 'obj' ? exportObj(host.doc.state, { ...options, unit: choice.unit, up: choice.up }) : exportCollada(host.doc.state, options);
      const output = packageModelExport(host.doc.state, bytes, fileName);
      const extension = output.fileName.slice(output.fileName.lastIndexOf('.'));
      const mime = extension === '.skp' ? 'application/octet-stream' : extension === '.glb' ? 'model/gltf-binary' : extension === '.zip' ? 'application/zip' : 'model/vnd.collada+xml';
      const target = await chooseSaveTarget(output.fileName, { description: label, mime, extension: extension.slice(1) });
      if (!target) return;
      await target.write(output.bytes);
      setImportNotice(notes.length ? { fileName, warnings: notes, exported: true, format: label } : null);
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') setError((cause as Error).message);
    }
  };

  /**
   * Writes the model, or its selection, as a STEP file. The save location is asked first, since the conversion takes
   * a while and browsers open their save picker only right after a click. Resolves when the file is written (or the
   * person cancelled the save); `signal` stops the conversion.
   */
  const exportStepFile = async (tabId: string, choice: ModelExportChoice, signal: AbortSignal): Promise<void> => {
    const tab = session.tabs.find(candidate => candidate.id === tabId);
    if (tab?.type !== 'model') return;
    setError(null);
    const host = tab.app.document, fileName = exportFileName(tab.name, STEP_EXTENSION);
    const attributed = !!host.doc.state.meta.attributions?.length;
    const target = await chooseSaveTarget(attributed ? fileName.replace(/\.step$/i, '.zip') : fileName, attributed ? { description: 'STEP with attribution', mime: 'application/zip', extension: 'zip' } : { description: 'STEP', mime: 'model/step', extension: STEP_EXTENSION.slice(1) });
    if (!target) return;
    try {
      const { bytes, notes } = await exportStep(host.doc.state, { name: tab.name, selection: choice.selectionOnly ? host.selection.refs : null, signal });
      if (signal.aborted) return;
      await target.write(packageModelExport(host.doc.state, bytes, fileName).bytes);
      setImportNotice(notes.length ? { fileName, warnings: notes, exported: true, format: 'STEP' } : null);
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') throw cause;
    }
  };

  const closeTab = (id: string): void => {
    const tab = session.tabs.find((candidate) => candidate.id === id);
    if (!tab) return;
    if (autosave?.automatic) {
      if (closingSaves.current.has(id)) return;
      closingSaves.current.add(id);
      void autosave.saveNow(tab).then(() => { session.close(id); }).catch(cause => {
        setError((cause as Error).message); setClosingId(id);
      }).finally(() => closingSaves.current.delete(id));
      return;
    }
    if (session.isDirty(tab) || autosave?.needsSave(tab)) {
      setError(null);
      setClosingId(id);
      return;
    }
    session.close(id);
    handles.current.delete(id);
    if (tab.identity?.startsWith('browser:'))
      void handleStore.current?.delete(tab.identity).catch(() => {});
  };

  const finishClose = async (choice: 'save' | 'discard' | 'cancel'): Promise<void> => {
    if (closingId && closingSaves.current.has(closingId)) return;
    if (choice === 'cancel') {
      setError(null); setClosingId(null);
      return;
    }
    const tab = session.tabs.find((candidate) => candidate.id === closingId);
    if (!tab) {
      setClosingId(null);
      return;
    }
    closingSaves.current.add(tab.id); setClosingBusy(true);
    try {
      if (choice === 'save') {
        if (!(await saveDocument(tab))) return;
        if (session.isDirty(tab) || autosave?.needsSave(tab)) {
          setError('New changes were made while saving. Save again before closing.');
          return;
        }
      }
      session.close(tab.id, true);
      handles.current.delete(tab.id);
      if (tab.identity?.startsWith('browser:'))
        void handleStore.current?.delete(tab.identity).catch(() => {});
      setError(null); setClosingId(null);
    } finally { closingSaves.current.delete(tab.id); setClosingBusy(false); }
  };

  const active = session.active;
  const closeCloudBrowser = (): void => {
    if (cloudBrowser?.saveTab && !cloudBrowser.saveAsTemplate) autosave?.pause(cloudBrowser.saveTab, false);
    setCloudBrowser(null);
  };
  const makeCloudCopy = (): void => {
    const tab = session.active;
    void (async () => {
      try { await autosave?.saveNow(tab); } catch { /* A stale head may still be saved as a separate file. */ }
      autosave?.pause(tab, true); setCloudBrowser({ saveTab: tab });
    })();
  };
  const saveTemplate = (): void => {
    if (session.active.type === 'layout' && cloudFiles) setCloudBrowser({ saveTab: session.active, saveAsTemplate: true });
  };
  const fileActions = useRef({ saveTemplate, save: () => { if (autosave && cloudFiles) setSaveVersion(session.active); else void saveDocument(session.active); }, saveAs: () => {
    if (autosave) makeCloudCopy(); else void saveDocument(session.active, true);
  } });
  fileActions.current = { saveTemplate, save: () => { if (autosave && cloudFiles) setSaveVersion(session.active); else void saveDocument(session.active); }, saveAs: () => {
    if (autosave) makeCloudCopy(); else void saveDocument(session.active, true);
  } };
  useEffect(() => {
    const saveKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') return;
      event.preventDefault(); event.stopPropagation();
      if (event.repeat || commonsActive || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      fileActions.current.save();
    };
    window.addEventListener('keydown', saveKey, true);
    return () => window.removeEventListener('keydown', saveKey, true);
  }, [commonsActive]);
  useEffect(() => {
    const tab = session.active;
    const registry = tab.type === 'model' ? tab.app.commands : tab.commands;
    const off = [registry.register(defineCommand({
      id: 'file.save', title: autosave ? 'Save version' : 'Save', category: 'file', menu: 'File', icon: 'save',
      keybinding: 'Mod+S', params: z.object({}), undoable: false, run: () => fileActions.current.save(),
    })), registry.register(defineCommand({
      id: 'file.saveAs', title: 'Save As…', category: 'file', menu: 'File', icon: 'save-as',
      params: z.object({}), undoable: false, run: () => fileActions.current.saveAs(),
    }))];
    if (tab.type === 'layout') off.push(registry.register(defineCommand({
      id: 'file.saveTemplate', title: 'Save as Template…', category: 'file', menu: 'File', icon: 'document-template',
      params: z.object({}), undoable: false, when: () => !!cloudFiles, run: () => fileActions.current.saveTemplate(),
    })));
    return () => off.forEach(dispose => dispose());
  }, [session, session.activeId, cloudFiles]);
  const closingTab = session.tabs.find((candidate) => candidate.id === closingId);
  /** An update that has waited a week must be installed before another document opens. */
  const newLayout = (): void => { if (allowOpeningDocument()) setChoosingTemplate(true); };
  const menuItems: { label: string; enabled: boolean; action: () => void; command?: string; separated?: boolean }[] = [
    ...(!autosave ? [
      { label: 'Browse Cloud…', enabled: !!cloudFiles, action: () => { if (onHome) onHome(); else setCloudBrowser({}); } },
      { label: 'Save to Cloud…', enabled: !!cloudFiles, action: () => setCloudBrowser({ saveTab: session.active }) },
    ] : []),
    { label: 'New Model', enabled: true, action: () => { if (allowOpeningDocument()) session.newModel(); } },
    { label: 'New Layout', enabled: true, action: newLayout },
    ...(active.type === 'layout' ? [{ label: 'Import...', command: 'layout.import', enabled: active.commands.isEnabled('layout.import'), action: () => active.commands.execute('layout.import') }] : []),
    ...(active.type === 'model' ? [{ label: 'Import...', command: 'file.import', enabled: !modelImportRun.current, action: () => importModel() }] : []),
    ...(active.type === 'layout' ? [{ label: 'Print…', command: 'layout.print', enabled: active.commands.isEnabled('layout.print'), action: () => active.commands.execute('layout.print') }] : []),
    {
      label: 'Open…',
      enabled: true,
      action: () => {
        if (allowOpeningDocument()) void openDocument();
      },
    },
    {
      label: autosave ? 'Save version\u2026' : 'Save', command: 'file.save',
      enabled: true,
      action: () => {
        fileActions.current.save();
      },
    },
    {
      label: 'Save As…', command: 'file.saveAs',
      enabled: true,
      action: () => {
        fileActions.current.saveAs();
      },
    },
    ...(active.type === 'layout' ? [{ label: 'Save as Template…', command: 'file.saveTemplate', enabled: !!cloudFiles, action: saveTemplate }] : []),
    { label: 'Export…', enabled: active.type === 'model' || active.commands.isEnabled('layout.export.image'), action: () => {
      if (active.type === 'layout') active.commands.execute('layout.export.image');
      else setModelExport({ tabId: active.id, format: 'stl' });
    } },
  ];

  const menuTargetId = (label: string): string => `menu:${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`;
  useLayoutEffect(() => {
    if (!menuRoot.current) return;
    return registerGuidanceTargets({ root: menuRoot.current,
      targets: menuItems.map(item => ({ id: menuTargetId(item.label), label: item.label, surface: 'menu' as const,
        route: `Main menu > ${item.label}`, enabled: item.enabled,
        action: item.command ?? `${active.type}:${item.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` })),
      reveal: () => setMenuOpen(true),
    });
  });

  return (
    <header className="pf-topbar" data-tauri-drag-region>
      <button type="button" className="pf-brand" aria-label={tr('PushForm home')} onClick={onHome}>
        <img className="pf-brand-logo" src="/pf-logo-mark.svg" alt="" width={24} height={24} />
        <span className="pf-brand-name">PushForm</span>
      </button>
      <div className="pf-topbar-menu" ref={menuRoot}>
        <button
          type="button"
          className="pf-iconbtn"
          aria-label={tr('Main menu')}
          data-guidance-id="menu:main"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="menu" />
        </button>
        {menuOpen ? (
          <ul className="pf-menu" role="menu" onMouseLeave={() => setMenuOpen(false)}>
            {menuItems.map((item) => (
              <li key={item.label} role="none" className={item.separated ? 'has-separator' : undefined}>
                <button
                  type="button"
                  role="menuitem"
                  data-guidance-id={menuTargetId(item.label)}
                  data-guidance-action={item.command}
                  data-guidance-route={`Main menu > ${item.label}`}
                  className="pf-menu-item"
                  disabled={!item.enabled}
                  onClick={() => {
                    setMenuOpen(false);
                    item.action();
                  }}
                >
                  {tr(item.label)}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <input
        ref={inputRef}
        type="file"
        hidden
        aria-label={tr('Open PushForm file')}
        onChange={(event) => {
          void openFallback(event);
        }}
      />
      <input ref={modelImportInput} type="file" hidden accept={MODEL_ACCEPT} aria-label={tr('Import model file')}
        onChange={event => { void importModelFallback(event); }} />
      {saveVersion && autosave && cloudFiles ? <SaveVersionDialog tab={saveVersion} session={session} files={cloudFiles} saves={autosave} onClose={() => setSaveVersion(null)} onShare={commons?.account ? setPublishSnapshot : undefined} /> : null}
      {publishSnapshot && commons?.account ? <PublishSnapshot account={commons.account} filesUrl={commons.filesUrl} snapshot={publishSnapshot} onClose={() => setPublishSnapshot(null)} /> : null}
      <DocumentTabs onActivate={onModelTab} activeExtra={commonsActive} extraTab={commonsOpen && onBrowseCommons ? <div className={`pf-document-tab${commonsActive ? ' is-active' : ''}`}>
        <button type="button" className="pf-document-tab-select" aria-current={commonsActive ? 'page' : undefined} onClick={onBrowseCommons}><Icon name="commons" size={16}/><span className="pf-document-tab-name">Commons</span></button>
        <button type="button" className="pf-document-tab-close" aria-label={tr('Close Commons')} onClick={onCloseCommons}>×</button>
      </div> : undefined} session={session} onClose={closeTab} onNewLayout={newLayout} />
      {choosingTemplate ? <LayoutTemplateChooser busy={templateBusy} savedTemplates={cloudFiles ?
        <CloudBrowser api={cloudFiles} session={session} owner={cloudOwner} templatesOnly embedded
          onBusyChange={setTemplateBusy} onClose={() => setChoosingTemplate(false)} /> : undefined} onCancel={() => setChoosingTemplate(false)} onCreate={templateId => {
        session.newLayout(templateId); setChoosingTemplate(false);
      }} /> : null}
      <ToolButton type="button" className="pf-iconbtn pf-document-save" aria-label={autosave ? tr('Save version') : tr('Save')}
        title={`${autosave ? tr('Save version') : tr('Save')} (${typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘S' : 'Ctrl+S'})`}
        disabled={commonsActive} onClick={() => fileActions.current.save()}><Icon name="save" size={20}/></ToolButton>
      <CommandSearch compact source={() => commandSearchSourceFor(session.active)} />
      <AccountControl compact cloud={cloud} onExtensions={onExtensions} />
      {aboutOpen ? <AboutDialog build={buildInfo ?? UNKNOWN_BUILD} onClose={() => setAboutOpen(false)} /> : null}
      {cloudBrowser && cloudFiles ? <CloudBrowser api={cloudFiles} session={session} owner={cloudOwner}
        saveTab={cloudBrowser.saveTab} saveAsTemplate={cloudBrowser.saveAsTemplate} forceCopy={!!autosave} onClose={closeCloudBrowser} /> : null}
      {!closingId && (error || session.recoveryError) ? (
        <span className="pf-file-error" role="alert">
          {error ?? session.recoveryError}
        </span>
      ) : null}
      {importNotice ? <LayoutImportDialog {...importNotice} onClose={() => setImportNotice(null)} /> : null}
      {meshPrompt ? <MeshImportDialog fileName={meshPrompt.fileName} kind={meshPrompt.kind} extent={meshPrompt.extent}
        initial={rememberedMeshOptions(meshPrompt.kind)} units={(() => {
          // Sizes read in the units of the model receiving the import; a new model starts with the default units.
          const tab = session.tabs.find(candidate => candidate.id === meshPrompt.destination);
          return tab?.type === 'model' ? tab.app.document.doc.state.meta.units : DEFAULT_UNITS;
        })()} onCancel={() => { meshPrompt.resolve(null); setMeshPrompt(null); }}
        onImport={options => { meshPrompt.resolve(options); setMeshPrompt(null); }} /> : null}
      {(() => {
        const tab = modelExport ? session.tabs.find(candidate => candidate.id === modelExport.tabId) : undefined;
        if (!modelExport || tab?.type !== 'model') return null;
        const viewport = tab.app.viewport;
        return <ModelExportDialog attributionState={tab.app.document.doc.state} modelName={tab.name} initialFormat={modelExport.format} hasSelection={!tab.app.document.selection.isEmpty}
          encodeNative={() => encodeModelSnapshot(tab.app.document.doc.state, modelArchiveImages(tab.app.document.doc.state, tab.app.document.images))}
          view={viewport.size} render={(width, height, options) => viewport.renderImage(width, height, options)}
          onGeometryExport={(format, choice, stlFormat) => {
            if (format === 'step') {
              const run = new AbortController();
              modelExportRun.current = run;
              return exportStepFile(tab.id, choice, run.signal).finally(() => { if (modelExportRun.current === run) modelExportRun.current = null; });
            }
            setModelExport(null);
            if (format === 'stl') void exportModelStl(tab.id, { unit: choice.unit, format: stlFormat, selectionOnly: choice.selectionOnly });
            else void exportModelFile(tab.id, format, choice);
          }} onClose={() => { modelExportRun.current?.abort(); setModelExport(null); }} />;
      })()}
      {modelImportNotice ? <ModelImportDialog {...modelImportNotice} onClose={() => {
        modelImportRun.current?.abort(); setModelImportNotice(null);
      }} /> : null}
      {closingId && <UnsavedChangesDialog name={closingTab?.name ?? 'this document'} busy={closingBusy} error={error}
        onChoose={choice => { void finishClose(choice); }}/>}
      {!closingId && recoveries.length > 0 ? (
        <div className="pf-modal-backdrop">
          <div className="pf-modal" role="dialog" aria-modal="true" aria-label="Recover Layout document">
            <p>Recover unsaved changes to {recoveries[0]!.name}?</p>
            <div className="pf-modal-actions">
              <button type="button" onClick={() => resolveRecovery(recoveries[0]!, true)}>Recover</button>
              <button type="button" onClick={() => resolveRecovery(recoveries[0]!, false)}>{tr('Discard')}</button>
            </div>
          </div>
        </div>
      ) : null}
    </header>
  );
}
