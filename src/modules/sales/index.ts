/** Sales module: NaiView's own sales desk (N01 to N03). Reviews, ranking, trust and badges never import it. */
export { proposalRoutes } from './routes';
export {
  CONSENTS, checkConsent, checkContact, checkImport, checkLead, checkNote, checkOffer, checkPlan, checkTarget, type ContactForm, CYCLES, DECLINE_REASONS, HOLD_REASONS, type ImportForm, isManager, isStage, KEEP, labelIn, LOST_REASONS, type LostReason,
  lostLabel, mayWork, NEVER_BUYS, SAME_FOR_ALL, type OfferForm, planLine, type PlanForm, approversFor, type PublicFacts, SALES, SALES_PLANS, type Seller, SOURCES, STAGE_NAME, STAGES, type Stage,
} from './domain';
export {
  changeConsent, type ContactView, contactsOf, eraseForPrivacy, findForPrivacy, forgetSalesContact, type HeldExport, isStopped, readAddress, removeContact, salesExport, showContact, stopAddress, stopCount,
} from './contacts';
export {
  activityOf, addContact, addLead, addNote, allNotes, type DealNote, giveLead, type ImportSkip, importLeads, leadByRef, type LeadRow, type MonthPulse, monthPulse, moveStage, type NoteView, notesOf, openLeadAt, pipeline, type PipelineFilter,
  publicFacts, savePlan, sellers, setTarget,
} from './leads';
export { approveProposal, askProposal, canApprove, type DeskProposal, discountsWaiting, proposalByRef, proposalHandlers, proposalList, refuseProposal, sendProposal, toApprove, withdrawProposal } from './proposals';
export { sweepSales } from './sweep';
