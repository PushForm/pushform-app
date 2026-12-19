# SketchUp compatibility strategy

**Decision, 2026-12-19.** Move toward the published, unpatched OpenSKP package while preserving the behavior people get when opening, importing and exporting SketchUp models in PushForm. PushForm can ship its own compatibility work independently of upstream reviews.

The current dependency is still patched. See [the package manifest](package.json), [workspace patches](../../pnpm-workspace.yaml) and [the original upgrade discussion](https://github.com/PushForm/pushform-app/issues/140).

## Where changes belong

| Problem | Owner and approach |
| --- | --- |
| A valid file fails to parse, geometry disappears, or a writer emits incorrect records | Reproduce on current OpenSKP. Contribute a focused fix and a minimal regression test when it benefits other consumers. |
| An ordinary writer capability is missing | Check the public API and existing upstream work first. Independent straight edges in [OpenSKP #957](https://github.com/iamahsanmehmood/openskp/pull/957) are an example. |
| PushForm needs to recreate styles, scenes, units or visibility | Translate public OpenSKP fields in this package. Keep decisions about Open versus Import in PushForm. |
| A file stores information the public API omits | Read only the missing metadata from the original bytes in a small, tested adapter. Keep geometry and entity traversal in OpenSKP. |

Prefer public values when available. Preserve explicit false, zero and absent settings separately. A saved style can differ from the model's current display. Keep scene overrides separate from both. Bound reads and decompression, and let usable geometry open when optional metadata is unavailable. Avoid dependencies on private OpenSKP modules or generated bundle offsets.

## First local adapter

[Model display settings](src/sketchupRendering.ts) are read at the [import boundary](src/sketchup.ts). The shipped reader supplies them directly. With an unpatched reader, PushForm uses public face colours, Color by Tag and working style items, and reads the missing current settings from the classic camera trailer or the modern model rendering record. Modern files require a second inflation of `model.dat`. The fallback skips entries larger than 128 MiB expanded and leaves unsupported settings unspecified. Scene overrides remain separate.

The [adapter tests](src/sketchupRendering.test.ts) exercise this path even while the patched package is installed. Run `pnpm exec vitest run packages/io` for the full I/O suite and `pnpm exec tsc -b packages/io` to check types.

## Retiring the patch

1. Compare the shipped dependency and an unmodified upstream build against the same fixtures. Record the upstream revision, test selection and individual failures. Check public types as well as runtime behavior.
2. Move related behavior into this package in small increments. Test at the PushForm boundary and cover classic and modern files, missing records, and malformed data. Keep the shipping path working throughout.
3. Before proposing upstream work, fetch current main, check open and merged PRs, and reproduce the issue there. Aim for independently reviewable PRs of roughly 500 changed lines or fewer including tests and docs. PushForm-owned contributions may be offered under MIT. Use generated or redistributable fixtures.
4. Once a published release plus the local adapters preserves the required behavior, update the dependency and lockfile, remove the patch registration and file, and retire obsolete type shims. Run type checking, the full I/O suite, and representative SketchUp and LayOut round trips before shipping.

Track compatibility by behavior. A test that directly asserts a field added by our patch should exercise the equivalent PushForm result when that field moves here. Keep the same fidelity assertion. A passing count alone cannot verify visual fidelity or external SketchUp interoperability.
