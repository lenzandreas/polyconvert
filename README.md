# PolyConvert

A private file converter that runs entirely in the browser. Files are never uploaded: every conversion happens locally with JavaScript and WebAssembly.

## Features

- Drag and drop (anywhere on the page), file picker, or paste from the clipboard
- Batch conversion with a per-file target and "convert all to …"
- Save each file, everything as a ZIP, or (in Chrome and Edge) write everything straight into a folder you pick. Existing files are never overwritten.
- Settings: image quality, resize (percent or width/height), video quality, audio bitrate, trim audio/video, and PDF render resolution
- English and German UI, dark and light mode
- Heavy libraries load only when needed (the ffmpeg engine, ~31 MB, loads on first audio/video use)

## Supported conversions

| Category | From | To |
|---|---|---|
| Images | PNG, JPG, WebP, AVIF, GIF, BMP, ICO, TIFF, SVG, HEIC | PNG, JPG, WebP, AVIF, GIF, BMP, ICO (multi-size), TIFF, PDF |
| Documents | DOCX, HTML, Markdown, TXT | PDF, DOCX, HTML, Markdown, TXT |
| PDF | PDF | PNG / JPG / WebP (one image per page), TXT |
| Data | CSV, TSV, XLSX, XLS, ODS, JSON, XML, YAML, TOML | CSV, TSV, XLSX, ODS, JSON, XML, YAML, TOML, HTML table, Markdown table |
| Video | MP4, WebM, MOV, MKV, AVI, WMV, FLV, MPEG/TS, 3GP, OGV | MP4, WebM, MOV, MKV, AVI, GIF, plus audio extraction |
| Audio | MP3, WAV, OGG, Opus, FLAC, M4A, AAC, WMA, AIFF, AMR | MP3, WAV, OGG, Opus, FLAC, M4A, AAC |

Animated GIFs can also be converted to MP4/WebM.

Notes:
- DOCX conversion keeps structure (headings, lists, tables, images, links), not the exact page layout.
- Image converters use the first frame of animated inputs.
- Audio and video run in single-threaded ffmpeg.wasm, so no special server headers (COOP/COEP) are needed. Large videos take a while.

## Development

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check and production build into dist/
```

## Deployment

`.github/workflows/deploy.yml` builds the site and deploys it to GitHub Pages on every push to `main`. In the repository settings, set Pages → Source to "GitHub Actions".

The build uses a relative base path, so `dist/` can also be hosted on any static web server.

## Libraries

ffmpeg.wasm, pdf.js, pdfmake + html-to-pdfmake, mammoth, docx, marked, turndown, SheetJS (xlsx), yaml, smol-toml, fast-xml-parser, heic2any, UTIF, gifenc, @jsquash/avif, fflate.
