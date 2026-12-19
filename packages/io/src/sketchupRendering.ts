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
function modelData(bytes: Uint8Array): Uint8Array | null {
  const zip = bytes.subarray(0, 4096).findIndex((v, i) =>
    v === 80 && bytes[i + 1] === 75 && bytes[i + 2] === 3 && bytes[i + 3] === 4);
  if (zip < 0) return null;
  let selected = false;
  const files = unzipEntries(bytes.subarray(zip), (name, file) => {
    if (selected || name.toLowerCase() !== 'model.dat' || file.originalSize > 128 * 1024 * 1024) return false;
    selected = true;
    return true;
  });
  return Object.values(files)[0] ?? null;
}

// VFF tables use little-endian tag and size headers. Stay inside the parent
// record and follow only known containers, so a damaged table stays optional.
function* records(data: Uint8Array | undefined, tag: number) {
  if (!data) return;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  for (let p = 0; p + 6 <= data.length;) {
    const end = p + 6 + view.getUint32(p + 2, true);
    if (end > data.length) return;
    if (view.getUint16(p, true) === tag) yield data.subarray(p + 6, end);
    p = end;
  }
}

function child(data: Uint8Array | undefined, ...path: number[]): Uint8Array | undefined {
  for (const tag of path) data = records(data, tag).next().value ?? undefined;
  return data;
}

function entityId(bytes?: Uint8Array) {
  if (!bytes?.length || bytes.length > 8) return;
  let id = 0;
  for (let i = bytes.length - 1; i >= 0; i--) id = id * 256 + bytes[i]!;
  return Number.isSafeInteger(id) ? id : undefined;
}

export interface SketchUpFont {
  name: string; size: number; bold: boolean; italic: boolean; worldSize: boolean; height: number;
}

function modelTables(model: Uint8Array) {
  const decoder = new TextDecoder();
  const fonts = new Map<number, SketchUpFont>();
  for (const font of records(child(model, 509, 20000, 20001), 20500)) {
    const key = child(font, 1500);
    const id = entityId(child(key, 1502) ?? key);
    const name = child(font, 20501);
    if (id === undefined || !name) continue;
    const size = child(font, 20504), height = child(font, 20506);
    fonts.set(id, {
      name: decoder.decode(name), bold: !!child(font, 20502)?.[0], italic: !!child(font, 20503)?.[0],
      size: size?.length === 4 ? new DataView(size.buffer, size.byteOffset, 4).getUint32(0, true) : 12,
      worldSize: !!child(font, 20505)?.[0],
      height: height?.length === 8 ? new DataView(height.buffer, height.byteOffset, 8).getFloat64(0, true) : 0,
    });
  }

  const tagFolders: { name: string; hidden: boolean; parent: number | null }[] = [];
  const folderByTag = new Map<number, number>();
  // The outer folder is the unnamed root. Its children are the visible hierarchy.
  function folders(list: Uint8Array | undefined, parent: number | null, depth: number) {
    if (depth > 64) return;
    for (const folder of records(list, 16000)) {
      const index = tagFolders.length;
      tagFolders.push({ name: decoder.decode(child(folder, 16001)).replace(/\0/g, ''), hidden: child(folder, 16002)?.[0] === 1, parent });
      const ids = child(folder, 16004);
      for (let p = 0; ids && p < ids.length;) {
        const n = ids[p++]!;
        if (!n || p + n > ids.length) break;
        const id = entityId(ids.subarray(p, p + n));
        if (id !== undefined) folderByTag.set(id, index);
        p += n;
      }
      folders(child(folder, 16003), index, depth + 1);
    }
  }
  folders(child(model, 504, 15000, 15003, 16000, 16003), null, 0);
  return { fonts, tagFolders, folderByTag };
}

export function sceneRenderingOptions(record: Uint8Array, version: string) {
  const major = Number(/^\{?(\d+)/.exec(version)?.[1]);
  return major >= 21 ? vffRenderingOptions(record) : classicRenderingOptions(record, 0, major);
}

/** Read only settings absent from the reader API. Saved scenes have their own overrides. */
export function sketchUpMetadata(bytes: Uint8Array, model: Model) {
  let unitsOptions: Record<string, number | boolean> | null = null;
  const version = Number(/^\{?(\d+)/.exec(model.version)?.[1]);
  let tables: ReturnType<typeof modelTables> | undefined;
  let decoded: RenderingOptions | null = null;
  if (version >= 4 && version <= 20) {
    unitsOptions = readUnitsOptions(bytes, true);
    decoded = classicRenderingOptions(bytes, cameraEnd(bytes, version), version);
  } else if (version >= 21) {
    const style = model.styles.find(s => s.workingCopy) ?? model.styles.find(s => s.active);
    try {
      const data = modelData(bytes);
      if (data) unitsOptions = readUnitsOptions(data, false);
      const envelope = data && child(data, 500);
      if (envelope) tables = modelTables(envelope);
      const body = envelope && child(envelope, 507, 29500);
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
  return { ...tables, unitsOptions, renderingOptions: Object.keys(options).length ? options : null, sectionDisplay };
}


function findSequence(bytes: Uint8Array, pattern: number[]): number {
  for (let i = bytes.indexOf(pattern[0]!); i >= 0; i = bytes.indexOf(pattern[0]!, i + 1)) {
    if (pattern.every((v, j) => bytes[i + j] === v)) return i;
  }
  return -1;
}

/** The model's "UnitsOptions" dictionary (LengthUnit, LengthFormat, LengthPrecision, AreaUnit, ...) as
 * key -> number or boolean, or null when absent. Legacy files keep it as MFC strings with typed values;
 * VFF model.dat keeps it as tagged records. */
function readUnitsOptions(bytes: Uint8Array, legacy: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const name = Array.from('UnitsOptions', (c) => c.charCodeAt(0));
  const out: Record<string, number | boolean> = Object.create(null);
  let pos: number;
  if (legacy) {
    const at = findSequence(bytes, [255, 254, 255, name.length, ...name.flatMap((c) => [c, 0])]);
    if (at < 0) return null;
    pos = at + 4 + name.length * 2;
    // Key (length-prefixed UTF-16), then a type byte: 4 int32, 6 float64, 7 bool; an empty key ends it.
    while (pos + 4 <= bytes.length && bytes[pos] === 255 && bytes[pos + 1] === 254 && bytes[pos + 2] === 255) {
      const len = bytes[pos + 3]!;
      if (len === 0 || len === 255 || pos + 5 + len * 2 > bytes.length) break;
      const key = String.fromCharCode(...Array.from({ length: len }, (_, i) => view.getUint16(pos + 4 + i * 2, true)));
      pos += 4 + len * 2;
      const type = bytes[pos++];
      if (type === 4 && pos + 4 <= bytes.length) { out[key] = view.getInt32(pos, true); pos += 4; }
      else if (type === 6 && pos + 8 <= bytes.length) { out[key] = view.getFloat64(pos, true); pos += 8; }
      else if (type === 7 && pos + 1 <= bytes.length) { out[key] = bytes[pos] !== 0; pos += 1; }
      else break;
    }
  } else {
    const at = findSequence(bytes, [171, 97, name.length, 0, 0, 0, ...name, 172, 97]);
    if (at < 0 || at + 12 + name.length > bytes.length) return null;
    pos = at + 8 + name.length;
    const end = pos + 4 + view.getUint32(pos, true);
    if (end > bytes.length) return null;
    pos += 4;
    // 0x61ad key (length-prefixed ASCII), then 0x38a4 value wrapper holding 0x38a7 int32, 0x38a9 float64 or 0x38aa bool.
    while (pos + 6 <= end && bytes[pos] === 173 && bytes[pos + 1] === 97) {
      const len = view.getUint32(pos + 2, true);
      if (len > 256 || pos + 12 + len > end) break;
      const key = String.fromCharCode(...bytes.subarray(pos + 6, pos + 6 + len));
      pos += 6 + len;
      if (bytes[pos] !== 164 || bytes[pos + 1] !== 56) break;
      const inner = pos + 6;
      pos = inner + view.getUint32(pos + 2, true);
      // The wrapper must hold at least the value's 2-byte tag (a truncated record ends the dictionary).
      if (pos > end || inner + 2 > pos) break;
      const tag = view.getUint16(inner, true);
      if (tag === 14503 && inner + 10 <= pos) out[key] = view.getInt32(inner + 6, true);
      else if (tag === 14505 && inner + 14 <= pos) out[key] = view.getFloat64(inner + 6, true);
      else if (tag === 14506 && inner + 7 <= pos) out[key] = bytes[inner + 6] !== 0;
    }
  }
  return Object.keys(out).length ? out : null;
}
