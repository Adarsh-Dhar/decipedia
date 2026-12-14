// Minimal single-page PDF writer (no dependencies). Produces a valid PDF 1.4
// document with Helvetica text — used for print-ready article/bookmark
// exports. Text is restricted to PDFDocEncoding-safe characters.

function pdfEscape(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E\n]/g, '?')
}

// lines: [{ text, size?, gapBefore? }] rendered top-down on one page.
export function buildPdf({ title, lines }) {
  const content = []
  content.push('BT', '/F1 18 Tf', '50 780 Td', `(${pdfEscape(title)}) Tj`)
  let y = 750
  for (const line of lines) {
    const size = line.size || 10
    y -= (line.gapBefore || 0) + size + 4
    if (y < 50) break
    content.push(`/F1 ${size} Tf`, `50 ${Math.round(y)} Td`, `(${pdfEscape(line.text)}) Tj`)
  }
  content.push('ET')

  const stream = content.join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`,
  ]

  const chunks = [Buffer.from('%PDF-1.4\n', 'utf8')]
  const offsets = [0]
  let length = chunks[0].length
  objects.forEach((body, index) => {
    offsets.push(length)
    const chunk = Buffer.from(`${index + 1} 0 obj\n${body}\nendobj\n`, 'utf8')
    chunks.push(chunk)
    length += chunk.length
  })
  const xrefStart = length
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  chunks.push(Buffer.from(xref, 'utf8'))
  return Buffer.concat(chunks)
}
