import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiEditorForm } from '../components/api/api-editor-form'

const values = { title: '', summary: '', topic: '', tags: '', references: '', content: '## A heading\n\nSome **bold** text.', revisionSummary: '' }
const props = { values, onChange: vi.fn(), isRevision: false, preview: false, onTogglePreview: vi.fn(), busy: false, canPrepare: true, onSave: vi.fn(), onPrepare: vi.fn() }

describe('API editor form', () => {
  it('renders labeled fields and publication actions', () => {
    const html = renderToStaticMarkup(React.createElement(ApiEditorForm, props))
    expect(html).toContain('Article details')
    expect(html).toContain('Markdown content')
    expect(html).toContain('Save draft')
    expect(html).toContain('Prepare publication')
    expect(html).not.toContain('Revision summary')
  })

  it('renders formatted Markdown and the revision field when applicable', () => {
    const html = renderToStaticMarkup(React.createElement(ApiEditorForm, { ...props, preview: true, isRevision: true }))
    expect(html).toContain('Revision summary')
    expect(html).toContain('Untitled article')
    expect(html).toContain('<h2>A heading</h2>')
    expect(html).toContain('<strong>bold</strong>')
  })
})
