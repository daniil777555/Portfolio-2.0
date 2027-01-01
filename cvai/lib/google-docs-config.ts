// Font sizes and distances are in points, except page margins in centimeters.
// RGB components range from 0 to 1.
// Line spacing is a percentage: 100 is single spacing, 115 is 1.15.
// Dash styles and list presets use Google Docs API enum values.
export const googleDocsFormat = {
  fontFamily: 'Tahoma',
  pageMarginsCm: {
    top: 1,
    bottom: 1,
    left: 1.54,
    right: 1.54
  },
  colors: {
    text: { red: 0, green: 0, blue: 0 },
    link: { red: 0, green: 0, blue: 1 },
    sectionLine: { red: 0, green: 0, blue: 0 }
  },
  cv: {
    textSizePt: 11,
    headingSizesPt: { 1: 18, 2: 14, 3: 14, 4: 14, 5: 14, 6: 14 }
  },
  other: {
    textSizePt: 12,
    headingSizesPt: { 1: 16, 2: 16, 3: 16, 4: 16, 5: 16, 6: 16 }
  },
  headingsBold: true,
  lineSpacing: {
    text: 105,
    heading: 115
  },
  paragraphSpacingPt: {
    normal: { above: 0, below: 0 },
    sectionHeading: { above: 6, below: 6 }
  },
  sectionLine: {
    enabled: true,
    widthPt: 0.5,
    paddingPt: 2,
    dashStyle: 'SOLID'
  },
  listPresets: {
    ordered: 'NUMBERED_DECIMAL_ALPHA_ROMAN',
    bullet: 'BULLET_DISC_CIRCLE_SQUARE'
  }
}
