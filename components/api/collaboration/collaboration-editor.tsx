'use client'

import { useState } from 'react'
import type { ApiCollaborationWorkspace } from '@/lib/api-schemas'
import { collaborationRequest } from './collaboration-workspace'

export function CollaborationEditor({ workspace, canEdit, onSaved, onConflict }: {
  workspace: ApiCollaborationWorkspace
  canEdit: boolean
  onSaved: () => void
  onConflict: (latestVersion: number) => void
}) {
  const [title, setTitle] = useState(workspace.title)
  const [summary, setSummary] = useState(workspace.summary)
  const [topic, setTopic] = useState(workspace.topic)
  const [tagInput, setTagInput] = useState(workspace.tags.join(', '))
  const [referenceInput, setReferenceInput] = useState(workspace.referenceUrls.join('\n'))
  const [content, setContent] = useState(workspace.content)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [savedNote, setSavedNote] = useState('')

  const save = async () => {
    if (pending || !canEdit) return
    setPending(true)
    setError('')
    setSavedNote('')
    try {
      await collaborationRequest(`/api/content/me/collaborations/${encodeURIComponent(workspace.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          version: workspace.version,
          title,
          summary,
          topic,
          tags: tagInput.split(',').map((tag) => tag.trim()).filter(Boolean),
          content,
          referenceUrls: referenceInput.split('\n').map((line) => line.trim()).filter(Boolean),
        }),
      })
      setSavedNote(`Saved as version ${workspace.version + 1}.`)
      onSaved()
    } catch (saveError) {
      const details = saveError instanceof Error && 'details' in saveError ? (saveError as { details?: { version?: number } }).details : undefined
      if ((saveError as { status?: number })?.status === 409) {
        onConflict(details?.version ?? workspace.version + 1)
      } else {
        setError(saveError instanceof Error ? saveError.message : 'The workspace could not be saved.')
      }
    } finally {
      setPending(false)
    }
  }

  return <section>
    <div className="api-editor-fields">
      <label className="api-editor-field"><span>Title</span><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} disabled={!canEdit} /></label>
      <label className="api-editor-field"><span>Topic</span><input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={120} disabled={!canEdit} /></label>
      <label className="api-editor-field api-editor-field-wide"><span>Summary</span><input value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={320} disabled={!canEdit} /></label>
      <label className="api-editor-field"><span>Tags (comma separated)</span><input value={tagInput} onChange={(event) => setTagInput(event.target.value)} disabled={!canEdit} /></label>
      <label className="api-editor-field"><span>References (one URL per line)</span><textarea rows={4} value={referenceInput} onChange={(event) => setReferenceInput(event.target.value)} disabled={!canEdit} /></label>
      <label className="api-editor-field api-editor-field-wide"><span>Content (Markdown)</span><textarea className="api-editor-markdown" rows={18} value={content} onChange={(event) => setContent(event.target.value)} disabled={!canEdit} /></label>
    </div>
    {canEdit && <div className="explore-controls">
      <button className="button button-dark" disabled={pending || !title.trim() || !topic.trim() || !content.trim()} onClick={() => void save()}>{pending ? 'Saving…' : `Save version ${workspace.version + 1}`}</button>
      {savedNote && <span className="proposal-meta">{savedNote}</span>}
    </div>}
    {error && <p className="api-mode-notice" role="alert">{error}</p>}
    {!canEdit && workspace.status === 'active' && <p className="review-empty">Accept the invitation to edit this workspace.</p>}
  </section>
}
