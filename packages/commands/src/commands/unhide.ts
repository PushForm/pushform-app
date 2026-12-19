// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { z } from 'zod';
import type { EntityContainer } from '@pushform/model';
import { DocumentHost } from '../host/DocumentHost';
import { hostOf, SERVICE_DOCUMENT } from '../host/services';
import { defineCommand } from '../registry/Command';
import { currentContainer, draftContainerAt } from './context';

type Restore = (draft: EntityContainer) => void;

// Match only explicit visibility flags in this definition. Never traverse instances or change tags.
const cache = new WeakMap<EntityContainer, Map<string, Restore>>();
function hiddenTargets(container: EntityContainer) {
  const cached = cache.get(container);
  if (cached) return cached;
  const targets = new Map<string, Restore>();
  function collect<K>(path: (string | number)[], table: (c: EntityContainer) => ReadonlyMap<K, { hidden: boolean }>) {
    for (const [id, entity] of table(container)) {
      if (entity.hidden) targets.set(JSON.stringify([...path, id]), draft => { table(draft).get(id)!.hidden = false; });
    }
  }
  for (const key of ['instances', 'bodies', 'meshParts', 'guides', 'images', 'sectionPlanes', 'texts', 'dimensions'] as const) {
    collect([key], c => c[key]);
  }
  collect(['sketch', 'faces'], c => c.sketch.faces);
  collect(['sketch', 'edges'], c => c.sketch.edges);
  for (const [id, body] of container.bodies) {
    collect(['bodies', id, 'faces'], c => c.bodies.get(id)!.faces);
    collect(['bodies', id, 'edges'], c => c.bodies.get(id)!.edges);
    for (const face of body.imprints.keys()) {
      collect(['bodies', id, 'imprints', face, 'edges'], c => c.bodies.get(id)!.imprints.get(face)!.edges);
    }
  }
  cache.set(container, targets);
  return targets;
}

const hideCommands = new Set([
  'geometry.setHidden', 'instance.setHidden', 'bodies.setHidden', 'sectionPlane.setHidden',
  'text.setHidden', 'sketch.setEdgeFlags', 'edges.setFlags',
]);

// Applied undo entries already track undo, redo and branching. Use actual changes, not the
// original selection, which can include already hidden entities. Never replay unrelated edits.
function recovery(host: DocumentHost, mode: 'Last' | 'All') {
  const all = hiddenTargets(currentContainer(host));
  if (mode === 'All') return all;
  const last = new Set<Restore>();
  const entries = host.undoStack.entries;
  for (let i = entries.length - 1; all.size && !last.size && i >= 0; i--) {
    const entry = entries[i]!;
    if (!entry.commandId || !hideCommands.has(entry.commandId)) continue;
    for (const { path, value } of entry.patches) {
      if (value !== true || path.at(-1) !== 'hidden' || path[0] !== 'definitions' ||
          path[1] !== host.context.definitionId || path[2] !== 'entities') continue;
      const restore = all.get(JSON.stringify(path.slice(3, -1)));
      if (restore) last.add(restore);
    }
  }
  return last;
}

export const unhideCommands = (['Last', 'All'] as const).map(mode => defineCommand({
  id: `edit.unhide${mode}`,
  title: `Unhide ${mode}`,
  category: 'edit',
  params: z.object({}),
  undoable: true,
  when(ctx) {
    const host = ctx.services.get(SERVICE_DOCUMENT);
    return host instanceof DocumentHost && recovery(host, mode).size > 0;
  },
  run(ctx) {
    const host = hostOf(ctx);
    const targets = recovery(host, mode);
    if (targets.size) host.edit(`Unhide ${mode}`, draft => {
      const container = draftContainerAt(draft, host.context.path);
      for (const restore of targets.values()) restore(container);
    });
    return targets.size;
  },
}));
