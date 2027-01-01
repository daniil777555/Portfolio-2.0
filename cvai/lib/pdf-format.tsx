import { Document, Font, Link, Page, Text, renderToBuffer } from '@react-pdf/renderer'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { googleDocsFormat } from '@/lib/google-docs-config'
import { googleDocsRequests } from '@/lib/google-docs-format'

type ExportContent = { isCv: boolean, blocks: { markdown: string, sectionHeading: boolean }[] }
type Range = { startIndex: number, endIndex: number }
type Dimension = { magnitude: number }
type Color = { color: { rgbColor: { red?: number, green?: number, blue?: number } } }
type TextStyle = {
  fontSize?: Dimension
  foregroundColor?: Color
  bold?: boolean
  italic?: boolean
  strikethrough?: boolean
  link?: { url: string }
}
type TextUpdate = { range: Range, textStyle: TextStyle }
type ParagraphUpdate = {
  range: Range
  paragraphStyle: {
    namedStyleType?: string
    lineSpacing: number
    spaceAbove: Dimension
    spaceBelow: Dimension
    borderBottom?: { color: Color, width: Dimension, padding: Dimension }
  }
}
type ListUpdate = { range: Range, bulletPreset: string }

export class PdfFormatError extends Error {}

const fontDirectory = path.join(process.cwd(), 'node_modules', '@expo-google-fonts', 'noto-sans')
const fonts: { src: string, fontWeight: number, fontStyle?: 'italic' }[] = [
  { src: path.join(fontDirectory, '400Regular/NotoSans_400Regular.ttf'), fontWeight: 400 },
  { src: path.join(fontDirectory, '700Bold/NotoSans_700Bold.ttf'), fontWeight: 700 },
  { src: path.join(fontDirectory, '400Regular_Italic/NotoSans_400Regular_Italic.ttf'), fontWeight: 400, fontStyle: 'italic' },
  { src: path.join(fontDirectory, '700Bold_Italic/NotoSans_700Bold_Italic.ttf'), fontWeight: 700, fontStyle: 'italic' }
]
const fontFamily = `CVai Noto Sans ${createHash('sha256').update(JSON.stringify(fonts)).digest('hex').slice(0, 16)}`

if (!Font.getRegisteredFontFamilies().includes(fontFamily)) {
  Font.register({ family: fontFamily, fonts })
}

function color(value: Color): string {
  const { red = 0, green = 0, blue = 0 } = value.color.rgbColor
  return `#${[red, green, blue].map((component) => Math.round(component * 255).toString(16).padStart(2, '0')).join('')}`
}

function overlaps(a: Range, b: Range): boolean {
  return a.startIndex < b.endIndex && b.startIndex < a.endIndex
}

function roman(value: number): string {
  const numerals: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
  let result = ''
  for (const [amount, symbol] of numerals) {
    while (value >= amount) {
      result += symbol
      value -= amount
    }
  }
  return result
}

function alphabetic(value: number): string {
  let result = ''
  while (value > 0) {
    value -= 1
    result = String.fromCharCode(97 + value % 26) + result
    value = Math.floor(value / 26)
  }
  return result
}

export async function renderPdf(content: ExportContent): Promise<Buffer> {
  const requests = googleDocsRequests(content)
  const insertion = requests[0].insertText as { text: string }
  await Font.load({ fontFamily })
  const font = Font.getFont({ fontFamily }).data
  if (!font) throw new Error('PDF font could not be loaded')
  const naturalLineHeight = (font.ascent - font.descent + font.lineGap) / font.unitsPerEm
  for (const character of insertion.text) {
    if (character === '\n' || character === '\t') continue
    const codePoint = character.codePointAt(0)
    if (codePoint !== undefined && !font.hasGlyphForCodePoint(codePoint)) {
      throw new PdfFormatError('The selected document contains characters unsupported by the PDF font')
    }
  }
  const textUpdates = requests.filter((request) => request.updateTextStyle)
    .map((request) => request.updateTextStyle as TextUpdate)
  const paragraphs = requests.filter((request) => request.updateParagraphStyle)
    .map((request) => request.updateParagraphStyle as ParagraphUpdate)
  const lists = requests.filter((request) => request.createParagraphBullets)
    .map((request) => request.createParagraphBullets as ListUpdate)
  const counters: number[] = []
  let previousList: ListUpdate | undefined
  const margins = googleDocsFormat.pageMarginsCm
  const points = (centimeters: number) => centimeters * 72 / 2.54

  const document = (
    <Document>
      <Page size="A4" style={{
        paddingTop: points(margins.top),
        paddingBottom: points(margins.bottom),
        paddingLeft: points(margins.left),
        paddingRight: points(margins.right),
        fontFamily
      }}>
        {paragraphs.map(({ range, paragraphStyle }, paragraphIndex) => {
          const list = lists.find((entry) => overlaps(entry.range, range))
          const rawText = insertion.text.slice(range.startIndex - 1, range.endIndex - 2)
          const depth = list ? rawText.match(/^\t*/)?.[0].length ?? 0 : 0
          const startIndex = range.startIndex + depth
          if (list !== previousList) counters.length = 0
          previousList = list
          let marker = ''
          if (list) {
            counters.length = depth + 1
            counters[depth] = (counters[depth] ?? 0) + 1
            if (list.bulletPreset.startsWith('NUMBERED_')) {
              const level = depth % 3
              const number = counters[depth]
              marker = `${level === 0 ? number : level === 1 ? alphabetic(number) : roman(number)}. `
            } else {
              marker = `${['•', '◦', '▪'][depth % 3]} `
            }
          }
          const endIndex = range.endIndex - 1
          const relevant = textUpdates.filter((update) => overlaps(update.range, { startIndex, endIndex }))
          const positions = [...new Set([startIndex, endIndex, ...relevant.flatMap((update) => [
            Math.max(startIndex, update.range.startIndex), Math.min(endIndex, update.range.endIndex)
          ])])].sort((a, b) => a - b)
          const border = paragraphStyle.borderBottom
          const defaultSize = content.isCv ? googleDocsFormat.cv.textSizePt : googleDocsFormat.other.textSizePt
          const paragraphSize = textUpdates.reduce((size, update) =>
            update.textStyle.fontSize && update.range.startIndex <= range.startIndex && update.range.endIndex >= range.endIndex
              ? update.textStyle.fontSize.magnitude
              : size, defaultSize)
          return (
            <Text key={paragraphIndex} style={{
              fontSize: paragraphSize,
              marginTop: paragraphStyle.spaceAbove.magnitude,
              marginBottom: paragraphStyle.spaceBelow.magnitude,
              paddingLeft: list ? depth * 18 : 0,
              paddingBottom: border?.padding.magnitude ?? 0,
              borderBottomWidth: border?.width.magnitude ?? 0,
              borderBottomColor: border ? color(border.color) : undefined,
              lineHeight: paragraphStyle.lineSpacing / 100 * naturalLineHeight
            }}>
              {marker}
              {positions.slice(0, -1).map((position, index) => {
                const next = positions[index + 1]
                const style = Object.assign({}, ...relevant
                  .filter((update) => update.range.startIndex <= position && update.range.endIndex >= next)
                  .map((update) => update.textStyle)) as TextStyle
                const value = insertion.text.slice(position - 1, next - 1)
                const spanStyle = {
                  fontSize: style.fontSize?.magnitude,
                  fontWeight: style.bold ? 700 : 400,
                  fontStyle: style.italic ? 'italic' : 'normal',
                  color: style.foregroundColor ? color(style.foregroundColor) : undefined,
                  textDecoration: style.strikethrough ? 'line-through' : undefined
                } as const
                return style.link
                  ? <Link key={position} src={style.link.url} style={spanStyle}>{value}</Link>
                  : <Text key={position} style={spanStyle}>{value}</Text>
              })}
            </Text>
          )
        })}
      </Page>
    </Document>
  )

  return renderToBuffer(document)
}
