// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright 2026 PushForm contributors
import { unzipEntries } from './nativeArchive';

type Color = [number, number, number, number];
type RenderingOptions = Record<string, number | boolean | Color>;
interface Style {
  name: string;
  active?: boolean;
  workingCopy?: boolean;
  items?: Record<number, { type: number; value: string }>;
}
interface Model {
  version: string;
  styles: Style[];
  renderingOptions?: RenderingOptions | null;
  sectionDisplay?: { planes: boolean; cuts: boolean } | null;
  faceFrontColor?: [number, number, number] | null;
  faceBackColor?: [number, number, number] | null;
  colorByTag?: boolean;
}

// Each row maps a model setting to its encoding, VFF tag and classic byte
// offset (SketchUp 6–2016 layout). An optional fourth entry is the first
// classic version carrying this field. Colours are stored in RGBA order.
const fields = {
  RenderMode: ['i', 29501, 2],
  ModelTransparency: ['b', 29502, 6],
  Texture: ['b', 29504, 32],
  EdgeDisplayMode: ['i', 29505, 9],
  DisplaySketchAxes: ['b', 29507, 119],
  HideConstructionGeometry: ['b', 29510, 122],
  DisplayColorByLayer: ['b', 29511, 31],
  EdgeColorMode: ['i', 29512, 33],
  JitterEdges: ['b', 29515, 8],
  ExtendLines: ['b', 29517, 37],
  LineExtension: ['i', 29518, 38],
  DrawSilhouettes: ['b', 29519, 42],
  SilhouetteWidth: ['i', 29520, 43],
  DrawDepthQue: ['b', 29521, 47],
  DepthQueWidth: ['i', 29522, 48],
  DrawLineEnds: ['b', 29523, 52],
  LineEndWidth: ['i', 29524, 53],
  DrawBackEdges: ['b', 29526, 189, 8],
  BackgroundColor: ['c', 29527, 13],
  ForegroundColor: ['c', 29528, 17],
  HighlightColor: ['c', 29529, 21],
  LockedColor: ['c', 29530, 176, 5],
  ConstructionColor: ['c', 29531, 25],
  FaceFrontColor: ['c', 29532, 63],
  FaceBackColor: ['c', 29533, 67],
  SkyColor: ['c', 29541, 123],
  GroundColor: ['c', 29543, 131],
  DrawHorizon: ['b', 29544, 135],
  DrawGround: ['b', 29545, 136],
  DrawUnderground: ['b', 29546, 137],
  GroundTransparency: ['i', 29547, 138],
  SectionActiveColor: ['c', 29552, 142],
  SectionInactiveColor: ['c', 29553, 146],
  SectionDefaultCutColor: ['c', 29554, 150],
  SectionDefaultFillColor: ['c', 29555, -1],
  SectionCutWidth: ['i', 29556, 154],
  SectionCutFilled: ['b', 29558, -1],
  DrawHidden: ['b', 29568, 58],
} as const;

type Name = keyof typeof fields;
type Kind = 'b' | 'i' | 'c';

const sizes = { b: 1, i: 4, c: 4 };
const names = Object.keys(fields) as Name[];
const byTag = new Map<number, Name>(names.map(name => [fields[name][1], name]));

function read(view: DataView, at: number, kind: Kind): RenderingOptions[string] | undefined {
  if (at < 0 || at + sizes[kind] > view.byteLength) return undefined;
  switch (kind) {
    case 'b': {
      const byte = view.getUint8(at);
      return byte <= 1 ? byte === 1 : undefined;
    }
    case 'i': return view.getInt32(at, true);
    case 'c': return [view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3)];
  }
}

function sections(out: RenderingOptions, bits: number): void {
  out.DisplaySectionPlanes = (bits & 1) !== 0;
  out.DisplaySectionCuts = (bits & 2) !== 0;
}

// The model record follows CCamera. Versions 4 and 5 omit several groups of fields.
function offset(base: number, ver: number): number {
  let at = base;
  if (ver <= 5) {
    if (base >= 89 && base <= 122) return -1;
    if (base >= 123) at -= 34;
  }
  if (ver === 4) {
    if (base >= 47 && base <= 57) return -1;
    if (base >= 58) at -= 11;
  }
  if (ver >= 17) at++;
  if (ver >= 18 && base >= 162) at += 5; // section fill
  if (ver >= 19 && base >= 9) at++;
  if (ver >= 20 && base >= 59) at++; // separate hidden objects flag
  return at;
}

function classicRenderingOptions(data: Uint8Array, start: number | null, ver: number): RenderingOptions | null {
  if (start === null || start < 0 || start >= data.length || ver < 4 || ver > 20) return null;
  const view = new DataView(data.buffer, data.byteOffset + start, data.length - start);
  const out: RenderingOptions = {};
  for (const name of names) {
    const [kind, , base, since] = fields[name];
    if (since !== undefined && ver < since) continue;
    let at = offset(base, ver);
    if (name === 'SectionDefaultFillColor') at = ver >= 18 ? offset(162, ver) - 5 : -1;
    if (name === 'SectionCutFilled') at = ver >= 18 ? offset(162, ver) - 1 : -1;
    if (at < 0) continue;
    const value = read(view, at, kind);
    if (value === undefined) return null;
    out[name] = value;
  }
  // A classic record has no tag or length. Reject a misaligned camera tail.
  const sectionAt = offset(158, ver);
  if (sectionAt + 4 > view.byteLength) return null;
  const bits = view.getUint32(sectionAt, true);
  const valid = (n: unknown, max: number) => typeof n === 'number' && n >= 0 && n <= max;
  if (bits > 3 || !valid(out.RenderMode, 6) || !valid(out.EdgeDisplayMode, 1) ||
      !valid(out.EdgeColorMode, 2) || !valid(out.GroundTransparency, 100)) return null;
  sections(out, bits);
  if (ver < 18) out.SectionCutFilled = false;

  return out;
}

/** Decode the model's 0x733c record, independent of any scene overrides. */
function vffRenderingOptions(body: Uint8Array, style?: Pick<Style, 'items'>): RenderingOptions | null {
  const view = new DataView(body.buffer, body.byteOffset, body.length);
  const out: RenderingOptions = {};
  for (let p = 0; p + 6 <= body.length;) {
    const tag = view.getUint16(p, true);
    const size = view.getUint32(p + 2, true);
    p += 6;
    if (size > body.length - p) break;
    const name = byTag.get(tag);
    if (tag === 29557 && size === 4) {
      const bits = view.getUint32(p, true);
      if (bits <= 3) sections(out, bits);
    } else if (name && size === sizes[fields[name][0]]) {
      const value = read(view, p, fields[name][0]);
      if (value !== undefined) out[name] = value;
    }
    p += size;
  }
  // Alpha zero delegates these colours to the current style's packed ABGR values.
  for (const [name, id] of [['BackgroundColor', 4000], ['ForegroundColor', 1014]] as const) {
    const color = out[name];
    if (Array.isArray(color) && color[3]) continue;
    delete out[name];
    const item = style?.items?.[id];
    if (item?.type !== 4 || !/^[+-]?\d+$/.test(item.value)) continue;
    const v = Number(item.value);
    if (Number.isSafeInteger(v)) out[name] = [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24];
  }
  return Object.keys(out).length ? out : null;
}

// The model camera is the first CCamera declaration. Its 137-byte fixed body
// and two-byte field precede a length-prefixed UTF-16 description and trailer.
function cameraEnd(data: Uint8Array, version: number): number | null {
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const tag = [7, 0, 67, 67, 97, 109, 101, 114, 97];
  for (let i = 0; i + 156 <= data.length; i++) {
    if (data[i] !== 255 || data[i + 1] !== 255 || !tag.every((v, j) => data[i + 4 + j] === v)) continue;
    let p = i + 152;
    if (data[p] !== 255 || data[p + 1] !== 254 || data[p + 2] !== 255) return null;
    let length = data[p + 3]!;
    p += 4;
    if (length === 255) {
      if (p + 2 > data.length) return null;
      length = view.getUint16(p, true);
      p += 2;
      if (length === 65535) {
        if (p + 4 > data.length) return null;
        length = view.getUint32(p, true);
        p += 4;
      }
    }
    return p + 2 * length + (version <= 5 ? 8 : 33);
  }
  return null;
}

// Only follow the model envelope. Scene rendering records share the inner
// tag but are stored elsewhere. Never inflate textures or embedded models.
function modelRenderingBody(bytes: Uint8Array): Uint8Array | null {
  const zip = bytes.subarray(0, 4096).findIndex((v, i) =>
    v === 80 && bytes[i + 1] === 75 && bytes[i + 2] === 3 && bytes[i + 3] === 4);
  if (zip < 0) return null;
  let selected = false;
  const files = unzipEntries(bytes.subarray(zip), (name, file) => {
    if (selected || name.toLowerCase() !== 'model.dat' || file.originalSize > 128 * 1024 * 1024) return false;
    selected = true;
    return true;
  });
  const data = Object.values(files)[0];
  if (!data) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  function child(start: number, end: number, tag: number): [number, number] | null {
    for (let p = start; p + 6 <= end;) {
      const next = p + 6 + view.getUint32(p + 2, true);
      if (next > end) return null;
      if (view.getUint16(p, true) === tag) return [p + 6, next];
      p = next;
    }
    return null;
  }
  const model = child(0, data.length, 500);
  const wrapper = model && child(...model, 507);
  const record = wrapper && child(...wrapper, 29500);
  return record ? data.subarray(...record) : null;
}

/** Read only settings absent from the reader API. Saved scenes have their own overrides. */
export function sketchUpRendering(bytes: Uint8Array, model: Model) {
  if (model.renderingOptions !== undefined && model.sectionDisplay !== undefined)
    return { renderingOptions: model.renderingOptions, sectionDisplay: model.sectionDisplay };
  const version = Number(/^\{?(\d+)/.exec(model.version)?.[1]);
  let decoded: RenderingOptions | null = null;
  if (version >= 4 && version <= 20) {
    decoded = classicRenderingOptions(bytes, cameraEnd(bytes, version), version);
  } else if (version >= 21) {
    const style = model.styles.find(s => s.workingCopy) ?? model.styles.find(s => s.active);
    try {
      const body = modelRenderingBody(bytes);
      if (body) decoded = vffRenderingOptions(body, style);
    } catch {
      // Optional display data must not prevent opening geometry the reader recovered.
    }
  }
  const options: RenderingOptions = { ...decoded, ...model.renderingOptions };
  if (model.faceFrontColor) options.FaceFrontColor = [...model.faceFrontColor, 255];
  if (model.faceBackColor) options.FaceBackColor = [...model.faceBackColor, 255];
  if (model.colorByTag !== undefined) options.DisplayColorByLayer = model.colorByTag;
  const { DisplaySectionPlanes: planes, DisplaySectionCuts: cuts } = options;
  const sectionDisplay = model.sectionDisplay !== undefined ? model.sectionDisplay :
    typeof planes === 'boolean' && typeof cuts === 'boolean' ? { planes, cuts } : null;
  return { renderingOptions: Object.keys(options).length ? options : null, sectionDisplay };
}
