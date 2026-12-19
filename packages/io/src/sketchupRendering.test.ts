// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { sketchUpMetadata } from './sketchupRendering';

const fixture = (name: string) => readFileSync(new URL(`../../testing/assets/sketchup/${name}.skp`, import.meta.url));

describe('SketchUp model rendering without reader extensions', () => {
  it.each([17, 27])('recovers the current settings for version %i', version => {
    const bytes = fixture(`style-wireframe-20${version}`);
    const result = sketchUpMetadata(bytes, { version: `{${version}.0.1}`, styles: [] });
    expect(result.renderingOptions).toMatchObject({
      RenderMode: 0, DrawSilhouettes: false, SilhouetteWidth: 4, BackgroundColor: [20, 30, 40, 255],
      DrawGround: false, SectionCutWidth: 7,
    });
    expect(result.sectionDisplay).toEqual({ planes: true, cuts: true });
  });

  it('takes explicit public values and uses the working style for unset colours', () => {
    const model = sketchUpMetadata(fixture('section-display-2027'), {
      version: '{27.0.1}', colorByTag: false, faceFrontColor: [1, 2, 3],
      styles: [
        { name: 'Saved', active: true, items: { 4000: { type: 4, value: '-1' } } },
        { name: 'Edited', workingCopy: true, items: { 4000: { type: 4, value: '-16776961' } } },
      ],
    });
    expect(model.sectionDisplay).toEqual({ planes: false, cuts: true });
    expect(model.renderingOptions).toMatchObject({
      BackgroundColor: [255, 0, 0, 255], DisplayColorByLayer: false, FaceFrontColor: [1, 2, 3, 255],
    });
  });

  it('keeps nested tag folders and stops at a truncated tag reference', () => {
    const record = (tag: number, ...children: Uint8Array[]) => {
      const body = Buffer.concat(children);
      const header = Buffer.alloc(6);
      header.writeUInt16LE(tag);
      header.writeUInt32LE(body.length, 2);
      return Buffer.concat([header, body]);
    };
    const inner = record(16000, record(16001, Buffer.from('Trim')), record(16004, Uint8Array.of(2, 1, 1, 3, 2)));
    const outer = record(16000, record(16001, Buffer.from('Archive')), record(16002, Uint8Array.of(1)), record(16003, inner));
    const root = record(16000, record(16003, outer));
    const data = record(500, record(504, record(15000, record(15003, root))));
    const result = sketchUpMetadata(zipSync({ 'model.dat': data }), { version: '{27.0.1}', styles: [] });
    expect(result.tagFolders).toEqual([
      { name: 'Archive', hidden: true, parent: null },
      { name: 'Trim', hidden: false, parent: 0 },
    ]);
    expect(result.folderByTag).toEqual(new Map([[257, 1]]));
  });

  it('leaves truncated optional data unspecified', () => {
    for (const version of [17, 27]) {
      const bytes = fixture(`style-wireframe-20${version}`).subarray(0, 128);
      expect(sketchUpMetadata(bytes, { version: String(version), styles: [] }))
        .toEqual({ unitsOptions: null, renderingOptions: null, sectionDisplay: null });
    }
  });
});
