// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { readFileSync } from 'node:fs';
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

  it('leaves truncated optional data unspecified', () => {
    for (const version of [17, 27]) {
      const bytes = fixture(`style-wireframe-20${version}`).subarray(0, 128);
      expect(sketchUpMetadata(bytes, { version: String(version), styles: [] }))
        .toEqual({ unitsOptions: null, renderingOptions: null, sectionDisplay: null });
    }
  });
});
