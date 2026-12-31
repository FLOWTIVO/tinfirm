package com.flowtivo.tinfirm.assistant.internal;

import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

import com.flowtivo.tinfirm.shared.api.DraftsApi;
import com.flowtivo.tinfirm.shared.api.model.AgentImportRequest;
import com.flowtivo.tinfirm.shared.api.model.Draft;
import com.flowtivo.tinfirm.shared.api.model.DraftAppliedRequest;
import com.flowtivo.tinfirm.shared.api.model.DraftList;

@RestController
class DraftsController implements DraftsApi {

    private final DraftService drafts;

    private final DraftImports imports;

    DraftsController(DraftService drafts, DraftImports imports) {
        this.drafts = drafts;
        this.imports = imports;
    }

    @Override
    public ResponseEntity<Draft> importAgent(UUID companyId, AgentImportRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(imports.importAgent(companyId, request));
    }

    @Override
    public ResponseEntity<DraftList> listConversationDrafts(UUID companyId, UUID conversationId) {
        return ResponseEntity.ok(drafts.list(companyId, conversationId));
    }

    @Override
    public ResponseEntity<DraftList> listDrafts(UUID companyId) {
        return ResponseEntity.ok(drafts.listOwn(companyId));
    }

    @Override
    public ResponseEntity<Draft> getDraft(UUID companyId, UUID draftId) {
        return ResponseEntity.ok(drafts.get(companyId, draftId));
    }

    @Override
    public ResponseEntity<Draft> markDraftApplied(UUID companyId, UUID draftId, DraftAppliedRequest request) {
        return ResponseEntity.ok(drafts.applied(companyId, draftId, request.getObjectId()));
    }

    @Override
    public ResponseEntity<Draft> discardDraft(UUID companyId, UUID draftId) {
        return ResponseEntity.ok(drafts.discard(companyId, draftId));
    }

    @Override
    public ResponseEntity<Draft> restoreDraft(UUID companyId, UUID draftId) {
        return ResponseEntity.ok(drafts.restore(companyId, draftId));
    }
}
