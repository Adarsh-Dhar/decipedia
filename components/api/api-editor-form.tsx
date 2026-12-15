'use client'

import ReactMarkdown from 'react-markdown'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { MarkdownEditor } from './editor/MarkdownEditor'
import { ReferenceManager } from './editor/ReferenceManager'
import { DiagramEditor } from './editor/DiagramEditor'
import { EmbedPicker } from './editor/EmbedPicker'

type EditorField = 'title' | 'summary' | 'topic' | 'tags' | 'references' | 'content' | 'revisionSummary'
type EditorValues = Record<EditorField, string>

type ApiEditorFormProps = {
  values: EditorValues
  onChange: (field: EditorField, value: string) => void
  isRevision: boolean
  preview: boolean
  onTogglePreview: () => void
  busy: boolean
  canPrepare: boolean
  onSave: () => void
  onPrepare: () => void
}

export function ApiEditorForm({ values, onChange, isRevision, preview, onTogglePreview, busy, canPrepare, onSave, onPrepare }: ApiEditorFormProps) {
  const referenceLines = values.references.split('\n').map((line) => line.trim()).filter(Boolean)
  return <div className="api-editor-form">
    <section className="api-editor-section" aria-labelledby="article-details-heading">
      <div className="api-editor-section-heading"><div><span className="eyebrow">THE BASICS</span><h2 id="article-details-heading">Article details</h2><p>Give readers a clear introduction to your contribution.</p></div></div>
      <div className="api-editor-fields">
        <label className="api-editor-field api-editor-field-wide">Title<input value={values.title} onChange={(event) => onChange('title', event.target.value)} maxLength={160} placeholder="Give your article a clear title" /></label>
        <label className="api-editor-field api-editor-field-wide">Summary<textarea value={values.summary} onChange={(event) => onChange('summary', event.target.value)} maxLength={320} rows={3} placeholder="A short introduction to your article" /></label>
        <label className="api-editor-field">Topic <span className="api-editor-field-hint">Choose a subject</span><input value={values.topic} onChange={(event) => onChange('topic', event.target.value)} placeholder="e.g. Cryptography" /></label>
        <label className="api-editor-field">Tags <span className="api-editor-field-hint">Separate with commas</span><input value={values.tags} onChange={(event) => onChange('tags', event.target.value)} placeholder="e.g. privacy, research" /></label>
        <div className="api-editor-field api-editor-field-wide">References <span className="api-editor-field-hint">URLs, DOIs or ISBNs — one per entry</span><ReferenceManager value={values.references} onChange={(next) => onChange('references', next)} /></div>
        {isRevision && <label className="api-editor-field api-editor-field-wide">Revision summary <span className="api-editor-field-hint">Describe what changed</span><input value={values.revisionSummary} onChange={(event) => onChange('revisionSummary', event.target.value)} maxLength={500} required /></label>}
      </div>
    </section>
    <section className="api-editor-section" aria-labelledby="article-content-heading">
      <div className="api-editor-section-heading api-editor-content-heading"><div><span className="eyebrow">YOUR CONTRIBUTION</span><h2 id="article-content-heading">Article content</h2><p>Write in Markdown and preview how your article will appear.</p></div><button className="button button-outline" type="button" aria-pressed={preview} onClick={onTogglePreview}>{preview ? 'Edit Markdown' : 'Preview'}</button></div>
      {preview ? <div className="api-editor-preview article-body" aria-label="Article preview"><h2>{values.title || 'Untitled article'}</h2>{values.summary && <p>{values.summary}</p>}{values.content ? <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>{values.content}</ReactMarkdown> : <p className="api-editor-empty-preview">Your article preview will appear here.</p>}</div> : <div className="api-editor-field"><MarkdownEditor value={values.content} onChange={(next) => onChange('content', next)} references={referenceLines} placeholder="Start writing your article in Markdown…" toolbarExtra={(commands) => <><DiagramEditor commands={commands} /><EmbedPicker commands={commands} /></>} /></div>}
    </section>
    <div className="api-editor-actions"><p>Drafts stay private until you prepare a publication.</p><div><button className="button button-outline" type="button" disabled={busy} onClick={onSave}>{busy ? 'Saving…' : 'Save draft'}</button><button className="button button-dark" type="button" disabled={busy || !canPrepare} onClick={onPrepare}>{busy ? 'Preparing…' : 'Prepare publication'}</button></div></div>
  </div>
}
