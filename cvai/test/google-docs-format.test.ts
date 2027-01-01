import assert from 'node:assert/strict'
import test from 'node:test'
import { googleDocsFormat } from '../lib/google-docs-config'
import { googleDocsRequests } from '../lib/google-docs-format'

type Range = { startIndex: number, endIndex: number }
type TextUpdate = {
  range: Range
  textStyle: {
    fontSize?: { magnitude: number, unit: string }
    weightedFontFamily?: { fontFamily: string }
    foregroundColor?: { color: { rgbColor: { red: number, green: number, blue: number } } }
    link?: { url: string }
    bold?: boolean
  }
}
type ParagraphUpdate = {
  range: Range
  paragraphStyle: {
    namedStyleType?: string
    lineSpacing: number
    spaceAbove: { magnitude: number, unit: string }
    spaceBelow: { magnitude: number, unit: string }
    borderBottom?: unknown
  }
}

test('exports all document types with configurable page margins in centimeters', (t) => {
  const original = { ...googleDocsFormat.pageMarginsCm }
  t.after(() => { googleDocsFormat.pageMarginsCm = original })

  for (const isCv of [true, false]) {
    const requests = googleDocsRequests({ isCv, blocks: [{ sectionHeading: false, markdown: 'Text' }] })
    assert.deepEqual(requests.find((request) => request.updateDocumentStyle)?.updateDocumentStyle, {
      documentStyle: {
        marginTop: { magnitude: original.top * 72 / 2.54, unit: 'PT' },
        marginBottom: { magnitude: original.bottom * 72 / 2.54, unit: 'PT' },
        marginLeft: { magnitude: original.left * 72 / 2.54, unit: 'PT' },
        marginRight: { magnitude: original.right * 72 / 2.54, unit: 'PT' }
      },
      fields: 'marginTop,marginBottom,marginLeft,marginRight'
    })
  }

  googleDocsFormat.pageMarginsCm = { top: 2, bottom: 3, left: 4, right: 5 }
  const requests = googleDocsRequests({ isCv: true, blocks: [{ sectionHeading: false, markdown: 'Text' }] })
  assert.deepEqual(requests.find((request) => request.updateDocumentStyle)?.updateDocumentStyle, {
    documentStyle: {
      marginTop: { magnitude: 2 * 72 / 2.54, unit: 'PT' },
      marginBottom: { magnitude: 3 * 72 / 2.54, unit: 'PT' },
      marginLeft: { magnitude: 4 * 72 / 2.54, unit: 'PT' },
      marginRight: { magnitude: 5 * 72 / 2.54, unit: 'PT' }
    },
    fields: 'marginTop,marginBottom,marginLeft,marginRight'
  })
})

test('CV export preserves Markdown content and applies styles to the correct UTF-16 ranges', () => {
  const requests = googleDocsRequests({
    isCv: true,
    blocks: [
      { sectionHeading: false, markdown: '# Alex 😀\nEngineer | [Portfolio](https://example.com)' },
      { sectionHeading: true, markdown: '## Summary\nBuilds **reliable** systems.' },
      { sectionHeading: true, markdown: '## Experience\n### Developer\n- First\n  - Nested' }
    ]
  })

  const insertion = requests[0].insertText as { text: string }
  assert.equal(insertion.text, 'Alex 😀\nEngineer | Portfolio\nSummary\nBuilds reliable systems.\nExperience\nDeveloper\nFirst\n\tNested\n')
  const updates = requests.filter((request) => request.updateTextStyle).map((request) => request.updateTextStyle as TextUpdate)
  const paragraphUpdates = requests.filter((request) => request.updateParagraphStyle)
    .map((request) => request.updateParagraphStyle as ParagraphUpdate)
  const font = updates.find((update) => update.textStyle.weightedFontFamily)
  assert.equal(font?.textStyle.weightedFontFamily?.fontFamily, googleDocsFormat.fontFamily)
  assert.equal(font?.textStyle.fontSize?.magnitude, googleDocsFormat.cv.textSizePt)
  assert.deepEqual(font?.textStyle.foregroundColor?.color.rgbColor, googleDocsFormat.colors.text)

  for (const [heading, size] of [
    ['Alex 😀', googleDocsFormat.cv.headingSizesPt[1]],
    ['Summary', googleDocsFormat.cv.headingSizesPt[2]],
    ['Developer', googleDocsFormat.cv.headingSizesPt[3]]
  ] as const) {
    const startIndex = insertion.text.indexOf(heading) + 1
    assert.ok(updates.some((update) =>
      update.range.startIndex === startIndex && update.textStyle.fontSize?.magnitude === size
    ))
  }
  const summary = paragraphUpdates.find((update) => update.range.startIndex === insertion.text.indexOf('Summary') + 1)
  assert.equal(summary?.paragraphStyle.lineSpacing, googleDocsFormat.lineSpacing.heading)
  assert.equal(summary?.paragraphStyle.spaceAbove.magnitude, googleDocsFormat.paragraphSpacingPt.sectionHeading.above)
  assert.equal(summary?.paragraphStyle.spaceBelow.magnitude, googleDocsFormat.paragraphSpacingPt.sectionHeading.below)
  assert.equal(Boolean(summary?.paragraphStyle.borderBottom), googleDocsFormat.sectionLine.enabled)
  assert.ok(paragraphUpdates.some((update) => update.paragraphStyle.lineSpacing === googleDocsFormat.lineSpacing.text))

  const link = updates.find((update) => update.textStyle.link)
  assert.deepEqual(link?.range, {
    startIndex: insertion.text.indexOf('Portfolio') + 1,
    endIndex: insertion.text.indexOf('Portfolio') + 1 + 'Portfolio'.length
  })
  assert.equal(link?.textStyle.link?.url, 'https://example.com')
  assert.deepEqual(link?.textStyle.foregroundColor?.color.rgbColor, googleDocsFormat.colors.link)
  assert.deepEqual(
    requests.filter((request) => request.createParagraphBullets),
    [{
      createParagraphBullets: {
        range: {
          startIndex: insertion.text.indexOf('First') + 1,
          endIndex: insertion.text.indexOf('Nested') + 'Nested\n'.length + 1
        },
        bulletPreset: googleDocsFormat.listPresets.bullet
      }
    }]
  )
})

test('non-CV export applies its own font sizes while retaining text and links', () => {
  const requests = googleDocsRequests({
    isCv: false,
    blocks: [{ sectionHeading: false, markdown: '## Letter\nHello [team](https://example.com).' }]
  })
  const insertion = requests[0].insertText as { text: string }
  const updates = requests.filter((request) => request.updateTextStyle).map((request) => request.updateTextStyle as TextUpdate)

  assert.equal(insertion.text, 'Letter\nHello team.\n')
  assert.ok(updates.some((update) => update.textStyle.weightedFontFamily && update.textStyle.fontSize?.magnitude === googleDocsFormat.other.textSizePt))
  assert.ok(updates.some((update) =>
    update.textStyle.bold === googleDocsFormat.headingsBold && update.textStyle.fontSize?.magnitude === googleDocsFormat.other.headingSizesPt[2]
  ))
  assert.ok(updates.some((update) => update.textStyle.link?.url === 'https://example.com'))
})

test('all heading levels use their document-specific configured sizes', () => {
  const markdown = Array.from({ length: 6 }, (_, index) => `${'#'.repeat(index + 1)} Heading ${index + 1}`).join('\n\n')

  for (const [isCv, sizes] of [[true, googleDocsFormat.cv.headingSizesPt], [false, googleDocsFormat.other.headingSizesPt]] as const) {
    const requests = googleDocsRequests({ isCv, blocks: [{ sectionHeading: false, markdown }] })
    const text = (requests[0].insertText as { text: string }).text
    const updates = requests.filter((request) => request.updateTextStyle).map((request) => request.updateTextStyle as TextUpdate)

    for (const level of [1, 2, 3, 4, 5, 6] as const) {
      const startIndex = text.indexOf(`Heading ${level}`) + 1
      const size = sizes[level]
      assert.ok(updates.some((update) => update.range.startIndex === startIndex && update.textStyle.fontSize?.magnitude === size))
    }
  }
})

test('changing the formatting config changes the generated document requests', (t) => {
  const original = structuredClone(googleDocsFormat)
  t.after(() => Object.assign(googleDocsFormat, original))

  googleDocsFormat.fontFamily = 'Arial'
  googleDocsFormat.colors.text = { red: 0.2, green: 0.3, blue: 0.4 }
  googleDocsFormat.colors.link = { red: 0.5, green: 0.6, blue: 0.7 }
  googleDocsFormat.cv.textSizePt = 12
  googleDocsFormat.cv.headingSizesPt[2] = 24
  googleDocsFormat.other.textSizePt = 14
  googleDocsFormat.headingsBold = false
  googleDocsFormat.lineSpacing.heading = 130
  googleDocsFormat.paragraphSpacingPt.sectionHeading.above = 9
  googleDocsFormat.sectionLine.enabled = false
  googleDocsFormat.listPresets.bullet = 'BULLET_CHECKBOX'

  const requests = googleDocsRequests({
    isCv: true,
    blocks: [{ sectionHeading: true, markdown: '## Summary\n\n[Link](https://example.com)\n\n- Item' }]
  })
  const textUpdates = requests.filter((request) => request.updateTextStyle).map((request) => request.updateTextStyle as TextUpdate)
  const paragraphUpdates = requests.filter((request) => request.updateParagraphStyle)
    .map((request) => request.updateParagraphStyle as ParagraphUpdate)
  const base = textUpdates.find((update) => update.textStyle.weightedFontFamily)
  assert.equal(base?.textStyle.weightedFontFamily?.fontFamily, 'Arial')
  assert.equal(base?.textStyle.fontSize?.magnitude, 12)
  assert.deepEqual(base?.textStyle.foregroundColor?.color.rgbColor, { red: 0.2, green: 0.3, blue: 0.4 })
  assert.ok(textUpdates.some((update) => update.textStyle.fontSize?.magnitude === 24 && update.textStyle.bold === false))
  assert.deepEqual(textUpdates.find((update) => update.textStyle.link)?.textStyle.foregroundColor?.color.rgbColor, {
    red: 0.5, green: 0.6, blue: 0.7
  })
  assert.equal(paragraphUpdates[0].paragraphStyle.lineSpacing, 130)
  assert.equal(paragraphUpdates[0].paragraphStyle.spaceAbove.magnitude, 9)
  assert.equal(paragraphUpdates[0].paragraphStyle.borderBottom, undefined)
  assert.ok(requests.some((request) =>
    (request.createParagraphBullets as { bulletPreset?: string } | undefined)?.bulletPreset === 'BULLET_CHECKBOX'
  ))

  const other = googleDocsRequests({ isCv: false, blocks: [{ sectionHeading: false, markdown: 'Text' }] })
  const otherBase = other.find((request) =>
    (request.updateTextStyle as TextUpdate | undefined)?.textStyle.weightedFontFamily
  )?.updateTextStyle as TextUpdate
  assert.equal(otherBase.textStyle.fontSize?.magnitude, 14)
})

test('soft line wraps inside list items do not become separate bullets', () => {
  const requests = googleDocsRequests({
    isCv: true,
    blocks: [{ sectionHeading: true, markdown: '## Experience\n- Built systems\n  with TypeScript' }]
  })
  const insertion = requests[0].insertText as { text: string }

  assert.equal(insertion.text, 'Experience\nBuilt systems with TypeScript\n')
  assert.equal(requests.filter((request) => request.createParagraphBullets).length, 1)
})

test('preserves quotations and code inside a list item', () => {
  const requests = googleDocsRequests({
    isCv: false,
    blocks: [{ sectionHeading: false, markdown: '- Quote:\n  > quoted text\n\n  ```\n  example\n  ```' }]
  })
  const insertion = requests[0].insertText as { text: string }

  assert.equal(insertion.text, 'Quote:\nquoted text\nexample\n')
})

test('footnote references and definitions remain readable', () => {
  const requests = googleDocsRequests({
    isCv: false,
    blocks: [{ sectionHeading: false, markdown: 'A claim.[^source]\n\n[^source]: Source details.' }]
  })
  const insertion = requests[0].insertText as { text: string }

  assert.equal(insertion.text, 'A claim.[source]\n[source] Source details.\n')
})

test('unsupported Google Docs characters are reported before creating a document', () => {
  assert.throws(() => googleDocsRequests({
    isCv: false,
    blocks: [{ sectionHeading: false, markdown: 'Name \ue000' }]
  }), /characters Google Docs cannot export/)
})
