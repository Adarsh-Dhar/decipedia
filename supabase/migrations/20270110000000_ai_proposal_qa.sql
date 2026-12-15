-- Article-scoped AI proposals: grounded question-answering is a new
-- proposal type alongside the existing draft-assist kinds.

alter table content.ai_proposals drop constraint if exists ai_proposals_proposal_type_check;
alter table content.ai_proposals
  add constraint ai_proposals_proposal_type_check
  check (proposal_type in (
    'structure', 'improve', 'citations', 'claims', 'translate',
    'summary', 'quality', 'duplicates', 'qa'
  ));
