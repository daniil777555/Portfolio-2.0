import type { BlockContent, Definition, DefinitionContent, Heading, List, ListItem, PhrasingContent, RootContent } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { googleDocsFormat } from '@/lib/google-docs-config'

type ExportBlock = { markdown: string, sectionHeading: boolean }
type ExportContent = { isCv: boolean, blocks: ExportBlock[] }
type Range = { startIndex: number, endIndex: number }
type Request = Record<string, unknown>
type InlineStyle = { range: Range, style: Record<string, unknown> }
type Paragraph = {
  range: Range
  heading: Heading['depth'] | null
  sectionHeading: boolean
  list: 'ordered' | 'bullet' | null
}

const color = (rgbColor: { red: number, green: number, blue: number }) => ({ color: { rgbColor } })
const dimension = (magnitude: number) => ({ magnitude, unit: 'PT' })
const parser = unified().use(remarkParse).use(remarkGfm)

export class GoogleDocsFormatError extends Error {}

function safeLink(url: string): string | null {
  try {
    const parsed = new URL(url)
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol) ? url : null
  } catch {
    return null
  }
}

export function googleDocsRequests({ isCv, blocks }: ExportContent): Request[] {
  let text = ''
  const paragraphs: Paragraph[] = []
  const inlineStyles: InlineStyle[] = []

  function append(value: string) {
    if (/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/.test(value)) {
      throw new GoogleDocsFormatError('The selected document contains characters Google Docs cannot export')
    }
    text += value
  }

  function inline(nodes: PhrasingContent[], definitions: Map<string, Definition>) {
    for (const node of nodes) {
      const startIndex = text.length + 1
      let style: Record<string, unknown> | null = null

      switch (node.type) {
        case 'text':
          append(node.value.replace(/\r?\n/g, ' '))
          break
        case 'inlineCode':
          append(node.value)
          break
        case 'break':
          append('\n')
          break
        case 'strong':
          inline(node.children, definitions)
          style = { bold: true }
          break
        case 'emphasis':
          inline(node.children, definitions)
          style = { italic: true }
          break
        case 'delete':
          inline(node.children, definitions)
          style = { strikethrough: true }
          break
        case 'link':
        case 'linkReference': {
          inline(node.children, definitions)
          const target = node.type === 'link' ? node.url : definitions.get(node.identifier.toLowerCase())?.url
          const url = target ? safeLink(target) : null
          if (url) style = { link: { url }, foregroundColor: color(googleDocsFormat.colors.link) }
          break
        }
        case 'image':
        case 'imageReference':
          append(node.alt ?? '')
          break
        case 'footnoteReference':
          append(`[${node.label ?? node.identifier}]`)
          break
        case 'html':
          break
        default:
          throw new GoogleDocsFormatError('Unsupported inline Markdown content')
      }

      const endIndex = text.length + 1
      if (style && endIndex > startIndex) inlineStyles.push({ range: { startIndex, endIndex }, style })
    }
  }

  function paragraph(
    nodes: PhrasingContent[],
    definitions: Map<string, Definition>,
    options: { heading?: Heading['depth'], sectionHeading?: boolean, list?: 'ordered' | 'bullet', depth?: number, prefix?: string } = {}
  ) {
    const startIndex = text.length + 1
    if (options.list) append('\t'.repeat(options.depth ?? 0))
    if (options.prefix) append(options.prefix)
    inline(nodes, definitions)
    append('\n')
    paragraphs.push({
      range: { startIndex, endIndex: text.length + 1 },
      heading: options.heading ?? null,
      sectionHeading: options.sectionHeading ?? false,
      list: options.list ?? null
    })
  }

  function list(node: List, definitions: Map<string, Definition>, depth: number) {
    node.children.forEach((item: ListItem, index) => {
      let firstParagraph = true

      function itemParagraph(children: PhrasingContent[]) {
        const isFirst = firstParagraph
        firstParagraph = false
        const check = item.checked === null || item.checked === undefined ? '' : item.checked ? '☑ ' : '☐ '
        const nonstandardStart = node.ordered && (node.start ?? 1) !== 1
        paragraph(children, definitions, {
          list: isFirst && !nonstandardStart ? node.ordered ? 'ordered' : 'bullet' : undefined,
          depth,
          prefix: isFirst ? `${nonstandardStart ? `${(node.start ?? 1) + index}. ` : ''}${check}` : ''
        })
      }

      function renderItem(child: BlockContent | DefinitionContent) {
        switch (child.type) {
          case 'paragraph':
            itemParagraph(child.children)
            break
          case 'list':
            list(child, definitions, depth + 1)
            break
          case 'blockquote':
            child.children.forEach(renderItem)
            break
          case 'code':
            child.value.split('\n').forEach((value) => itemParagraph([{ type: 'text', value }]))
            break
          case 'html':
            break
          default:
            throw new GoogleDocsFormatError('Unsupported list content')
        }
      }

      item.children.forEach(renderItem)
    })
  }

  for (const block of blocks) {
    const tree = parser.parse(block.markdown)
    const definitions = new Map(
      tree.children.filter((node): node is Definition => node.type === 'definition')
        .map((node) => [node.identifier.toLowerCase(), node])
    )
    let firstContent = true

    function render(node: RootContent) {
      if (node.type === 'definition' || node.type === 'html') return
      const sectionHeading = firstContent && block.sectionHeading && node.type === 'heading'
      firstContent = false

      switch (node.type) {
        case 'heading':
          paragraph(node.children, definitions, { heading: node.depth, sectionHeading })
          break
        case 'paragraph':
          paragraph(node.children, definitions)
          break
        case 'list':
          list(node, definitions, 0)
          break
        case 'blockquote':
          node.children.forEach(render)
          break
        case 'code':
          for (const line of node.value.split('\n')) {
            paragraph([{ type: 'text', value: line }], definitions)
          }
          break
        case 'table':
          for (const row of node.children) {
            const cells: PhrasingContent[] = []
            row.children.forEach((cell, index) => {
              if (index) cells.push({ type: 'text', value: '  |  ' })
              cells.push(...cell.children)
            })
            paragraph(cells, definitions)
          }
          break
        case 'footnoteDefinition': {
          const [first, ...rest] = node.children
          if (first?.type === 'paragraph') {
            paragraph([{ type: 'text', value: `[${node.label ?? node.identifier}] ` }, ...first.children], definitions)
          } else if (first) {
            paragraph([{ type: 'text', value: `[${node.label ?? node.identifier}]` }], definitions)
            render(first)
          }
          rest.forEach(render)
          break
        }
        case 'thematicBreak':
          paragraph([{ type: 'text', value: '────────' }], definitions)
          break
        default:
          throw new GoogleDocsFormatError('Unsupported Markdown content')
      }
    }

    tree.children.forEach(render)
  }

  if (!text.trim()) throw new GoogleDocsFormatError('The selected document has no exportable content')

  const requests: Request[] = [{ insertText: { location: { index: 1 }, text } }]
  const bodyRange = { startIndex: 1, endIndex: text.length + 1 }
  const margins = googleDocsFormat.pageMarginsCm
  const centimetersToPoints = (centimeters: number) => dimension(centimeters * 72 / 2.54)

  requests.push({
    updateDocumentStyle: {
      documentStyle: {
        marginTop: centimetersToPoints(margins.top),
        marginBottom: centimetersToPoints(margins.bottom),
        marginLeft: centimetersToPoints(margins.left),
        marginRight: centimetersToPoints(margins.right)
      },
      fields: 'marginTop,marginBottom,marginLeft,marginRight'
    }
  })

  for (const entry of paragraphs) {
    const spacing = entry.sectionHeading
      ? googleDocsFormat.paragraphSpacingPt.sectionHeading
      : googleDocsFormat.paragraphSpacingPt.normal
    const style: Record<string, unknown> = {
      lineSpacing: entry.heading ? googleDocsFormat.lineSpacing.heading : googleDocsFormat.lineSpacing.text,
      spaceAbove: dimension(spacing.above),
      spaceBelow: dimension(spacing.below)
    }
    if (entry.heading) style.namedStyleType = `HEADING_${entry.heading}`
    if (entry.sectionHeading && googleDocsFormat.sectionLine.enabled) {
      style.borderBottom = {
        color: color(googleDocsFormat.colors.sectionLine),
        width: dimension(googleDocsFormat.sectionLine.widthPt),
        padding: dimension(googleDocsFormat.sectionLine.paddingPt),
        dashStyle: googleDocsFormat.sectionLine.dashStyle
      }
    }
    requests.push({
      updateParagraphStyle: { range: entry.range, paragraphStyle: style, fields: Object.keys(style).join(',') }
    })
  }

  requests.push({
    updateTextStyle: {
      range: bodyRange,
      textStyle: {
        weightedFontFamily: { fontFamily: googleDocsFormat.fontFamily },
        foregroundColor: color(googleDocsFormat.colors.text),
        fontSize: dimension((isCv ? googleDocsFormat.cv : googleDocsFormat.other).textSizePt)
      },
      fields: 'weightedFontFamily,foregroundColor,fontSize'
    }
  })

  for (const entry of paragraphs) {
    if (!entry.heading) continue
    const size = (isCv ? googleDocsFormat.cv : googleDocsFormat.other).headingSizesPt[entry.heading]
    requests.push({
      updateTextStyle: {
        range: entry.range,
        textStyle: { fontSize: dimension(size), bold: googleDocsFormat.headingsBold },
        fields: 'fontSize,bold'
      }
    })
  }
  for (const { range, style } of inlineStyles) {
    requests.push({ updateTextStyle: { range, textStyle: style, fields: Object.keys(style).join(',') } })
  }

  const listRanges: { range: Range, list: 'ordered' | 'bullet' }[] = []
  for (const entry of paragraphs) {
    if (!entry.list) continue
    const previous = listRanges.at(-1)
    if (previous?.list === entry.list && previous.range.endIndex === entry.range.startIndex) {
      previous.range.endIndex = entry.range.endIndex
    } else {
      listRanges.push({ range: { ...entry.range }, list: entry.list })
    }
  }
  for (const entry of listRanges.reverse()) {
    requests.push({
      createParagraphBullets: {
        range: entry.range,
        bulletPreset: googleDocsFormat.listPresets[entry.list]
      }
    })
  }

  return requests
}
