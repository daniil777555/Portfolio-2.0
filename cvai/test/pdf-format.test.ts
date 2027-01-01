import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { inflateSync } from 'node:zlib'
import test from 'node:test'
import { Font } from '@react-pdf/renderer'
import { googleDocsFormat } from '../lib/google-docs-config'
import { PdfFormatError, renderPdf } from '../lib/pdf-format'

function paragraphPositions(pdf: Buffer): number[] {
  const contents = pdf.toString('latin1')
  const positions: number[] = []
  const leftMargin = googleDocsFormat.pageMarginsCm.left * 72 / 2.54

  for (const match of contents.matchAll(/\nstream\n/g)) {
    const start = match.index + match[0].length
    const end = contents.indexOf('\nendstream', start)
    const objectStart = contents.lastIndexOf(' obj\n', match.index)
    if (end < 0 || objectStart < 0 || !contents.slice(objectStart, match.index).includes('/FlateDecode')) continue
    const stream = inflateSync(pdf.subarray(start, end)).toString('latin1')
    if (!stream.includes('BT\n')) continue
    for (const position of stream.matchAll(/^1 0 0 1 ([\d.]+) ([\d.]+) cm$/gm)) {
      if (Math.abs(Number(position[1]) - leftMargin) < 0.001) positions.push(Number(position[2]))
    }
  }
  return positions
}

test('creates a text-based PDF with embedded Unicode fonts for mixed scripts', async () => {
  const pdf = await renderPdf({
    isCv: true,
    blocks: [
      { sectionHeading: false, markdown: '# Résumé Иван Παπαδόπουλος\n\n# Engineer\n\n[Website](https://example.com)' },
      { sectionHeading: true, markdown: '## Experience\n\n**Developer**\n\n**Company**\n\n2020–2024\n\n- Built systems\n  - Nested item' }
    ]
  })

  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-')
  assert.ok(pdf.includes(Buffer.from('/ToUnicode')))
  assert.ok(pdf.includes(Buffer.from('/FontFile2')))
  assert.ok(pdf.includes(Buffer.from('/URI (https://example.com)')))
})

test('spaces headings and body paragraphs according to font metrics and configured line spacing', async () => {
  for (const isCv of [true, false]) {
    const pdf = await renderPdf({
      isCv,
      blocks: [{ sectionHeading: false, markdown: '# First heading\n\n# Second heading\n\nFirst paragraph\n\nSecond paragraph' }]
    })
    const positions = paragraphPositions(pdf)
    assert.equal(positions.length, 4)

    const family = Font.getRegisteredFontFamilies().find((name) => name.startsWith('CVai Noto Sans '))
    assert.ok(family)
    const font = Font.getFont({ fontFamily: family }).data
    assert.ok(font)
    const naturalLineHeight = (font.ascent - font.descent + font.lineGap) / font.unitsPerEm
    const format = isCv ? googleDocsFormat.cv : googleDocsFormat.other
    const headingSpacing = format.headingSizesPt[1] * naturalLineHeight * googleDocsFormat.lineSpacing.heading / 100
    const textSpacing = format.textSizePt * naturalLineHeight * googleDocsFormat.lineSpacing.text / 100

    assert.ok(Math.abs(positions[1] - positions[0] - headingSpacing) < 0.01)
    assert.ok(Math.abs(positions[3] - positions[2] - textSpacing) < 0.01)
  }
})

test('reports text unsupported by the PDF font instead of silently omitting it', async () => {
  await assert.rejects(renderPdf({
    isCv: false,
    blocks: [{ sectionHeading: false, markdown: 'Unsupported 💻' }]
  }), PdfFormatError)
})

test('does not reuse a stale font registration after a module reload', () => {
  const script = `
    const { Font } = require('@react-pdf/renderer')
    Font.register({ family: 'CVai Noto Sans', src: '/missing-font.ttf' })
    const { renderPdf } = require('./lib/pdf-format.tsx')
    renderPdf({ isCv: true, blocks: [{ sectionHeading: false, markdown: '# Test' }] })
      .then((pdf) => console.log(pdf.subarray(0, 5).toString()))
      .catch((error) => { console.error(error); process.exitCode = 1 })
  `
  const output = execFileSync(process.execPath, ['--import', 'tsx', '-e', script], { encoding: 'utf8' })
  assert.equal(output.trim(), '%PDF-')
})
