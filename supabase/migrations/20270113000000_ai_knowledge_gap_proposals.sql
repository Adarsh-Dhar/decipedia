-- Knowledge-gap analysis proposals: model-assisted topic-gap analysis is a
-- new reviewable proposal type alongside the existing AI assist kinds.

alter table content.ai_proposals drop constraint if exists ai_proposals_proposal_type_check;
alter table content.ai_proposals
  add constraint ai_proposals_proposal_type_check
  check (proposal_type in (
    'structure', 'improve', 'citations', 'claims', 'translate',
    'summary', 'quality', 'duplicates', 'qa', 'knowledge-gaps'
  ));
