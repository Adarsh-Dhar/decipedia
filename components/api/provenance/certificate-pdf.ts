// Minimal single-page PDF writer (no dependencies). Produces a valid PDF 1.4
// document with Helvetica text lines — enough for a human-readable
// attribution certificate. Text is restricted to PDFDocEncoding-safe chars.

function pdfEscape(text: string) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E\n]/g, '?')
}

export function buildCertificatePdf({ title, lines }: { title: string; lines: Array<{ text: string; size?: number; gapBefore?: number }> }) {
  // lines: [{text, size?, gapBefore?}]
  const content = []
  let y = 780
  const pageHeight = 792
  content.push('BT', '/F1 18 Tf', '50 780 Td', `(${pdfEscape(title)}) Tj`)
  y = 750
  for (const line of lines) {
    const size = line.size || 10
    const gap = line.gapBefore || 0
    y -= gap + size + 4
    if (y < 50) break // single page; certificate metadata is compact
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

  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefStart = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  return new Blob([pdf], { type: 'application/pdf' })
}
