/**
 * The Setup assistant (ADR-0127): the agent that ships with Tinfirm in every company and helps each member set Tinfirm
 * up. It reaches Tinfirm only, through tools Tinfirm answers itself ({@link com.flowtivo.tinfirm.conversation.ServerTools}):
 * it reads what the member sees, as the member, searches the documentation bundled into the server, and proposes
 * drafts, each the body of a request the app's editor sends. It changes nothing: the member applies a draft in the app,
 * through the usual operation and its checks, or discards it.
 * <p>
 * The module owns {@code assistant_settings} (the company's switch, the model and the daily cap a member may spend on
 * it, which OWNER and ADMIN set) and {@code setup_draft} (V102), the Assistant and Drafts APIs, the tools, the check of
 * a member's message to the assistant ({@link com.flowtivo.tinfirm.conversation.ConversationAdmission}: the switch, the
 * cap and a credential) and the drafts' sweep. A person's AI clients draft through it too
 * ({@link com.flowtivo.tinfirm.assistant.ClientDrafts}, ADR-0132): their drafts belong to the person alone, wait in
 * the inbox beside the assistant's ({@link com.flowtivo.tinfirm.conversation.InboxItems}), and are applied the same
 * way. The agent module makes the agent itself
 * ({@link com.flowtivo.tinfirm.agent.BuiltInAgents}) and asks this module for its model
 * ({@link com.flowtivo.tinfirm.agent.BuiltInModel}). Only the MCP module depends on this one.
 */
@org.springframework.modulith.ApplicationModule(displayName = "Setup assistant")
package com.flowtivo.tinfirm.assistant;
