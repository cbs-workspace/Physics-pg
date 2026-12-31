/**
 * Department of Physics Postgraduate Journey — University of Abuja
 * Google Apps Script web app. Backed by one Google Spreadsheet (tabs = tables)
 * with passport photos stored in a Google Drive folder.
 *
 * DEPLOY
 *   1. Create the tabs and seed data: run setUp() once.
 *   2. Project Settings → Script Properties:
 *        SPREADSHEET_ID  = <your Google Sheet id>
 *        DRIVE_FOLDER_ID = <your Drive folder id>
 *        SCHOOL_LOGO_URL, CBS_LOGO_URL, FOOTER_TEXT  (optional branding)
 *   3. Project Settings → Scopes: keep the oauthScopes from appsscript.json, including
 *      script.external_request (UrlFetchApp: Drive API, large uploads). Re-authorize if
 *      Google shows a partial-consent screen and that scope is not ticked.
 *   4. Deploy → Manage deployments → Edit → Version: New version → Deploy (never create a new deployment).
 */

/* =========================== 1. CONFIG =========================== */

var DEFAULT_SPREADSHEET_ID = '1cybEF_Fjhyazj4SIH5HnSht6KD31UWftT5fQyGi29uc';
var DEFAULT_PASSPORT_FOLDER_ID = '1Bz3EtP8euZF3W2L4oLY_EoHHXxLLZl2Y';
var PROP_SHEET_ID = 'SPREADSHEET_ID';
var PROP_DRIVE_ID = 'DRIVE_FOLDER_ID';
var EMAIL_RE = /^[a-z0-9]+(?:[._%+\-][a-z0-9]+)*@[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?)*\.[a-z]{2,}$/i;

var SENDER_DISPLAY_NAME = 'Physics Postgraduate Journey, University of Abuja';   // no "No-Reply" wording: spam filters penalise it
var ENQUIRIES_EMAIL = 'abel.osagie@uniabuja.edu.ng';
var NOREPLY_FROM_ALIAS = '';
var DEPT_ADDRESS = 'Department of Physics, University of Abuja';
var DEPT_PHONE = '';

var CFG = {
  APP_NAME: 'Department of Physics Postgraduate Journey',
  APP_SUBTITLE: 'University of Abuja',
  DEFAULT_FOOTER_TEXT: '© 2026 Capacity Building and Support. All rights reserved.',
  DEFAULT_LOGO_URL: 'https://drive.google.com/thumbnail?id=1LDjsF_70W2BpttMyLxfmltABCyUSPeHl',
  DEFAULT_CBS_LOGO_URL: 'https://drive.google.com/thumbnail?id=1rovoohmsc10VxMnig2NbrDv5_aaH9ukJ',
  SESSION_TTL_SECONDS: 21600,
  LOGIN_MAX_FAILURES: 5,
  LOGIN_LOCKOUT_SECONDS: 900,
  DEFAULT_PASSWORD: 'PhysicsPG2026!',
  UPLOAD_MAX_BYTES: 5 * 1024 * 1024,
  SUBMISSION_MAX_BYTES: 50 * 1024 * 1024,   // PDF / Word submissions
  SMALL_UPLOAD_BYTES: 10 * 1024 * 1024,     // single-call path; bigger files use the chunked path
  SHEETS: {
    USERS: 'Users', STUDENTS: 'Students', STAFF: 'Staff',
    SUBMISSIONS: 'Submissions', ANNOUNCEMENTS: 'Announcements',
    CONFIG: 'Config', AUDIT_LOG: 'AuditLog'
  },
  ROLES: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Submission_Inspector', 'Examiner'],
  PROGRAMMES: ['MPhil', 'MSc', 'PhD'],
  SPECIALISATIONS: ['Experimental Solid-State Physics', 'Theoretical Solid-State Physics', 'Nuclear Physics', 'Solar Physics', 'Applied Geophysics'],
  SUBMISSION_TYPES: ['Research Plan Form', 'Seminar Presentation', 'Research Proposal', 'Progress Report', 'Final Thesis/Dissertation',
    'Final Correction', 'Comment-by-Comment Response (External Examiner)', 'Comment-by-Comment Response (Internal Examiner)',
    'Signed Proposal Defence Form', 'Proposal Defence Presentation (PPTX)', 'Progress Presentation (PPTX)',
    'Receipt of Fees', 'Evidence of Payment for Examination', 'Plagiarism Certificate',
    /* PhD-only second internal cycle (items 5-9 repeated at stage 10b) and the internal clean copy (item 9). */
    'Progress Report (Second Internal)', 'Progress Presentation (PPTX) (Second Internal)',
    'Comment-by-Comment Response (Internal Examiner) (Second Internal)',
    'Corrected Clean Copy (Internal Examiner)', 'Corrected Clean Copy (Internal Examiner) (Second Internal)'],
  SUBMISSION_STATUSES: ['Draft', 'Submitted', 'Under Review', 'Changes Requested', 'Approved', 'Rejected'],
  USER_STATUSES: ['Pending', 'Approved', 'Rejected'],
  JOURNEY_STAGES: [
    '1 - Admission', '2 - Lecture Attendance', '3 - Supervisor Allocation',
    '4 - Title Approval', '5 - Proposal Submission', '6 - Defence Readiness',
    '7 - Proposal Defence', '8 - Progress Report Intent', '9 - Internal Examiner Assignment',
    '10 - Progress Presentation', '10b - Second Internal Examination (PhD)', '11 - Final Examination Intent', '12 - Thesis Submission',
    '13 - External Examiner Assignment', '14 - Examiners Comments', '15 - Final Compliance',
    '16 - Signed Copies and Completion'
  ],
  TEMPLATES: {
    'Research Plan Form': '18LZ-3c0rrMPrpuJbrGgngJp9ALzpPetS',
    'PG Journey Roadmap': '1ToBmrpIYu-5hvRHy3SVTxxgHSOnIMBp1',
    'Seminar Template': '1e1Ep8-LvFlxXP8VBLPiWnP-lVqCq_lFH',
    'Proposal Defence Form': '',     // set Config key TEMPLATE_PROPOSAL_DEFENCE_FORM to the Drive file id
    'Progress Presentation Template': ''   // set Config key TEMPLATE_PROGRESS_PPTX; Downloads never falls back silently
  }
};
var STAGE_COMPLETE = '16 - Signed Copies and Completion';
var S_ = { TITLE: '4 - Title Approval', PROPOSAL: '5 - Proposal Submission', READY: '6 - Defence Readiness', DEFENCE: '7 - Proposal Defence',
  PROG_INTENT: '8 - Progress Report Intent', INT_EXAM: '9 - Internal Examiner Assignment', PRESENT: '10 - Progress Presentation',
  SECOND_INTERNAL: '10b - Second Internal Examination (PhD)',
  FINAL_INTENT: '11 - Final Examination Intent', THESIS: '12 - Thesis Submission', EXT_EXAM: '13 - External Examiner Assignment',
  COMMENTS: '14 - Examiners Comments', FINAL_COMPLIANCE: '15 - Final Compliance', DONE: STAGE_COMPLETE };

/** Stage assigned to every new student (public registration, Add Student and CSV import). The session now begins at
 *  supervisor allocation; stages 1-2 remain in the journey list for historical records only. */
var START_STAGE_ = '3 - Supervisor Allocation';

/** Document groups used by the upload rules and the student dashboard tracker. */
var SECOND_INTERNAL_TYPES = ['Progress Report (Second Internal)', 'Progress Presentation (PPTX) (Second Internal)',
  'Internal Examiner and Other Observations (Second Internal)',
  'Comment-by-Comment Response (Internal Examiner) (Second Internal)',
  'Corrected Clean Copy (Internal Examiner) (Second Internal)'];
var INTERNAL_RESPONSE_TYPES = ['Comment-by-Comment Response (Internal Examiner)', 'Corrected Clean Copy (Internal Examiner)'];

/** Central document catalogue. This is the single source of truth for upload fields, formats, roles,
 *  stage availability and downloadable resources. The client renders its dashboards from api_getDocumentCatalog_()
 *  output; never hardcode another document field in index.html. */
var DOCUMENT_CONFIG = [
  { id: 'passport', name: 'Passport Photograph', section: 'Registration and Admission', stage: 'registration',
    description: 'A recent passport photograph. JPG, JPEG or PNG; resized automatically if large.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Student account creation / admission registration', uploader: 'Student', formats: ['jpg', 'jpeg', 'png'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD'], resubmit: true, type: '__passport__' },
  { id: 'admission', name: 'Admission Letter', section: 'Registration and Admission', stage: 'registration',
    description: 'Your official admission letter, uploaded as a PDF.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Student account creation / admission registration', uploader: 'Student', formats: ['pdf'],
    required: false, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD'], resubmit: true, type: '__admission__' },
  { id: 'research-proposal', name: 'Research Proposal', section: 'Supervisor Allocation and Title Approval', stage: S_.PROPOSAL,
    description: 'The full research proposal, approved for submission by your supervisors. MS Word only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Supervisor allocation and title approval', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Research Proposal' },
  { id: 'defence-form', name: 'Signed Proposal Defence Form', section: 'Supervisor Allocation and Title Approval', stage: S_.READY,
    description: 'Route A: the proposal defence form signed by both supervisors, as a PDF.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Defence readiness', uploader: 'Student', formats: ['pdf'],
    required: false, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Signed Proposal Defence Form' },
  { id: 'defence-slides', name: 'Proposal Defence Presentation', section: 'Supervisor Allocation and Title Approval', stage: S_.PROPOSAL,
    description: 'Your proposal defence slides. PowerPoint (.pptx) only; use the official template from Downloads.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Research proposal submitted (stage 5)', uploader: 'Student', formats: ['pptx'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Submission_Inspector'], resubmit: true, type: 'Proposal Defence Presentation (PPTX)' },
  { id: 'progress-report', name: 'Progress Report', section: 'Progress Report Intent', stage: S_.PROG_INTENT,
    description: 'The first progress report. MS Word only. Your assigned Internal Examiner can open it before the Internal Defence.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Progress Report Intent approved', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, awaitsFeedback: 'internal', viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Examiner'], resubmit: true, type: 'Progress Report' },
  { id: 'progress-slides', name: 'Progress Report Presentation', section: 'Progress Report Intent', stage: S_.PRESENT,
    description: 'The first progress presentation slides. PowerPoint (.pptx) only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Internal Examiner assigned / stage 10', uploader: 'Student', formats: ['pptx'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Submission_Inspector'], resubmit: true, type: 'Progress Presentation (PPTX)' },
  { id: 'internal-report', name: 'Internal Examiner\u2019s Report / Comments', section: 'After first Progress Presentation', stage: S_.PRESENT,
    description: 'The Internal Examiner may upload a Word report; entering comments in the assessment field is an alternative.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'First progress presentation completed', uploader: 'Internal Examiner', formats: ['doc', 'docx'],
    required: false, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Examiner'], resubmit: false, type: '__internal1__' },
  { id: 'internal-response', name: 'Response to Internal Examiner\u2019s Comments', section: 'After first Progress Presentation', stage: S_.PRESENT,
    description: 'A point-by-point response to every Internal Examiner comment. MS Word only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Internal Examiner feedback received', unlock: 'feedback', feedbackCycle: 'internal', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Comment-by-Comment Response (Internal Examiner)' },
  { id: 'internal-clean', name: 'Corrected Clean Copy after Internal Comments', section: 'After first Progress Presentation', stage: S_.PRESENT,
    description: 'The clean corrected version following the Internal Examiner\u2019s comments. MS Word only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Internal Examiner feedback received', unlock: 'feedback', feedbackCycle: 'internal', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Corrected Clean Copy (Internal Examiner)' },
  { id: 'progress-report-2', name: 'Second Progress Report', section: 'Second Progress Presentation (PhD only)', stage: S_.SECOND_INTERNAL,
    description: 'The second progress report for the PhD-only internal examination. MS Word only.', programmes: ['PhD'],
    trigger: 'PhD student reaches stage 10b', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, awaitsFeedback: 'internal2', viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Examiner'], resubmit: true, type: 'Progress Report (Second Internal)' },
  { id: 'progress-slides-2', name: 'Second Progress Report Presentation', section: 'Second Progress Presentation (PhD only)', stage: S_.SECOND_INTERNAL,
    description: 'The second progress presentation slides. PowerPoint (.pptx) only.', programmes: ['PhD'],
    trigger: 'PhD student reaches stage 10b', uploader: 'Student', formats: ['pptx'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Submission_Inspector'], resubmit: true, type: 'Progress Presentation (PPTX) (Second Internal)' },
  { id: 'internal-report-2', name: 'Second Internal Examiner\u2019s Report / Comments', section: 'Second Progress Presentation (PhD only)', stage: S_.SECOND_INTERNAL,
    description: 'The second-cycle Internal Examiner report (Word upload) or the comments entered in the second assessment.', programmes: ['PhD'],
    trigger: 'Second internal examination', uploader: 'Internal Examiner (Second)', formats: ['doc', 'docx'],
    required: false, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Examiner'], resubmit: false, type: '__internal2__' },
  { id: 'internal-response-2', name: 'Second Response to Internal Examiner\u2019s Comments', section: 'Second Progress Presentation (PhD only)', stage: S_.SECOND_INTERNAL,
    description: 'Point-by-point response to the second internal comments. MS Word only.', programmes: ['PhD'],
    trigger: 'Second internal feedback received', unlock: 'feedback', feedbackCycle: 'internal2', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Comment-by-Comment Response (Internal Examiner) (Second Internal)' },
  { id: 'internal-clean-2', name: 'Second Corrected Clean Copy after Internal Comments', section: 'Second Progress Presentation (PhD only)', stage: S_.SECOND_INTERNAL,
    description: 'Clean corrected version following the second internal comments. MS Word only.', programmes: ['PhD'],
    trigger: 'Second internal feedback received', unlock: 'feedback', feedbackCycle: 'internal2', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Corrected Clean Copy (Internal Examiner) (Second Internal)' },
  { id: 'fee-receipt', name: 'School Fees Payment Receipt', section: 'Final Examination Intent', stage: S_.FINAL_INTENT,
    description: 'Proof of school fees payment. PDF only; visible to authorised postgraduate administrators.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Final Examination Intent submitted', closesAt: S_.COMMENTS, uploader: 'Student', formats: ['pdf'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD'], resubmit: true, type: 'Receipt of Fees' },
  { id: 'exam-fee', name: 'External Examination Fee Payment Receipt', section: 'Final Examination Intent', stage: S_.FINAL_INTENT,
    description: 'Proof of payment for the external examination. PDF only; authorised administrators only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Final Examination Intent submitted', closesAt: S_.COMMENTS, uploader: 'Student', formats: ['pdf'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD'], resubmit: true, type: 'Evidence of Payment for Examination' },
  { id: 'plagiarism', name: 'Plagiarism Certificate / Report', section: 'Final Examination Intent', stage: S_.FINAL_INTENT,
    description: 'The similarity / plagiarism report. PDF only; visible to authorised postgraduate administrators.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Final Examination Intent submitted', closesAt: S_.COMMENTS, uploader: 'Student', formats: ['pdf'],
    required: true, requiresExaminer: false, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Submission_Inspector'], resubmit: true, type: 'Plagiarism Certificate' },
  { id: 'thesis', name: 'Final Dissertation / Thesis', section: 'Final Examination Intent', stage: S_.THESIS,
    description: 'The final dissertation/thesis. MS Word only. The assigned External Examiner can open it before the External Defence.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'Thesis Submission stage', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, awaitsFeedback: 'external', viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Submission_Inspector', 'Examiner'], resubmit: true, type: 'Final Thesis/Dissertation' },
  { id: 'external-report', name: 'External Examiner\u2019s Report / Comments', section: 'After External Defence', stage: S_.COMMENTS,
    description: 'The External Examiner may upload a Word report or enter comments directly in the assessment field.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'External examination completed', uploader: 'External Examiner', formats: ['doc', 'docx'],
    required: false, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Examiner'], resubmit: false, type: '__external__' },
  { id: 'external-response', name: 'Response to External Examiner\u2019s Comments', section: 'After External Defence', stage: S_.COMMENTS,
    description: 'A point-by-point response to every External Examiner comment. MS Word only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'External Examiner feedback received', unlock: 'feedback', feedbackCycle: 'external', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Comment-by-Comment Response (External Examiner)' },
  { id: 'external-clean', name: 'Corrected Clean Copy after External Comments', section: 'After External Defence', stage: S_.COMMENTS,
    description: 'The final corrected clean copy following the External Examiner\u2019s comments. MS Word only.', programmes: ['MPhil', 'MSc', 'PhD'],
    trigger: 'External Examiner feedback received', unlock: 'feedback', feedbackCycle: 'external', uploader: 'Student', formats: ['doc', 'docx'],
    required: true, requiresExaminer: true, viewers: ['Student', 'PG_Coordinator', 'HoD', 'Staff'], resubmit: true, type: 'Final Correction' }
];

/** Downloadable resources. The actual file id comes from a Config-sheet key, so administrators replace the
 *  template in the sheet without touching code. Downloads are never student submissions. */
var DOWNLOAD_CONFIG = [
  { id: 'pg-presentation-template', name: 'Postgraduate Presentation Template',
    description: 'Official departmental PowerPoint template for proposal and progress presentations.',
    format: 'PPTX', configKey: 'TEMPLATE_PROGRESS_PPTX' },
  { id: 'proposal-defence-form', name: 'Proposal Defence Form',
    description: 'Official form for Route A: signed by both supervisors and uploaded as a PDF.',
    format: 'PDF', configKey: 'TEMPLATE_PROPOSAL_DEFENCE_FORM' }
];

var DOCUMENT_STATUS_LABELS = {
  unavailable: 'Not Yet Available', pending: 'Pending Submission', submitted: 'Submitted',
  review: 'Under Review', correction: 'Correction Required', approved: 'Approved/Accepted',
  awaitingExaminer: 'Awaiting examiner feedback', feedback: 'Feedback received'
};

/** Inspector checklists live with the document definitions, keyed by catalogue id, so the catalogue remains
 *  the single source of truth for requirements as well as for the student-facing fields. */
var DOCUMENT_CHECKLISTS = {
  passport: ['Recent photograph', 'Face and shoulders visible', 'Plain background'],
  admission: ['Letter is legible', 'Student name and registration number are shown', 'Issued by the University of Abuja'],
  'research-proposal': ['Formatting meets the SFRRP template', 'References complete and consistent (APA 6th)', 'Similarity / plagiarism within allowed limit', 'Supervisor endorsement attached'],
  'defence-form': ['Signed by the Main Supervisor', 'Signed by the Co-supervisor(s) where applicable', 'Registration number and title are shown'],
  'defence-slides': ['Official PowerPoint template used', 'Problem, objectives, methodology and timeline are clear', 'References and slide numbers are present'],
  'progress-report': ['Formatting meets the SFRRP template', 'Progress against objectives is clear', 'References complete and consistent (APA 6th)', 'Supervisor endorsement attached'],
  'progress-slides': ['Official PowerPoint template used', 'Progress and results to date are clear', 'References and slide numbers are present'],
  'internal-report': ['Report is legible', 'Findings and recommendation are stated', 'Examiner and date are identified'],
  'internal-response': ['Every examiner comment has a response', 'Each response states where the work was changed', 'Supervisor endorsement attached'],
  'internal-clean': ['Formatting meets the SFRRP template', 'Preliminary pages and abstract meet the template', 'Every internal correction has been applied', 'Supervisor endorsement attached'],
  'progress-report-2': ['Second-cycle report is complete and legible', 'Progress since the first internal examination is clear', 'References complete and consistent (APA 6th)', 'Supervisor endorsement attached'],
  'progress-slides-2': ['Official PowerPoint template used', 'Second-cycle progress and results are clear', 'References and slide numbers are present'],
  'internal-report-2': ['Second-cycle report is legible', 'Findings and recommendation are stated', 'Examiner and date are identified'],
  'internal-response-2': ['Every second internal comment has a separate response', 'Each response states where the work was changed', 'Supervisor endorsement attached'],
  'internal-clean-2': ['Formatting meets the SFRRP template', 'Every second internal correction has been applied', 'Supervisor endorsement attached'],
  'fee-receipt': ['Receipt is complete and legible', 'Student name / registration number and amount are shown'],
  'exam-fee': ['Receipt is complete and legible', 'Student name / registration number and amount are shown'],
  plagiarism: ['Certificate is complete and legible', 'Student name and similarity percentage are shown', 'Similarity is within the allowed limit'],
  thesis: ['Formatting meets the SFRRP template', 'Preliminary pages and abstract meet the template', 'References complete and consistent (APA 6th)', 'Similarity / plagiarism within allowed limit', 'Supervisor endorsement attached'],
  'external-report': ['Report is legible', 'Findings and recommendation are stated', 'Examiner and date are identified'],
  'external-response': ['Every examiner comment has a response', 'Each response states where the work was changed', 'Supervisor endorsement attached'],
  'external-clean': ['Formatting meets the SFRRP template', 'Preliminary pages and abstract meet the template', 'References complete and consistent (APA 6th)', 'Examiners\u2019 corrections addressed', 'Supervisor endorsement attached']
};
var DOCUMENT_BY_ID_ = (function () { var m = {}; DOCUMENT_CONFIG.forEach(function (d) { m[d.id] = d; }); return m; })();
var DOCUMENT_BY_TYPE_ = (function () { var m = {}; DOCUMENT_CONFIG.forEach(function (d) { if (d.type && String(d.type).charAt(0) !== '_') m[d.type] = d; }); return m; })();

/* ---- central catalogue helpers. Every dashboard field is derived from these; no per-document UI code. ---- */
function documentById_(id) { return DOCUMENT_BY_ID_[String(id || '')] || null; }
function documentByType_(type) { return DOCUMENT_BY_TYPE_[String(type || '')] || null; }
function documentFeedbackKey_(doc) { return doc && doc.unlock === 'feedback' ? String(doc.feedbackCycle || '') : ''; }
function feedbackReceived_(fb, key) {
  if (!key || !fb || !fb[key]) return false;
  return !!(fb[key].submittedAt || fb[key].status === 'Feedback received');
}
function docAvailableForStudent_(doc, stu, fb) {
  if (!doc) return true;
  if (!docAppliesTo_(doc, stu)) return false;
  if (doc.stage === 'registration') return true;
  var idx = stageIdx_(stu && stu.currentStage), need = CFG.JOURNEY_STAGES.indexOf(String(doc.stage || ''));
  if (need < 0) return false;   // an unknown/unmapped stage must never unlock a document
  if (idx < need) return false;
  var key = documentFeedbackKey_(doc);
  if (key && !feedbackReceived_(fb, key)) return false;
  if (doc.closesAt) { var end = stageIdx_(doc.closesAt); if (end >= 0 && idx >= end) return false; }
  return true;
}

function documentCatalogPayload_() {
  return { documents: DOCUMENT_CONFIG, downloads: DOWNLOAD_CONFIG, statuses: DOCUMENT_STATUS_LABELS };
}
/** Configuration is public to signed-in users; it contains no student data. */
function api_getDocumentCatalog(token) { requireUser_(token); return documentCatalogPayload_(); }

function docProgrammeOf_(programme) {
  var p = String(programme || '');
  return /phd/i.test(p) ? 'PhD' : /mphil/i.test(p) ? 'MPhil' : 'MSc';
}
function docAppliesTo_(doc, stu) {
  var p = docProgrammeOf_(stu && stu.programme);
  return (doc.programmes || []).indexOf(p) !== -1;
}
function docStatusKey_(sub) {
  if (!sub) return 'pending';
  var s = String(sub.status || '');
  if (s === 'Draft') return 'pending';
  if (s === 'Under Review') return 'review';
  if (s === 'Changes Requested' || s === 'Rejected') return 'correction';
  if (s === 'Approved') return 'approved';
  return 'submitted';
}
/** Examiner feedback is returned without any examiner identity (the owner chose not to disclose it). */
function examinerFeedbackForStudent_(reg) {
  var rows = readTable_('Examiners').filter(function (x) {
    return String(x.regNumber) === String(reg) && ['Declined', 'Revoked'].indexOf(String(x.status)) === -1;
  });
  function pick(type) {
    return rows.filter(function (x) { return String(x.type) === type; })
      .sort(function (a, b) { return String(b.submittedAt || b.createdAt).localeCompare(String(a.submittedAt || a.createdAt)); })[0] || null;
  }
  function view(x) {
    return x ? { comments: x.comments || '', reportUrl: x.reportUrl || '', submittedAt: x.submittedAt || '',
      recommendation: x.recommendation || '', status: String(x.status || '') === 'Scored' ? 'Feedback received' : 'Assigned' } : null;
  }
  return { internal: view(pick('Internal')), internal2: view(pick('Internal (Second)')), external: view(pick('External')) };
}
/** Fully resolved document rows for one student: availability, status, history and access are all server decisions. */
function documentsForStudent_(user, stu) {
  var out = [];
  var subs = filterWhere_('Submissions', function (s) { return String(s.regNumber) === String(user.regNumber); })
    .sort(function (a, b) { return String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)); });
  var fb = examinerFeedbackForStudent_(stu.regNumber);
  function latest(type) {
    /* latest() already includes drafts — there is no separate draft lookup. Equal timestamps keep the
     * most recently appended row, so a replacement's cached filename wins on the dashboard. */
    var best = null, bestAt = '', bestIdx = -1;
    subs.forEach(function (s, i) {
      if (String(s.type) !== type) return;
      var at = String(s.updatedAt || s.createdAt || '');
      if (!best || at > bestAt || (at === bestAt && i > bestIdx)) { best = s; bestAt = at; bestIdx = i; }
    });
    return best;
  }
  function row(doc, available, sub, extra) {
    var key = sub ? docStatusKey_(sub) : (available ? 'pending' : 'unavailable');
    if (doc.requiresExaminer && doc.awaitsFeedback && sub && key === 'submitted' && !feedbackReceived_(fb, doc.awaitsFeedback)) key = 'awaitingExaminer';
    var o = {
      id: doc.id, name: doc.name, section: doc.section, description: doc.description, stage: doc.stage, type: doc.type,
      trigger: doc.trigger, uploader: doc.uploader, formats: doc.formats, required: !!doc.required,
      resubmit: !!doc.resubmit, viewers: doc.viewers, accept: '.' + (doc.formats || []).join(',.'),
      available: !!available, status: key, statusLabel: DOCUMENT_STATUS_LABELS[key],
      submissionId: sub ? sub.id : '', fileName: submissionFileName_(sub), uploadedAt: sub ? (sub.updatedAt || sub.createdAt) : '',
      inspectorComments: sub ? (sub.inspectorComments || '') : '', canUpload: !!available && (!sub || !!doc.resubmit || key === 'pending'),
      canView: !!sub && String(sub.status) !== 'Draft', canReplace: !!sub && !!doc.resubmit && !!available
    };
    o.fileId = fileIdsFromUrls_(sub ? sub.driveFileUrls : '')[0] || '';
    if (extra) { o.fileName = extra.fileName; o.uploadedAt = extra.uploadedAt; o.canUpload = !!available; o.canView = !!extra.fileId; o.submissionId = ''; o.fileId = extra.fileId || o.fileId; }
    return o;
  }
  DOCUMENT_CONFIG.forEach(function (doc) {
    if (doc.uploader !== 'Student' || !docAppliesTo_(doc, stu)) return;
    var available = docAvailableForStudent_(doc, stu, fb);
    if (doc.type === '__passport__' || doc.type === '__admission__') {
      var isPass = doc.type === '__passport__';
      var url = isPass ? stu.passportUrl : stu.admissionLetterUrl;
      var id = isPass ? stu.passportFileId : (fileIdsFromUrls_(url)[0] || '');
      out.push(row(doc, available, null, { fileName: isPass ? 'Passport photograph' : 'Admission letter', uploadedAt: stu.updatedAt || '', fileId: id }));
      return;
    }
    out.push(row(doc, available, latest(doc.type)));
  });
  return out;
}
/** Admin-controlled downloads: the file id is returned, never a public-looking Drive download URL. */
function downloadFileId_(d) { return String(getSetting_(d.configKey, '') || '').trim(); }
function downloadsForStudent_() {
  return DOWNLOAD_CONFIG.map(function (d) {
    var id = downloadFileId_(d);
    return { id: d.id, name: d.name, description: d.description, format: d.format,
      available: !!id, fileId: id, url: '', configKey: d.configKey };
  });
}
function downloadForFileId_(id) {
  for (var i = 0; i < DOWNLOAD_CONFIG.length; i++) {
    var d = DOWNLOAD_CONFIG[i];
    if (downloadFileId_(d) === String(id)) return d;
  }
  return null;
}

/** Users and Students are keyed by the registration number (staff ID for staff logins). They have NO 'id' column in the sheet:
 *  readTableFromSheet_ gives every row a virtual `id` equal to its regNumber, so findById_ / updateRow_ keep working. */
var REGNUM_KEYED_ = { Users: 1, Students: 1 };

/** Sheet tabs and their column order (fields). Order is authoritative. */
var HEADERS = {
  Users: ['regNumber', 'email', 'passwordHash', 'salt', 'role', 'fullName', 'firstLogin', 'active', 'status', 'createdAt', 'emailPref'],
  Students: ['regNumber', 'surname', 'firstName', 'otherNames', 'gender', 'phoneNumber', 'email', 'faculty', 'department', 'programme', 'specialisation', 'passportFileId', 'passportUrl', 'mainSupervisorId', 'coSupervisorId', 'coSupervisor2Id', 'currentStage', 'yearOfAdmission', 'createdAt', 'updatedAt', 'thesisTitle', 'titleStatus', 'titleConfirmedBy', 'titleConfirmedAt', 'titleUpdatedAt', 'admissionLetterUrl', 'lastNudgeAt', 'File - Research Plan Form', 'File - Seminar Presentation', 'File - Research Proposal', 'File - Progress Report', 'File - Final Thesis or Dissertation', 'File - Internal Examiner Observations', 'File - Final Correction', 'File - Response to External Examiner', 'File - Response to Internal Examiner', 'File - Signed Proposal Defence Form', 'File - External Examiner Comments', 'Latest Upload Date', 'Latest Upload Type'],
  Staff: ['id', 'fullName', 'email', 'rank', 'specialisation', 'active', 'createdAt', 'role'],
  Submissions: ['id', 'regNumber', 'type', 'driveFileUrls', 'status', 'inspectorComments', 'supervisorNotes', 'createdBy', 'createdAt', 'updatedAt', 'reviewedBy', 'reviewedAt', 'checklist', 'endorsedBy', 'assignedTo', 'history', 'compliance', 'similarity', 'similarityUrl', 'similarityBy', 'similarityAt', 'lastRemindedAt', 'formatHistory'],
  Announcements: ['id', 'title', 'body', 'active', 'createdBy', 'createdAt', 'audience'],
  Config: ['key', 'value', 'updatedAt'],
  Meetings: ['id', 'regNumber', 'date', 'notes', 'actions', 'createdBy', 'createdAt', 'time', 'venue', 'status', 'ackAt', 'studentAgenda', 'seenBy'],
  Deadlines: ['id', 'title', 'date', 'createdBy', 'createdAt'],
  Notifications: ['id', 'regNumber', 'text', 'read', 'createdAt'],
  Messages: ['id', 'regNumber', 'fromName', 'fromRole', 'text', 'createdAt', 'readBy'],
  Templates: ['id', 'owner', 'kind', 'title', 'body', 'createdAt'],
  Inquiries: ['id', 'regNumber', 'subject', 'category', 'status', 'thread', 'createdAt', 'updatedAt', 'lastBy', 'closedBy', 'closedAt', 'studentSeenAt'],
  Requests: ['id', 'regNumber', 'type', 'reason', 'status', 'decisionNote', 'createdAt', 'decidedBy', 'decidedAt'],
  PresentationIntents: ['id', 'regNumber', 'kind', 'preferredMonth', 'note', 'status',
    'mainStatus', 'mainBy', 'mainAt', 'mainNote',
    'coStatus', 'coBy', 'coAt', 'coNote',
    'co2Status', 'co2By', 'co2At', 'co2Note',
    'coordinatorStatus', 'coordinatorBy', 'coordinatorAt', 'coordinatorNote',
    'stageApplied', 'history', 'createdAt', 'updatedAt', 'title'],
  Seminars: ['id', 'title', 'date', 'venue', 'presenters', 'attendees', 'createdBy', 'createdAt'],
  ProgrammeSessions: ['id', 'month', 'kind', 'title', 'date', 'startTime', 'endTime', 'venue', 'notes', 'status', 'createdBy', 'createdAt', 'updatedAt'],
  Examiners: ['id', 'regNumber', 'examinerName', 'type', 'email', 'score', 'comments', 'status', 'createdAt',
    'submissionId', 'institution', 'department', 'rank', 'examLogin', 'assignedBy', 'dueDate', 'recommendation', 'scores', 'reportUrl', 'submittedAt', 'profileUrl',
    'revokedAt', 'revokedBy', 'revokedByReg', 'replacedById', 'replacesId',
    'extendedAccess', 'extendedBy', 'extendedByReg', 'extendedAt', 'extendedNote', 'extendedEndedAt', 'extendedEndedBy', 'lastRemindedAt'],
  SupervisorHistory: ['id', 'regNumber', 'role', 'fromId', 'fromName', 'toId', 'toName', 'reason', 'changedBy', 'changedAt'],
  Publications: ['id', 'regNumber', 'type', 'title', 'authors', 'venue', 'year', 'status', 'peerReviewed', 'doi', 'url', 'note', 'createdAt', 'updatedAt', 'verifiedBy', 'verifiedAt'],
  Clearance: ['id', 'regNumber', 'items', 'updatedAt', 'updatedBy'],
  Actions: ['id', 'regNumber', 'text', 'owner', 'ownerName', 'ownerReg', 'dueDate', 'status', 'meetingId', 'createdBy', 'createdAt', 'doneAt', 'lastRemindedAt'],
  Reviews: ['id', 'regNumber', 'period', 'rating', 'recommendation', 'comments', 'createdBy', 'createdAt'],
  Concerns: ['id', 'regNumber', 'category', 'text', 'status', 'createdBy', 'createdByReg', 'createdAt', 'resolvedBy', 'resolvedAt', 'note'],
  CheckIns: ['id', 'regNumber', 'month', 'status', 'note', 'createdAt'],
  SubComments: ['id', 'submissionId', 'regNumber', 'byName', 'byRole', 'text', 'createdAt'],
  AuditLog: ['id', 'at', 'actorId', 'actorUsername', 'action', 'target', 'detail', 'studentReg']
};

/** Upload/link columns: the sheet cell shows a clickable label; the real URL lives in the cell's hyperlink.
 *  Code reads the URL back out of the hyperlink, so the rest of the app keeps working with plain URLs. */
var LINK_COLUMNS = {
  Students: { passportUrl: 'View passport', admissionLetterUrl: 'View admission letter' },
  Submissions: { driveFileUrls: 'View file', similarityUrl: 'View report' }
};

var ID_PREFIXES = {
  Users: 'Usr', Students: 'Stu', Staff: 'Stf',
  Publications: 'Pub', Clearance: 'Clr', SupervisorHistory: 'Sph',
  Submissions: 'Sub', Announcements: 'Ann', AuditLog: 'Log', Meetings: 'Mtg', Notifications: 'Ntf', Requests: 'Req', PresentationIntents: 'Pnt', Seminars: 'Sem', ProgrammeSessions: 'Pgs', Examiners: 'Exm', Messages: 'Msg', Deadlines: 'Ddl', Inquiries: 'Inq', Templates: 'Tpl', Actions: 'Act', Reviews: 'Rev', Concerns: 'Con', CheckIns: 'Chk', SubComments: 'Cmt'
};
var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function brand_() {
  var p = PropertiesService.getScriptProperties();
  return {
    schoolName: p.getProperty('SCHOOL_NAME') || CFG.APP_NAME,
    subtitle: CFG.APP_SUBTITLE,
    footerText: p.getProperty('FOOTER_TEXT') || CFG.DEFAULT_FOOTER_TEXT,
    logoUrl: p.getProperty('SCHOOL_LOGO_URL') || CFG.DEFAULT_LOGO_URL,
    cbsLogoUrl: p.getProperty('CBS_LOGO_URL') || CFG.DEFAULT_CBS_LOGO_URL,
    heroBgUrl: p.getProperty('HERO_IMAGE_URL') || '',
    journeyImgUrl: p.getProperty('JOURNEY_IMAGE_URL') || '',
    turnstileSiteKey: p.getProperty('TURNSTILE_SITE_KEY') || ''
  };
}

/* =========================== 2. UTILITIES =========================== */

function idPrefix_(table) { return ID_PREFIXES[table] || 'ID'; }
function formatId_(table, n) {
  var p = idPrefix_(table), s = String(n);
  while (s.length < 2) s = '0' + s;
  return p + s;
}
function maxIdNumber_(table) {
  var p = idPrefix_(table);
  var re = new RegExp('^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
  var max = 0;
  // Reads ONLY the id column (one narrow range) instead of re-reading every column of every row.
  var sheet = getSheet_(table), last = sheet.getLastRow();
  if (last < 2) return 0;
  var idCol = sheetHeaders_(table).indexOf('id');
  if (idCol < 0) return 0;
  sheet.getRange(2, idCol + 1, last - 1, 1).getValues().forEach(function (r) {
    var m = re.exec(String(r[0] || ''));
    if (m) { var n = parseInt(m[1], 10); if (n > max) max = n; }
  });
  return max;
}
function nextId_(table) { return formatId_(table, maxIdNumber_(table) + 1); }
function uuid_() { return Utilities.getUuid(); }
function nowIso_() {
  try { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss"); }
  catch (e) { return new Date().toISOString().slice(0, 19); }
}
function toBool_(value) {
  if (value === true || value === false) return value;
  var s = String(value).toLowerCase();
  return !(s === '' || s === 'false' || s === '0' || s === 'no');
}
function escHtml_(v) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeJson_(v) {
  return JSON.stringify(v === undefined ? null : v)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
function cellSafe_(v) {
  if (typeof v !== 'string') return v;
  if (/^=/.test(v) || (/^[+\-@][A-Za-z(]/.test(v))) return "'" + v;
  if (/^0\d{10}$/.test(v)) return "'" + v;   // phone numbers: stay text so the leading 0 survives
  if (/^\d{9,10}$/.test(v)) return "'" + v;   // plain matric numbers (e.g. 1750806006): stay text so a leading 0 survives
  if (/^\d{4}-\d{2}$/.test(v)) return "'" + v;   // YYYY-MM periods stay text (Sheets would turn them into dates)
  if (/^\d{1,2}:\d{2}$/.test(v)) return "'" + v;   // HH:MM times stay text
  return v;
}
/** One CSV field, quoted. A text cell that starts with = + - @ tab or CR gets a leading ' so Excel/Sheets show it as text instead of running it as a formula. */
function csvCell_(v) {
  var t = v === undefined || v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}
function fullNameOf_(rec) { return [rec.firstName, rec.otherNames, rec.surname].filter(Boolean).join(' '); }

/* ---- Lock ---- */
var __lockObj = null, __lockDepth = 0;
function lockAcquire_(ms) {
  if (__lockDepth > 0) { __lockDepth++; return true; }
  var l = LockService.getScriptLock();
  if (!l.tryLock(ms || 20000)) return false;
  __lockObj = l; __lockDepth = 1;
  __tables = {}; __idx = {};   // another request may have written while the lock was free (e.g. between the rows of a bulk job): never trust tables read earlier in this run
  return true;
}
function lockRelease_() {
  if (__lockDepth === 0) return;
  __lockDepth--;
  if (__lockDepth === 0 && __lockObj) { try { __lockObj.releaseLock(); } catch (e) {} __lockObj = null; }
  if (__lockDepth === 0 && __mailQueue.length) flushMailQueue_();   // P3: mail queued while the lock was held goes out now, after other users can write again
}
function withScriptLock_(fn, timeoutMs) {
  if (!lockAcquire_(timeoutMs || 20000)) throw new Error('The portal is busy. Please try again in a moment.');
  try { return fn(); } finally { lockRelease_(); }
}

/* ---- Password hashing ----
 * Current format:  pbkdf2$<iterations>$<hex>  — an iterated HMAC-SHA256 loop.
 * Rows created before this change hold a bare 64-character SHA-256 hex digest;
 * verifyPassword_ accepts both, and api_login rewrites the old format in place at
 * the next successful sign-in (needsRehash_).
 * Six-digit e-mail codes (OTP / reset / e-mail change) use the single-round
 * hashCode_ so they stay instant; they are already rate-limited and short-lived. */
var HASH_ITERATIONS = 1000;   // tune here: about a second on a cold start is a safe Apps Script budget
function bytesToHex_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) { var h = (bytes[i] & 0xff).toString(16); out += h.length === 1 ? '0' + h : h; }
  return out;
}
function hashCode_(value) {
  return bytesToHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value), Utilities.Charset.UTF_8));
}
function hashPasswordRaw_(password, salt, iterations) {
  /* Apps Script only accepts (String, String) or (Byte[], Byte[]) here, never a mix, so the key is converted to bytes for the loop. */
  var key = String(password) + ':' + String(salt), keyBytes = Utilities.newBlob(key).getBytes(), u = Utilities.computeHmacSha256Signature(key, String(salt));
  for (var i = 1; i < iterations; i++) u = Utilities.computeHmacSha256Signature(u, keyBytes);
  return 'pbkdf2$' + iterations + '$' + bytesToHex_(u);
}
function hashPassword_(password, salt) { return hashPasswordRaw_(password, salt, HASH_ITERATIONS); }
/** Fresh per-account password salt. Any stable string works; two UUIDs give ample entropy. */
function makeSalt_() { return uuid_().replace(/-/g, '') + uuid_().replace(/-/g, ''); }
function needsRehash_(stored) { return !/^pbkdf2\$\d+\$[0-9a-f]+$/i.test(String(stored || '')); }
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/** Compares a typed password with the stored hash, whichever format the row uses. */
function verifyPassword_(password, salt, stored) {
  stored = String(stored || '');
  var m = /^pbkdf2\$(\d+)\$([0-9a-f]+)$/i.exec(stored);
  if (m) {
    var n = parseInt(m[1], 10);
    if (!(n > 0) || n > 200000) return false;
    return safeEqual_(hashPasswordRaw_(password, salt, n), stored);
  }
  return safeEqual_(hashCode_(String(password) + ':' + String(salt)), stored);   // legacy single SHA-256
}
function assertStrongPassword_(pw, username) {
  var s = String(pw || '');
  if (s.length < 8 || s.length > 128) throw new Error('Password must be 8–128 characters.');
  if (!/[a-zA-Z]/.test(s) || !/[0-9]/.test(s)) throw new Error('Password must contain at least one letter and one number.');
  if (username && s.toLowerCase() === String(username).toLowerCase()) throw new Error('Password cannot be your registration number.');
  var banned = ['password', 'qwerty', '12345678', 'abcd1234', 'demo@1234', 'physicspg2026!'];
  if (banned.indexOf(s.toLowerCase()) !== -1) throw new Error('That password is too common. Choose something unique.');
}


/* ---- One-time (temporary) passwords: random per account, emailed, never stored in plain text ---- */
var TEMP_PW_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function genTempPassword_() {
  for (var attempt = 0; attempt < 20; attempt++) {
    var hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''), out = '';
    for (var i = 0; i < 10; i++) out += TEMP_PW_ALPHABET.charAt(parseInt(hex.substr(i * 2, 2), 16) % TEMP_PW_ALPHABET.length);
    if (/[A-Za-z]/.test(out) && /[0-9]/.test(out)) return out;
  }
  return 'Pg' + String(new Date().getTime()).slice(-8);   // practically unreachable fallback
}
/** Gives an existing user a fresh random one-time password and forces a change at next sign-in. Returns the plain text to email. */
function issueTempPassword_(userRow) {
  var pw = genTempPassword_(), salt = makeSalt_();
  updateRow_('Users', userRow.id, { passwordHash: hashPassword_(pw, salt), salt: salt, firstLogin: true });
  bumpSessionEpoch_(userRow.id);
  return pw;
}
/** Branded email carrying a staff member's one-time password. Returns true when it was sent. */
function notifyStaffLogin_(email, name, id, role, pw) {
  if (!email || !EMAIL_RE.test(String(email))) return false;
  var roleName = ROLE_NAMES_[role] || role;
  var text = 'Dear ' + name + ',\n\nA ' + roleName + ' login was created for you on the ' + CFG.APP_NAME + '.\nStaff ID: ' + id + '\nOne-time password: ' + pw + '\n\nYou will be asked to choose a new password at first sign-in.';
  var html = '<h2 style="color:#14532d;margin:0 0 4px;font-size:18px">' + escHtml_(CFG.APP_NAME) + '</h2><p style="color:#66756f;margin:0 0 16px;font-size:13px">Portal login created</p>' +
    '<p style="margin:0 0 12px">Dear ' + escHtml_(name) + ', a <strong>' + escHtml_(roleName) + '</strong> login was created for you.</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px"><tr><td style="padding:6px 8px;border:1px solid #e2e8e4;background:#f4f7f5;color:#14532d"><strong>Staff ID</strong></td><td style="padding:6px 8px;border:1px solid #e2e8e4">' + escHtml_(id) + '</td></tr>' +
    '<tr><td style="padding:6px 8px;border:1px solid #e2e8e4;background:#f4f7f5;color:#14532d"><strong>One-time password</strong></td><td style="padding:6px 8px;border:1px solid #e2e8e4;font-family:monospace">' + escHtml_(pw) + '</td></tr></table>' +
    '<p style="color:#66756f;font-size:13px;margin-top:12px">You will be asked to choose a new password at first sign-in.</p>';
  try { return sendPortalMail_({ to: email, subject: 'Portal login created — ' + id, body: text, htmlBody: html, immediate: true, securityMail: true }); } catch (e) { Logger.log('notifyStaffLogin_ ' + id + ': ' + e); return false; }
}
/** RUN ONCE (optional): accounts that still use the old shared default password (never changed) get a random one-time password by email.
 *  Run with dryRun = true first to see how many accounts would change. */
function rotateLegacyDefaultPasswords(dryRun) {
  var n = 0, mailed = 0, failed = [];
  readTable_('Users').forEach(function (u) {
    if (u.role === 'SuperAdmin' || !toBool_(u.active) || String(u.status) !== 'Approved' || !toBool_(u.firstLogin)) return;
    if (!verifyPassword_(CFG.DEFAULT_PASSWORD, u.salt, u.passwordHash)) return;
    n++;
    if (dryRun) return;
    var pw = issueTempPassword_(u), ok = false;
    try {
      if (u.role === 'Student') ok = notifyStudentAccountCreated_({ regNumber: u.regNumber, email: u.email, firstName: String(u.fullName || '').split(' ')[0], surname: String(u.fullName || '').split(' ').slice(1).join(' '), programme: '', password: pw });
      else ok = notifyStaffLogin_(u.email, u.fullName || u.regNumber, u.regNumber, u.role, pw);
    } catch (e) {}
    if (ok) mailed++; else failed.push(u.regNumber);
  });
  Logger.log('rotateLegacyDefaultPasswords' + (dryRun ? ' (dry run)' : '') + ': ' + n + ' account(s) on the old default password' + (dryRun ? '' : ', ' + mailed + ' emailed') + (failed.length ? '. Email failed for: ' + failed.join(', ') + ' (they can use Forgot password).' : '.'));
  return { accounts: n, emailed: mailed, failed: failed };
}

/* =========================== 2b. FACULTY / DEPARTMENT LIST =========================== */

/** Spreadsheet that holds the University faculty/department list. The record lives in its SECOND tab, "Fac_Dept_MBBS"
 *  (column A = Faculty, column B = Department). */
const FACULTY_SHEET = '1cu9Wm1fN8f-cKeDj5LEeSFGxQsF9Z7IAjsBZpF4Pvz8';
const FAC_DEP_TAB = 'Fac_Dept_MBBS';
const FAC_DEP_CACHE_KEY = 'facdep_v1';
const FACULTY_PHYSICAL_SCIENCES = 'Faculty of Physical Sciences';

/** Every reference to the Physics faculty is "Faculty of Physical Sciences" (never "Faculty of Science"). */
function normFaculty_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim().replace(/\s+/g, ' ');
  if (/^faculty of (physical )?sciences?$/i.test(s)) return FACULTY_PHYSICAL_SCIENCES;
  return s;
}
function facDepSheet_() {
  var ss = SpreadsheetApp.openById(FACULTY_SHEET);
  var sh = ss.getSheetByName(FAC_DEP_TAB);
  if (!sh) { var all = ss.getSheets(); if (all.length > 1) sh = all[1]; }   // fall back to the second tab
  if (!sh) throw new Error('The faculty/department list could not be found (second tab "' + FAC_DEP_TAB + '").');
  return sh;
}
/** Returns { faculties: [A-Z], map: { faculty: [departments A-Z] } }, cached for 10 minutes. */
function readFacDep_() {
  var cache = CacheService.getScriptCache(), raw = cache.get(FAC_DEP_CACHE_KEY);
  if (raw) { try { return JSON.parse(raw); } catch (e) {} }
  var sh = facDepSheet_(), n = sh.getLastRow(), map = {};
  if (n >= 1) {
    sh.getRange(1, 1, n, 2).getValues().forEach(function (r, i) {
      var rawF = String(r[0] === null ? '' : r[0]).trim(), d = String(r[1] === null ? '' : r[1]).trim().replace(/\s+/g, ' ');
      if (i === 0 && /^faculty$/i.test(rawF) && /^department$/i.test(d)) return;   // header row
      var f = normFaculty_(rawF);
      if (!f || !d) return;
      if (!map[f]) map[f] = [];
      if (map[f].indexOf(d) === -1) map[f].push(d);
    });
  }
  var cmp = function (a, b) { return a.localeCompare(b, undefined, { sensitivity: 'base' }); };
  var faculties = Object.keys(map).sort(cmp);
  faculties.forEach(function (f) { map[f].sort(cmp); });
  var out = { faculties: faculties, map: map };
  try { cache.put(FAC_DEP_CACHE_KEY, JSON.stringify(out), 600); } catch (e) {}
  return out;
}
/** Public (needed by the registration page before sign-in). */
function api_getFacultyDepartments() { return readFacDep_(); }
/** Faculty and Department are both mandatory and the department must belong to the chosen faculty. */
function resolveFacDep_(faculty, department) {
  var f = normFaculty_(faculty), d = String(department || '').trim().replace(/\s+/g, ' ');
  if (!f) throw new Error('Faculty is required.');
  if (!d) throw new Error('Department is required.');
  var data = readFacDep_(), fKey = null, dKey = null;
  data.faculties.forEach(function (x) { if (x.toLowerCase() === f.toLowerCase()) fKey = x; });
  if (!fKey) throw new Error('Please choose a faculty from the list.');
  data.map[fKey].forEach(function (x) { if (x.toLowerCase() === d.toLowerCase()) dKey = x; });
  if (!dKey) throw new Error('Please choose a department that belongs to ' + fKey + '.');
  return { faculty: fKey, department: dKey };
}

/* =========================== 3. DATABASE =========================== */

var __ss = null, __sheets = {}, __tables = {}, __headers = {}, __tv = {};

function getSpreadsheet_() {
  if (!__ss) {
    var id = PropertiesService.getScriptProperties().getProperty(PROP_SHEET_ID) || DEFAULT_SPREADSHEET_ID;
    if (id) __ss = SpreadsheetApp.openById(id);
    else __ss = SpreadsheetApp.getActiveSpreadsheet();
  }
  return __ss;
}
function getSheet_(name) {
  if (!__sheets[name]) {
    var s = getSpreadsheet_().getSheetByName(name);
    if (!s && HEADERS[name]) {   // known tab that has not been created yet: create it with its header row
      s = getSpreadsheet_().insertSheet(name);
      s.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold').setBackground('#14532d').setFontColor('#ffffff');
      s.setFrozenRows(1);
    }
    if (!s) throw new Error('Missing sheet tab: ' + name + '. Run setUp() first.');
    __sheets[name] = s;
  }
  return __sheets[name];
}
function sheetHeaders_(name) {
  if (__headers[name]) return __headers[name];
  var sheet = getSheet_(name), lastCol = Math.max(sheet.getLastColumn(), 1);
  var row = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  while (row.length && row[row.length - 1] === '') row.pop();
  if (row.length && HEADERS[name]) {
    HEADERS[name].forEach(function (h) {
      if (row.indexOf(h) === -1) { sheet.getRange(1, row.length + 1).setValue(h); row.push(h); }
    });
  }
  __headers[name] = row.length ? row : HEADERS[name].slice();
  return __headers[name];
}
function readTableFromSheet_(name) {
  var values = getSheet_(name).getDataRange().getValues();
  var rows = [];
  if (values.length >= 2) {
    var headers = values[0];
    for (var i = 1; i < values.length; i++) {
      if (values[i].join('').toString().trim() === '') continue;
      var obj = { _row: i + 1 };
      for (var c = 0; c < headers.length; c++) obj[headers[c]] = sheetCellValue_(values[i][c]);
      if (REGNUM_KEYED_[name] && (obj.id === undefined || obj.id === null || String(obj.id).trim() === '')) obj.id = String(obj.regNumber === undefined || obj.regNumber === null ? '' : obj.regNumber).trim();
      rows.push(obj);
    }
    // Link columns: the cell shows a label, so recover the real URL(s) from the hyperlink.
    var lc = LINK_COLUMNS[name];
    if (lc && rows.length) {
      var sheet = getSheet_(name);
      Object.keys(lc).forEach(function (field) {
        var ci = values[0].indexOf(field);
        if (ci < 0) return;
        var rts = sheet.getRange(2, ci + 1, values.length - 1, 1).getRichTextValues();
        rows.forEach(function (r) {
          var urls = richTextUrls_(rts[r._row - 2] && rts[r._row - 2][0]);
          if (urls.length) r[field] = urls.join('\n');   // legacy plain-URL cells keep their text
        });
      });
    }
  }
  return rows;
}
function sheetCellValue_(v) {
  if (Object.prototype.toString.call(v) !== '[object Date]') return v;
  var tz = Session.getScriptTimeZone();
  var hasTime = Utilities.formatDate(v, tz, 'HH:mm:ss') !== '00:00:00';
  return Utilities.formatDate(v, tz, hasTime ? 'yyyy-MM-dd HH:mm:ss' : 'yyyy-MM-dd');
}
/** URLs found in free text (space / comma / newline separated). */
function urlsFromText_(v) {
  return String(v === undefined || v === null ? '' : v).split(/[\s,]+/).filter(function (u) { return /^https?:\/\//i.test(u); });
}
/** Hyperlink URLs inside a RichTextValue, in order. */
function richTextUrls_(rt) {
  var urls = [];
  if (!rt) return urls;
  var add = function (u) { if (u && urls.indexOf(u) === -1) urls.push(u); };
  add(rt.getLinkUrl());
  rt.getRuns().forEach(function (run) { add(run.getLinkUrl()); });
  return urls;
}
/** Build a "View passport" style rich-text cell from one or more URLs. */
function linkRichText_(urls, label) {
  if (urls.length === 1) {
    return SpreadsheetApp.newRichTextValue().setText(label).setLinkUrl(urls[0]).build();
  }
  var text = '', spans = [];
  urls.forEach(function (u, i) {
    var t = label + ' ' + (i + 1);
    if (i) text += '\n';
    spans.push({ start: text.length, end: text.length + t.length, url: u });
    text += t;
  });
  var b = SpreadsheetApp.newRichTextValue().setText(text);
  spans.forEach(function (sp) { b.setLinkUrl(sp.start, sp.end, sp.url); });
  return b.build();
}
/** Write URL(s) into a link cell as a clickable label (blank clears the cell). */
function writeLinkCell_(sheet, rowNum, colIdx, rawUrls, label) {
  var urls = urlsFromText_(rawUrls);
  var cell = sheet.getRange(rowNum, colIdx + 1);
  if (!urls.length) { cell.setValue(''); return; }
  cell.setRichTextValue(linkRichText_(urls, label));
}
function readTable_(name) {
  if (__tables[name]) return __tables[name];
  var rows = null, cache = null, chunk = null;
  if (TABLE_CHUNKED[name]) {
    chunk = chunkedCacheGet_(name); rows = chunk.rows;
  } else if (TABLE_CACHED[name]) {
    try { cache = CacheService.getScriptCache(); var raw = cache.get(tableCacheKey_(name)); if (raw) rows = JSON.parse(raw); } catch (e) { rows = null; }
  }
  if (!rows) {
    rows = readTableFromSheet_(name);
    if (chunk) { if (__lockDepth === 0 && !chunk.skip) chunkedCachePut_(name, chunk.ver, rows); }   // reads made inside a write lock are about to be outdated: do not cache them
    else if (cache) { try { var js = JSON.stringify(rows); if (js.length < 90000) cache.put(tableCacheKey_(name), js, TABLE_CACHE_TTL); } catch (e) {} }
  }
  __tables[name] = rows;
  return rows;
}
function readTableSafe_(name) { try { return readTable_(name); } catch (e) { return []; } }
function findWhere_(name, predicate) { var rows = readTable_(name); for (var i = 0; i < rows.length; i++) if (predicate(rows[i])) return rows[i]; return null; }
function filterWhere_(name, predicate) { return readTable_(name).filter(predicate); }
function findById_(name, id) { return indexBy_(name, 'id')[String(id)] || null; }
var __idx = {};
var TABLE_CACHE_TTL = 90;                       // seconds; only for small, read-mostly tabs
var TABLE_CACHED = { Staff: 1, Config: 1 };
/* S2: large tables are cached in several chunks (one cache value is capped at 100 KB). A per-table version key names the chunks;
   every write helper calls invalidateTable_, which bumps the version and so orphans the old chunks at once. */
var TABLE_CHUNKED = { Students: 1, Submissions: 1, Messages: 1,
  Users: 1, Requests: 1, Inquiries: 1, Examiners: 1, PresentationIntents: 1, Meetings: 1 };   // P1: read on most dashboards; every write helper already calls invalidateTable_
var TABLE_CHUNK_TTL = 180;           // seconds; a hand edit made directly in the sheet shows within this time
var TABLE_CHUNK_CHARS = 30000;       // characters per chunk: stays under 100 KB even if every character takes 3 bytes
var TABLE_CHUNK_MAX = 40;            // tables larger than about 1.2 M characters are not cached and keep reading from the sheet
function tableVerKey_(name) { return 'tv_' + name; }
function tableMetaKey_(name, ver) { return 'tm_' + name + '_' + ver; }
function tableChunkKey_(name, ver, i) { return 'tc_' + name + '_' + ver + '_' + i; }
function newCacheVersion_() { return String(new Date().getTime()) + '_' + Math.floor(Math.random() * 100000); }
function bumpTableVersion_(name) { try { CacheService.getScriptCache().put(tableVerKey_(name), newCacheVersion_(), 21600); } catch (e) {} }
/** { rows, ver }: rows is the cached table or null. The version is read BEFORE the sheet is, so a table read that races with a write
 *  is stored under an already-replaced version and is never served. */
function chunkedCacheGet_(name) {
  var ver = null;
  try {
    var cache = CacheService.getScriptCache();
    ver = cache.get(tableVerKey_(name));
    if (!ver) { ver = newCacheVersion_(); cache.put(tableVerKey_(name), ver, 21600); return { rows: null, ver: ver }; }
    var meta = cache.get(tableMetaKey_(name, ver));
    if (meta === 'big') return { rows: null, ver: ver, skip: true };   // known to exceed TABLE_CHUNK_MAX: do not serialise it again
    var n = parseInt(meta, 10);
    if (!n) return { rows: null, ver: ver };
    var keys = [], i;
    for (i = 0; i < n; i++) keys.push(tableChunkKey_(name, ver, i));
    var got = cache.getAll(keys), parts = [];
    for (i = 0; i < n; i++) { var part = got[keys[i]]; if (part === null || part === undefined) return { rows: null, ver: ver }; parts.push(part); }
    return { rows: JSON.parse(parts.join('')), ver: ver };
  } catch (e) { return { rows: null, ver: ver }; }
}
function chunkedCachePut_(name, ver, rows) {
  if (!ver) return;
  try {
    var js = JSON.stringify(rows), parts = [], pos = 0;
    while (pos < js.length) {
      var end = Math.min(js.length, pos + TABLE_CHUNK_CHARS);
      if (end < js.length) { var c = js.charCodeAt(end - 1); if (c >= 0xD800 && c <= 0xDBFF) end--; }   // never split an emoji across two chunks
      parts.push(js.substring(pos, end)); pos = end;
      if (parts.length > TABLE_CHUNK_MAX) { CacheService.getScriptCache().put(tableMetaKey_(name, ver), 'big', TABLE_CHUNK_TTL); return; }
    }
    if (!parts.length) parts.push('[]');
    var obj = {};
    parts.forEach(function (p, i) { obj[tableChunkKey_(name, ver, i)] = p; });
    obj[tableMetaKey_(name, ver)] = String(parts.length);
    CacheService.getScriptCache().putAll(obj, TABLE_CHUNK_TTL);
  } catch (e) {}
}
function tableCacheKey_(name) { return 'tbl_' + name; }
function clearTableCache_(name) { try { CacheService.getScriptCache().remove(tableCacheKey_(name)); } catch (e) {} }
/** Run from the editor after hand-editing the Staff or Config tab if you want the change to show immediately (otherwise it shows within ~90 s). */
function clearTableCaches() { try { CacheService.getScriptCache().remove('avgdays_v1'); } catch (e) {} Object.keys(TABLE_CACHED).forEach(clearTableCache_); Object.keys(TABLE_CHUNKED).forEach(bumpTableVersion_); Logger.log('Table caches cleared.'); }
function invalidateTable_(name) {
  delete __tables[name]; delete __headers[name];
  Object.keys(__idx).forEach(function (k) { if (k.indexOf(name + '|') === 0) delete __idx[k]; });
  if (TABLE_CACHED[name]) clearTableCache_(name);
  if (TABLE_CHUNKED[name]) bumpTableVersion_(name);
  if (name === 'Users') { bumpUserCacheVersion_(); __ruMemo = null; }
}
/* S1: per-user record cache. Any write to Users bumps a global version, which orphans every cached user record. */
var USER_CACHE_TTL = 120;
function bumpUserCacheVersion_() {
  try { CacheService.getScriptCache().put('usrv', String(new Date().getTime()) + Math.floor(Math.random() * 1000), 21600); } catch (e) {}
}
function userCacheKey_(id, ver) { return 'usr_' + (ver || '0') + '_' + id; }
/** Returns the Users row for `id`, from cache when fresh, otherwise from the sheet (and caches it). */
function cachedUserById_(id) {
  var cache = CacheService.getScriptCache();
  var ver = null;
  try { ver = cache.get('usrv'); } catch (e) {}
  if (!ver) { bumpUserCacheVersion_(); try { ver = cache.get('usrv'); } catch (e) {} }
  var key = userCacheKey_(id, ver);
  try {
    var hit = cache.get(key);
    if (hit) return JSON.parse(hit);
  } catch (e) {}
  var u = findById_('Users', id);
  if (u) { try { cache.put(key, JSON.stringify(u), USER_CACHE_TTL); } catch (e) {} }
  return u;
}
/** O(1) lookup: first row whose `field` equals `value` (compared as text). keyFn lets a caller normalise (e.g. normReg_). */
function indexBy_(name, field, keyFn) {
  var ik = name + '|' + field + (keyFn ? '|n' : '');
  if (!__idx[ik]) {
    var m = Object.create(null);
    readTable_(name).forEach(function (r) { var v = keyFn ? keyFn(r[field]) : String(r[field]); if (!(v in m)) m[v] = r; });
    __idx[ik] = m;
  }
  return __idx[ik];
}
function studentByReg_(reg) { return indexBy_('Students', 'regNumber')[String(reg)] || null; }
function userByRegExact_(reg) { return indexBy_('Users', 'regNumber')[String(reg)] || null; }
function appendRow_(name, obj) {
  assertWritable_();
  return withScriptLock_(function () {
    if (REGNUM_KEYED_[name]) {
      if (!String(obj.regNumber || '').trim()) throw new Error('A registration number (or staff ID) is required to add a row to ' + name + '.');
      obj.id = String(obj.regNumber).trim();   // virtual: there is no id column in this tab
    }
    else if (ID_PREFIXES[name] && (!obj.id || UUID_RE.test(String(obj.id)))) obj.id = nextId_(name);
    var headers = sheetHeaders_(name), sheet = getSheet_(name);
    var lc = LINK_COLUMNS[name] || {};
    sheet.appendRow(headers.map(function (h) {
      if (lc[h] && urlsFromText_(obj[h]).length) return lc[h];   // label now; hyperlink set just below
      return obj[h] === undefined || obj[h] === null ? '' : cellSafe_(obj[h]);
    }));
    var newRow = sheet.getLastRow();
    headers.forEach(function (h, ci) { if (lc[h] && urlsFromText_(obj[h]).length) writeLinkCell_(sheet, newRow, ci, obj[h], lc[h]); });
    invalidateTable_(name);
    return obj;
  }, 30000);
}
function updateRowByField_(name, keyField, keyValue, patch) {
  assertWritable_();
  return withScriptLock_(function () {
    invalidateTable_(name);
    var rows = readTable_(name);
    var target = null;
    for (var i = 0; i < rows.length; i++) if (String(rows[i][keyField]) === String(keyValue)) { target = rows[i]; break; }
    if (!target) return false;
    var sheet = getSheet_(name), headers = sheetHeaders_(name), keyCol = headers.indexOf(keyField);
    if (keyCol < 0 && !(keyField === 'id' && REGNUM_KEYED_[name])) throw new Error('Column "' + keyField + '" is missing from ' + name + '.');
    writeRowPatch_(sheet, headers, target._row, patch);
    invalidateTable_(name);
    return true;
  }, 30000);
}
/** Reads only the last n data rows of a sheet (fast for the ever-growing log sheets). Rows carry _row like readTable_. */
function readTableTail_(name, n) {
  var sheet = getSheet_(name), last = sheet.getLastRow();
  if (last < 2) return [];
  var cols = Math.max(sheet.getLastColumn(), 1), headers = sheet.getRange(1, 1, 1, cols).getValues()[0];
  var start = Math.max(2, last - n + 1), vals = sheet.getRange(start, 1, last - start + 1, cols).getValues(), rows = [];
  vals.forEach(function (r, i) {
    if (r.join('').toString().trim() === '') return;
    var o = { _row: start + i };
    headers.forEach(function (h, c) { o[h] = sheetCellValue_(r[c]); });
    rows.push(o);
  });
  return rows;
}
/** Write a {field: value} patch into ONE physical sheet row (by row number),
 *  coalescing adjacent columns into single setValues calls. */
function writeRowPatch_(sheet, headers, rowNum, patch) {
  assertWritable_();
  var lc = LINK_COLUMNS[sheet.getName()] || {};
  var cols = [], linkCols = [];
  headers.forEach(function (h, ci) {
    if (!Object.prototype.hasOwnProperty.call(patch, h)) return;
    if (lc[h]) linkCols.push(ci); else cols.push(ci);
  });
  linkCols.forEach(function (ci) { writeLinkCell_(sheet, rowNum, ci, patch[headers[ci]], lc[headers[ci]]); });
  var run = null, runs = [];
  cols.forEach(function (ci) {
    if (run && ci === run.end + 1) run.end = ci; else { run = { start: ci, end: ci }; runs.push(run); }
  });
  runs.forEach(function (r) {
    var vals = [];
    for (var ci = r.start; ci <= r.end; ci++) { var v = patch[headers[ci]]; vals.push(v === null || v === undefined ? '' : cellSafe_(v)); }
    sheet.getRange(rowNum, r.start + 1, 1, vals.length).setValues([vals]);
  });
  return cols.length + linkCols.length;
}
function updateRow_(name, id, patch) { return updateRowByField_(name, 'id', id, patch); }
function deleteRow_(name, id) {
  assertWritable_();
  return withScriptLock_(function () {
    invalidateTable_(name);
    var row = findById_(name, id);
    if (!row) return false;
    getSheet_(name).deleteRow(row._row);
    invalidateTable_(name);
    return true;
  }, 30000);
}
function stripRow_(obj) { var c = {}; Object.keys(obj).forEach(function (k) { if (k !== '_row') c[k] = obj[k]; }); return c; }

/* ---- Audit ---- */
var __actor = null;   // the real Super Admin when the current request runs inside an impersonation or preview session
var __previewReadOnly = false;   // true while the current request runs inside a Super Admin read-only preview session
/** Every write made through an api_ function passes through appendRow_ / updateRow_ / removeWhere_ / deleteRow_,
 *  so guarding those four is enough to make a preview session truly read-only, without touching every api_ function. */
function assertWritable_() {
  if (__previewReadOnly) throw new Error('This is a read-only preview \u2014 no changes can be made here. Return to Super Admin to make changes.');
}
var IMPERSONATION_TTL = 3600;   // seconds
var PREVIEW_TTL = 1200;   // seconds — read-only preview sessions are shorter-lived than full impersonation
var AUDIT_RECORD_TABLES_ = { Sub: 'Submissions', Pnt: 'PresentationIntents', Req: 'Requests', Inq: 'Inquiries', Mtg: 'Meetings',
  Exm: 'Examiners', Act: 'Actions', Con: 'Concerns', Rev: 'Reviews', Cmt: 'SubComments', Chk: 'CheckIns', Msg: 'Messages', Ntf: 'Notifications' };
/** Which student does an audit entry concern? Returns the student's regNumber, or ''. */
function auditStudentReg_(actorUsername, target) {
  var asStudent = function (v) {
    var k = normReg_(v); if (!k) return '';
    var s = indexBy_('Students', 'regNumber', normReg_)[k];
    return s ? String(s.regNumber).trim() : '';
  };
  var t = String(target === undefined || target === null ? '' : target).trim(), hit = asStudent(t);
  if (hit) return hit;
  var m = /^([A-Z][a-z]{2})\d+$/.exec(t);
  if (m && AUDIT_RECORD_TABLES_[m[1]]) {
    var rec = findById_(AUDIT_RECORD_TABLES_[m[1]], t);
    if (rec && rec.regNumber) { hit = asStudent(rec.regNumber); if (hit) return hit; }
  }
  return asStudent(String(actorUsername || '').replace(/\s*\(SuperAdmin.*$/i, '').trim());
}
function logAudit_(actorId, actorUsername, action, target, detail) {
  var studentReg = '';
  try { studentReg = auditStudentReg_(actorUsername, target); } catch (e) {}
  if (__actor) {   // always record who is really behind an impersonated action
    detail = '[via SuperAdmin ' + __actor.regNumber + ' ' + (__actor.fullName || '') + '] ' + (detail || '');
    actorUsername = String(actorUsername) + ' (SuperAdmin ' + __actor.regNumber + ')';
  }
  try {
    appendRow_('AuditLog', { id: uuid_(), at: nowIso_(), actorId: actorId, actorUsername: actorUsername, action: action, target: target, detail: detail, studentReg: studentReg });
  } catch (e) { Logger.log('logAudit_ failed: ' + e); }
}

/* =========================== 4. AUTH =========================== */

var SESSION_EPOCH_TTL = 21600;

function mailSenderName_() {
  try { return PropertiesService.getScriptProperties().getProperty('SENDER_DISPLAY_NAME') || SENDER_DISPLAY_NAME; } catch (e) { return SENDER_DISPLAY_NAME; }
}
function mailEnquiriesAddress_() {
  try { return PropertiesService.getScriptProperties().getProperty('ENQUIRIES_EMAIL') || ENQUIRIES_EMAIL; } catch (e) { return ENQUIRIES_EMAIL; }
}
function noReplyBanner_() {
  return '<div style="max-width:640px;margin:0 auto;background:#14532d;color:#ffffff;padding:10px 16px;text-align:center;font-size:13px;font-weight:600">' +
    escHtml_(CFG.APP_NAME) + ' &middot; ' + escHtml_(CFG.APP_SUBTITLE) + '</div>';
}
/** The ONLY portal address ever put in an email (every message is sent through sendPortalMail_). Change it here if the domain moves. */
var PORTAL_LOGIN_URL_ = 'https://physics-pg.pages.dev/login/';
function mailFooterBlock_(contact, hideLogin) {
  var addr = (contact && contact.email) || mailEnquiriesAddress_(), who = contact && contact.label ? contact.label + ' at ' : '';
  return '<div style="max-width:640px;margin:0 auto;background:#f4f7f5;border:1px solid #dbe5df;border-top:none;padding:12px 16px;text-align:center">' +
    (hideLogin ? '' : '<p style="margin:0 0 6px;font-size:12.5px;color:#46584f">Portal login: <a href="' + PORTAL_LOGIN_URL_ + '" style="color:#14532d;font-weight:600;text-decoration:none">' + PORTAL_LOGIN_URL_ + '</a></p>') +
    '<p style="margin:0;font-size:12px;color:#46584f">This email was generated automatically. Replies go to ' + escHtml_(who) +
    '<a href="mailto:' + addr + '" style="color:#14532d;font-weight:600;text-decoration:none">' + addr + '</a>.</p>' +
    '<p style="margin:6px 0 0;font-size:11px;color:#7a8a82">' + escHtml_(DEPT_ADDRESS) + '</p>' +
    '</div>';
}
function buildBrandedHtml_(innerHtml, contact, hideLoginLink) {
  return '<div style="background:#eef2f0;margin:0;padding:0;font-family:Segoe UI,Arial,Helvetica,sans-serif;color:#1b2a26">' +
    noReplyBanner_() + '<div style="max-width:640px;margin:0 auto">' + (innerHtml || '') + '</div>' + mailFooterBlock_(contact, hideLoginLink || String(innerHtml || '').indexOf(PORTAL_LOGIN_URL_) !== -1) + '</div>';
}
function mailTextFooter_(contact) {
  return '\n\n—\nThis is an automated message from the Department of Physics. Replies go to ' + (contact && contact.label ? contact.label + ' at ' : '') + ((contact && contact.email) || mailEnquiriesAddress()) + '.';
}
function mailEnquiriesAddress() { return mailEnquiriesAddress_(); }
/* P3: email is slow (about 0.3-1 s each) and the script lock is global. While the lock is held, sendPortalMail_ only queues the message
   (and reports success); the queue is sent as soon as the lock is released. Mail whose delivery result matters to the caller
   (one-time passwords, reset codes) passes immediate:true and is still sent on the spot. */
var __mailQueue = [];
function sendPortalMail_(opts) {
  opts = opts || {};
  if (__lockDepth > 0 && !opts.immediate) { if (!opts.to) return false; __mailQueue.push(opts); return true; }
  return sendPortalMailNow_(opts);
}
function mailRecipientCount_(opts) {
  var n = 0;
  ['to', 'cc', 'bcc'].forEach(function (k) { if (opts && opts[k]) n += String(opts[k]).split(',').filter(function (x) { return String(x).trim(); }).length; });
  return Math.max(1, n);
}
/** Emails to an active PG Coordinator or HoD are suppressed for all notifications and broadcasts.
 *  Only account/security mail (credentials, lockouts, reset codes) opts in with securityMail: true. */
function oversightEmailSet_() {
  var blocked = {};
  try {
    filterWhere_('Users', function (u) { return (u.role === 'PG_Coordinator' || u.role === 'HoD') && toBool_(u.active); })
      .forEach(function (u) { var e = String(u.email || '').trim().toLowerCase(); if (EMAIL_RE.test(e)) blocked[e] = 1; });
  } catch (e) { Logger.log('oversightEmailSet_: ' + e); }
  return blocked;
}
/** Last line of defence: remove role addresses before ANY message reaches MailApp. Returns null when nothing is left. */
function stripOversightRecipients_(opts) {
  if (!opts || opts.securityMail) return opts;
  var blocked = oversightEmailSet_(), fields = { to: [], cc: [], bcc: [] }, changed = false;
  ['to', 'cc', 'bcc'].forEach(function (k) {
    if (!opts[k]) return;
    var all = String(opts[k]).split(',');
    for (var i = 0; i < all.length; i++) {
      var a = String(all[i]).trim(); if (!a) continue;
      if (blocked[a.toLowerCase()]) { changed = true; Logger.log('Suppressed role email (' + k + '): ' + a + ' — ' + (opts.subject || '')); }
      else fields[k].push(a);
    }
  });
  if (!changed) return opts;
  var out = { to: fields.to.join(','), cc: fields.cc.join(','), bcc: fields.bcc.join(',') };
  if (!out.to) {
    if (out.cc) { var c = out.cc.split(','); out.to = c.shift(); out.cc = c.join(','); }
    else if (out.bcc) { var b = out.bcc.split(','); out.to = b.shift(); out.bcc = b.join(','); }
  }
  ['subject', 'body', 'htmlBody', 'attachments', 'name', 'replyTo', 'from', 'noLoginLink', 'contactEmail', 'contactLabel', 'immediate'].forEach(function (k) {
    if (opts[k] !== undefined) out[k] = opts[k];
  });
  return out.to ? out : null;
}
/** Sends one announcement-style message to many people as BCC batches of 50, right now (never queued) and never past the daily quota.
 *  The visible To is the first recipient (no coordinator copy): every address in the list spends exactly one quota unit.
 *  Returns how many recipients were really handed to MailApp. Call it AFTER the script lock is released (see finishBulkMail_). */
function sendBcc_(list, subject, body, replyTo) {
  var blocked = oversightEmailSet_(), clean = [], seen = {};
  (list || []).forEach(function (a) {
    a = String(a || '').trim().toLowerCase();
    if (!a || blocked[a] || seen[a]) return;
    seen[a] = 1; clean.push(a);
  });
  var sent = 0, quota = Infinity;
  try { quota = MailApp.getRemainingDailyQuota(); } catch (qe) {}
  for (var i = 0; i < clean.length; i += 50) {
    var chunk = clean.slice(i, i + 50);
    if (quota < chunk.length) { Logger.log('Mail quota exhausted; ' + (clean.length - i) + ' recipient(s) not emailed: ' + subject); break; }
    if (quota < chunk.length) chunk = chunk.slice(0, quota);
    if (!chunk.length) break;
    var o = { to: chunk[0], subject: subject, body: body };
    if (chunk.length > 1) o.bcc = chunk.slice(1).join(',');
    if (replyTo) o.replyTo = replyTo;
    try {
      if (sendPortalMailNow_(o)) { sent += chunk.length; quota -= chunk.length; } else break;
    } catch (e) { Logger.log('bulk mail: ' + e); }
  }
  return sent;
}
/** For the locked bulk endpoints: they return {..., _mail: {list, subject, body}}; the wrapper sends after the lock is released and fills in the true count. */
function finishBulkMail_(res) {
  var job = res && res._mail; if (!job) return res;
  delete res._mail;
  res.emailAttempted = job.list.length;
  if (job.individual) { try { res.emailed = sendPortalMailNow_({ to: job.list[0], subject: job.subject, body: job.body, replyTo: job.replyTo || '' }) ? 1 : 0; } catch (e) { Logger.log('direct message mail: ' + e); res.emailed = 0; } }
  else res.emailed = job.list.length ? sendBcc_(job.list, job.subject, job.body, job.replyTo) : 0;
  return res;
}
function flushMailQueue_() {
  var q = __mailQueue; __mailQueue = [];
  q.forEach(function (o) { try { if (!sendPortalMailNow_(o)) Logger.log('queued mail to ' + o.to + ' was not sent: ' + o.subject); } catch (e) { Logger.log('queued mail to ' + o.to + ' failed: ' + e); } });
}
function sendPortalMailNow_(opts) {
  opts = stripOversightRecipients_(opts || {});
  if (!opts || !opts.to) return false;
  try { if (MailApp.getRemainingDailyQuota() < mailRecipientCount_(opts)) { Logger.log('Mail quota exhausted; not sent: ' + opts.subject); return false; } } catch (qe) {}   // the daily quota counts every to/cc/bcc address, not every message
  var text = String(opts.body || '');
  if (!opts.noLoginLink && text.indexOf(PORTAL_LOGIN_URL_) === -1) text += '\n\nPortal login: ' + PORTAL_LOGIN_URL_;   // every email carries the one official address, except those flagged noLoginLink
  var contact = opts.contactEmail ? { email: opts.contactEmail, label: opts.contactLabel || '' } : null;
  if (text.indexOf('automated message') === -1) text += mailTextFooter_(contact);
  var html = opts.htmlBody || '';
  if (html && html.indexOf('generated automatically') === -1) {
    html = buildBrandedHtml_('<div style="background:#ffffff;border:1px solid #dbe5df;border-top:none;padding:24px;font-size:14px;line-height:1.5">' + html + '</div>', contact, !!opts.noLoginLink);
  }
  var o = { to: opts.to, subject: opts.subject || CFG.APP_NAME, body: text };
  if (html) o.htmlBody = html;
  if (opts.attachments) o.attachments = opts.attachments;
  if (opts.bcc) o.bcc = opts.bcc;
  o.name = opts.name || mailSenderName_();
  var reply = opts.replyTo || (contact && contact.email) || mailEnquiriesAddress_();
  if (reply && EMAIL_RE.test(reply)) o.replyTo = reply;
  if (NOREPLY_FROM_ALIAS && EMAIL_RE.test(NOREPLY_FROM_ALIAS)) o.from = NOREPLY_FROM_ALIAS;
  MailApp.sendEmail(o);
  return true;
}

/** Roles that may be assigned as a student's Main / Co-supervisor and then act as one. A staff member can also hold
 *  HoD, PG Coordinator or Submission Inspector, so all four remain eligible to supervise. */
var SUPERVISOR_ROLES_ = ['Staff', 'PG_Coordinator', 'HoD', 'Submission_Inspector'];
var SUPERVISOR_ROLE_LABELS_ = ['Main Supervisor', 'Co-supervisor', 'Co-supervisor II'];   // generic fallback; use supRoleLabel_(stu, slot) wherever the student is known
/** Slot 0 = Main, 1 = first co-supervisor, 2 = second co-supervisor (PhD only). PhD students have "Co-supervisor I" and "Co-supervisor II"; everyone else just "Co-supervisor". */
function supRoleLabel_(stu, slot) {
  if (slot === 0) return 'Main Supervisor';
  if (slot === 1) return (stu && isPhd_(stu.programme)) ? 'Co-supervisor I' : 'Co-supervisor';
  return 'Co-supervisor II';
}
function canSupervise_(user) { return !!user && SUPERVISOR_ROLES_.indexOf(user.role) !== -1; }
/** Roles whose supervision is limited to students actually assigned to them; Coordinator and HoD keep their own oversight views. */
function assignedSupervisor_(user) { return !!user && (user.role === 'Staff' || user.role === 'Submission_Inspector'); }
/** The third supervisor slot is PhD-only: older/non-PhD rows with a value must never use it. */
function co2IdFor_(stu) { return stu && isPhd_(stu.programme) ? String(stu.coSupervisor2Id || '') : ''; }
/** All assigned supervisor IDs for a student, in approval order. */
function supervisorIdsFor_(stu) {
  if (!stu) return [];
  return [stu.mainSupervisorId || '', stu.coSupervisorId || '', co2IdFor_(stu)].filter(function (id, i, a) { return !!id && a.indexOf(id) === i; });
}
function supervisorRoleFor_(stu, staffId) {
  if (!stu || !staffId) return '';
  if (String(stu.mainSupervisorId) === String(staffId)) return supRoleLabel_(stu, 0);
  if (String(stu.coSupervisorId) === String(staffId)) return supRoleLabel_(stu, 1);
  if (String(co2IdFor_(stu)) === String(staffId)) return supRoleLabel_(stu, 2);
  return '';
}
/** True when the login supervises at least one student (always true for plain Staff, so their dashboard never disappears). */
function supervisesAny_(u) {
  if (!u || !canSupervise_(u)) return false;
  if (u.role === 'Staff') return true;
  try { return !!findWhere_('Students', function (s) { return supOf_(u, s); }); } catch (e) { return false; }
}
function publicUser_(u) {
  var out = { supervises: supervisesAny_(u), id: u.id, regNumber: u.regNumber, role: u.role, fullName: u.fullName, email: u.email, status: u.status, firstLogin: toBool_(u.firstLogin), emailPref: u.emailPref || 'instant', photoPrivate: passportPrivate_() };
  out.expiresAt = new Date(Date.now() + CFG.SESSION_TTL_SECONDS * 1000).toISOString();   // Phase 4: sliding session — the client warns 5 min before this
  return out;
}
function sessionEpoch_(userId) {
  var v = CacheService.getScriptCache().get('ue_' + userId);
  return v ? String(v) : '0';
}
function bumpSessionEpoch_(userId) {
  __ruMemo = null;
  try { CacheService.getScriptCache().put('ue_' + userId, String(new Date().getTime()), SESSION_EPOCH_TTL); } catch (e) {}
}
function isLoginLocked_(key) {
  var v = CacheService.getScriptCache().get('lck_' + key);
  return v !== null && parseInt(v, 10) >= CFG.LOGIN_MAX_FAILURES;
}
function recordLoginFailure_(key) {
  var k = 'lck_' + key;
  var n = parseInt(CacheService.getScriptCache().get(k) || '0', 10) + 1;
  CacheService.getScriptCache().put(k, String(n), CFG.LOGIN_LOCKOUT_SECONDS);
  if (n === CFG.LOGIN_MAX_FAILURES) notifyLockout_(key);   // X3: tell the account owner once per lockout
}
/** X3: emails the account owner when their account gets locked by repeated failed sign-ins (best effort). */
function notifyLockout_(key) {
  try {
    var u = findUserByReg_(key);
    if (!u || !EMAIL_RE.test(String(u.email || ''))) return;
    var mins = Math.round(CFG.LOGIN_LOCKOUT_SECONDS / 60);
    sendPortalMail_({ to: u.email, subject: 'Sign-in attempts locked — ' + u.regNumber, securityMail: true,
      body: 'There were ' + CFG.LOGIN_MAX_FAILURES + ' failed sign-in attempts on your portal account. It is locked for ' + mins + ' minutes. If this was not you, no action is needed. To unlock now, use "Forgot password" on the sign-in page and enter the emailed code.',
      htmlBody: '<p style="margin:0 0 12px">There were ' + CFG.LOGIN_MAX_FAILURES + ' failed sign-in attempts on your portal account. It is locked for ' + mins + ' minutes.</p><p style="margin:0;color:#66756f;font-size:13px">If this was not you, no action is needed. To unlock now, use <strong>Forgot password</strong> on the sign-in page and enter the emailed code.</p>' });
  } catch (e) { Logger.log('notifyLockout_: ' + e); }
}
function clearLoginFailures_(key) { CacheService.getScriptCache().remove('lck_' + key); }
/* P2: requireUser_ is called by api_bootstrap and again by every api_ function inside it. The first call validates the session
   (several cache reads); later calls with the same token in the same execution reuse the result. The memo is dropped whenever the
   Users table, a session epoch or a session is changed, so it can never outlive a password change, logout or role edit. */
var __ruMemo = null;
var SESSION_SLIDE_MIN_MS = 10 * 60 * 1000;   // the session TTL is renewed at most this often (it was renewed on every request)
function requireUser_(token) {
  if (__ruMemo && token && __ruMemo.token === token) { __actor = __ruMemo.actor; __previewReadOnly = __ruMemo.ro; return __ruMemo.user; }
  __ruMemo = null;
  __actor = null;
  if (!token) throw new Error('Please sign in to continue.');
  var raw = CacheService.getScriptCache().get('sess_' + token);
  if (!raw) throw new Error('Your session has expired. Please sign in again.');
  var sess = {};
  try { sess = JSON.parse(raw); } catch (e) { sess = { id: raw }; }
  var user = cachedUserById_(sess.id);
  if (!user || !toBool_(user.active)) throw new Error('Please sign in again.');
  if (sess.epoch && String(sess.epoch) !== String(sessionEpoch_(user.id))) throw new Error('Your session has expired. Please sign in again.');
  __actor = null;
  __previewReadOnly = false;
  if (sess.actorId) {   // impersonation or read-only preview session: the Super Admin behind it must still be valid
    var actor = cachedUserById_(sess.actorId);
    if (!actor || !toBool_(actor.active) || actor.role !== 'SuperAdmin' || (sess.actorEpoch && String(sess.actorEpoch) !== String(sessionEpoch_(actor.id)))) {
      CacheService.getScriptCache().remove('sess_' + token);
      throw new Error('Your session has expired. Please sign in again.');
    }
    __actor = actor;
    __previewReadOnly = !!sess.readOnly;
  }
  /* Phase 4 (sliding session): every validated request refreshes the session TTL, so an
     active user slides forward instead of holding a fixed 6 h from sign-in. The epoch check
     above still ends the session on a password change / temp-password issue. */
  try {
    var nowMs = Date.now();
    if (!sess.ts || nowMs - Number(sess.ts) > SESSION_SLIDE_MIN_MS) { sess.ts = nowMs; CacheService.getScriptCache().put('sess_' + token, JSON.stringify(sess), CFG.SESSION_TTL_SECONDS); }
  } catch (e) {}
  __ruMemo = { token: token, user: user, actor: __actor, ro: __previewReadOnly };
  return user;
}
/** Forces the session TTL to slide now (used by the "Stay signed in" heartbeat, which must not be throttled). */
function touchSession_(token) {
  try {
    var cache = CacheService.getScriptCache(), raw = cache.get('sess_' + token); if (!raw) return;
    var sess = {}; try { sess = JSON.parse(raw); } catch (e) { sess = { id: raw }; }
    sess.ts = Date.now(); cache.put('sess_' + token, JSON.stringify(sess), CFG.SESSION_TTL_SECONDS);
  } catch (e) {}
}
function hasRole_(user, roles) { if (!user) return false; return roles.indexOf(user.role) !== -1; }
function assertRole_(user, roles, message) { if (!hasRole_(user, roles)) throw new Error(message || 'You do not have permission to do that.'); }

/** IDs are matched ignoring case and stray spaces (students often type ua/pg2026/... in lower case). */
function normReg_(v) { return String(v === undefined || v === null ? '' : v).replace(/\s+/g, '').toUpperCase(); }
function findUserByReg_(reg) { var k = normReg_(reg); if (!k) return null; return indexBy_('Users', 'regNumber', normReg_)[k] || null; }

function api_login(regNumber, password) {
  if (!regNumber || !password) throw new Error('Enter your registration number or staff ID and password.');
  var key = normReg_(regNumber);
  if (isLoginLocked_(key)) throw new Error('Too many failed attempts. Try again in 15 minutes, or use "Forgot password" to unlock now with an emailed code.');
  var user = findUserByReg_(key);
  if (!user || !toBool_(user.active)) { recordLoginFailure_(key); throw new Error('Invalid registration number / staff ID or password.'); }
  if (!verifyPassword_(password, user.salt, user.passwordHash)) { recordLoginFailure_(key); throw new Error('Invalid registration number / staff ID or password.'); }
  /* Status is revealed only after the password is proved, so a stranger cannot probe which IDs are pending, rejected or active. */
  if (String(user.status) === 'Pending') throw new Error('Awaiting PG Coordinator approval. You cannot log in yet.');
  if (String(user.status) === 'Rejected') throw new Error('Your registration was rejected. Please contact the PG Coordinator.');
  if (String(user.status) !== 'Approved') throw new Error('This account cannot sign in yet. Please contact the PG Coordinator.');
  clearLoginFailures_(key);
  if (needsRehash_(user.passwordHash)) {   // upgrade an old single-round hash in place, at the next successful sign-in
    try { updateRow_('Users', user.id, { passwordHash: hashPassword_(password, user.salt) }); } catch (e) { Logger.log('rehash ' + user.regNumber + ': ' + e); }
  }
  var token = Utilities.getUuid();
  CacheService.getScriptCache().put('sess_' + token, JSON.stringify({ id: user.id, epoch: sessionEpoch_(user.id) }), CFG.SESSION_TTL_SECONDS);
  return { token: token, user: publicUser_(user) };
}
function api_logout(token) { __ruMemo = null; if (token) CacheService.getScriptCache().remove('sess_' + token); return true; }
function api_me(token) {
  var u = publicUser_(requireUser_(token));
  if (__actor) u.impersonator = { regNumber: __actor.regNumber, fullName: __actor.fullName };
  if (__previewReadOnly) u.previewReadOnly = true;
  return u;
}
/** Phase 4: sliding-session heartbeat — the client calls this from the "Stay signed in"
 *  action of the session-expiry toast; requireUser_ slides the TTL forward as a side effect. */
function api_heartbeat(token) {
  var u = requireUser_(token); touchSession_(token);
  return { ok: true, expiresAt: new Date(Date.now() + CFG.SESSION_TTL_SECONDS * 1000).toISOString() };
}

function api_changePassword(token, oldPassword, newPassword) {
  var user = requireUser_(token);
  if (__actor) throw new Error('Passwords cannot be changed while signed in as another user. Return to Super Admin first.');
  if (!verifyPassword_(oldPassword, user.salt, user.passwordHash)) throw new Error('Old password is incorrect.');
  assertStrongPassword_(newPassword, user.regNumber);
  var salt = makeSalt_();
  updateRow_('Users', user.id, { passwordHash: hashPassword_(newPassword, salt), salt: salt, firstLogin: false });
  bumpSessionEpoch_(user.id);
  logAudit_(user.id, user.regNumber, 'PASSWORD_CHANGE', user.id, 'Password changed');
  return true;
}

/* ---- Super Admin: sign in as any other user (full access, fully audited) ---- */
function api_listImpersonatable(token) {
  var admin = requireUser_(token);
  assertRole_(admin, ['SuperAdmin'], 'Super Admin only.');
  if (__actor) throw new Error('Return to Super Admin first.');
  var order = { PG_Coordinator: 0, HoD: 1, Staff: 2, Submission_Inspector: 3, Student: 4 };
  var list = readTable_('Users').filter(function (u) {
    return u.role !== 'SuperAdmin' && String(u.status) === 'Approved' && toBool_(u.active);
  }).map(function (u) { return { regNumber: u.regNumber, fullName: u.fullName || u.regNumber, role: u.role, email: u.email || '' }; });
  list.sort(function (a, b) { return ((order[a.role] === undefined ? 9 : order[a.role]) - (order[b.role] === undefined ? 9 : order[b.role])) || String(a.fullName).localeCompare(String(b.fullName)); });
  return list;
}
function api_impersonate(token, regNumber) {
  var admin = requireUser_(token);
  if (__actor) throw new Error('Return to Super Admin first.');
  assertRole_(admin, ['SuperAdmin'], 'Only a Super Admin can sign in as another user.');
  var target = findUserByReg_(regNumber);
  if (!target || !toBool_(target.active)) throw new Error('That user was not found or is not active.');
  if (target.role === 'SuperAdmin') throw new Error('You cannot sign in as another Super Admin.');
  if (String(target.status) !== 'Approved') throw new Error('That account is not approved yet.');
  var tok = Utilities.getUuid();
  CacheService.getScriptCache().put('sess_' + tok, JSON.stringify({
    id: target.id, epoch: sessionEpoch_(target.id), actorId: admin.id, actorEpoch: sessionEpoch_(admin.id)
  }), IMPERSONATION_TTL);
  logAudit_(admin.id, admin.regNumber, 'IMPERSONATE_START', target.regNumber, 'Signed in as ' + (target.fullName || '') + ' (' + target.role + ')');
  var u = publicUser_(target); u.firstLogin = false;
  return { token: tok, user: u, impersonator: { regNumber: admin.regNumber, fullName: admin.fullName }, expiresInSeconds: IMPERSONATION_TTL };
}
function api_stopImpersonating(token) {
  __ruMemo = null;
  if (!token) return true;
  var cache = CacheService.getScriptCache(), raw = cache.get('sess_' + token), sess = null;
  try { sess = raw ? JSON.parse(raw) : null; } catch (e) {}
  if (sess && sess.actorId) {
    cache.remove('sess_' + token);
    var admin = findById_('Users', sess.actorId), tgt = findById_('Users', sess.id);
    logAudit_(sess.actorId, admin ? admin.regNumber : '', sess.readOnly ? 'PREVIEW_END' : 'IMPERSONATE_END', tgt ? tgt.regNumber : String(sess.id), 'Returned to Super Admin');
  }
  return true;
}

/** ---- Super Admin: open a short, READ-ONLY preview of another account (e.g. to check how a dashboard looks while developing) ----
 *  No row in any sheet can be changed while a preview session is active: appendRow_/updateRow_/removeWhere_/deleteRow_ all refuse to
 *  write for it (see assertWritable_). It is logged as its own PREVIEW_START/PREVIEW_END action, kept separate from the IMPERSONATE_
 *  trail, and expires after PREVIEW_TTL seconds \u2014 it is still written to the Audit Log, by design, so admin access to a user's
 *  account is never untraceable, even when nothing was changed. */
function api_previewAsUser(token, regNumber) {
  var admin = requireUser_(token);
  assertRole_(admin, ['SuperAdmin'], 'Only a Super Admin can preview another account.');
  if (__actor) throw new Error('Return to Super Admin first.');
  var target = findUserByReg_(regNumber);
  if (!target || !toBool_(target.active)) throw new Error('That user was not found or is not active.');
  if (target.role === 'SuperAdmin') throw new Error('You cannot preview another Super Admin.');
  if (String(target.status) !== 'Approved') throw new Error('That account is not approved yet.');
  var tok = Utilities.getUuid();
  CacheService.getScriptCache().put('sess_' + tok, JSON.stringify({
    id: target.id, epoch: sessionEpoch_(target.id), actorId: admin.id, actorEpoch: sessionEpoch_(admin.id), readOnly: true
  }), PREVIEW_TTL);
  logAudit_(admin.id, admin.regNumber, 'PREVIEW_START', target.regNumber, 'Opened a read-only preview of ' + (target.fullName || '') + ' (' + target.role + ')');
  var u = publicUser_(target); u.firstLogin = false; u.previewReadOnly = true;
  return { token: tok, user: u, impersonator: { regNumber: admin.regNumber, fullName: admin.fullName }, expiresInSeconds: PREVIEW_TTL };
}
/* ---- Super Admin set-up: run from the Apps Script editor ----
 * There is deliberately no in-app way to create or repair a Super Admin. Three entry points share ONE core (saveSuperAdmin_):
 *   setupSuperAdmin()                       no arguments (works from the Run dropdown): creates SUPERADMIN_DEFAULT_ID_ if missing, otherwise repairs it
 *   createSuperAdmin(id, name, email, pw)   creates a login (or resets one); pass true as 5th argument to convert an existing non-Super-Admin ID
 *   repairSuperAdmin(id, pw, keepPassword)  repairs an existing login. With no pw a one-time password is generated and emailed;
 *                                           pass keepPassword = true to leave the current password untouched
 * Every run restores role / active / Approved status, clears any sign-in lockout, ends open sessions, and finishes with a self-test
 * that re-reads the row from the sheet and checks that the sign-in checks used by api_login would accept it. */
var SUPERADMIN_DEFAULT_ID_ = 'ACA8888';

function saveSuperAdmin_(opts) {
  var reg = normReg_(opts.reg || SUPERADMIN_DEFAULT_ID_);
  if (!reg) throw new Error('Provide a staff ID.');
  return withScriptLock_(function () {
    invalidateTable_('Users');   // always start from the sheet, never from a cached copy
    var existing = findUserByReg_(reg);
    if (opts.mustExist && !existing) throw new Error(reg + ' was not found in the Users sheet. Run setupSuperAdmin() or createSuperAdmin(\'' + reg + '\', \'Your Name\', \'you@example.com\', \'A-Strong-Passw0rd\') instead.');
    if (existing && existing.role !== 'SuperAdmin' && opts.forceConvert !== true && reg !== SUPERADMIN_DEFAULT_ID_) throw new Error(reg + ' already belongs to a ' + existing.role + '. Use a different ID, or pass true as the 5th argument to convert it to a Super Admin.');
    var name = String(opts.fullName || (existing && existing.fullName) || 'Super Admin').trim();
    var email = cleanEmail_(opts.email || (existing && existing.email) || '');
    if (!opts.mustExist && (name.length < 2 || !validateEmail_(email))) throw new Error('Provide a staff ID, full name and valid email.');
    var keep = opts.keepPassword === true && !!existing, supplied = String(opts.password || ''), tempPw = '', pw = '';
    var patch = { regNumber: reg, role: 'SuperAdmin', active: true, status: 'Approved', fullName: name, email: email };
    if (!keep) {
      if (supplied) { assertStrongPassword_(supplied, reg); pw = supplied; } else { tempPw = genTempPassword_(); pw = tempPw; }
      var salt = makeSalt_();
      patch.salt = salt; patch.passwordHash = hashPassword_(pw, salt); patch.firstLogin = true;
    }
    if (existing) { updateRow_('Users', existing.id, patch); bumpSessionEpoch_(existing.id); }
    else { patch.createdAt = nowIso_(); appendRow_('Users', patch); }
    clearLoginFailures_(reg);
    logAudit_('system', 'setup', existing ? 'REPAIR_SUPERADMIN' : 'CREATE_SUPERADMIN', reg, name);

    /* Self-test: the same checks api_login makes, against a fresh read of the sheet. */
    invalidateTable_('Users');
    var chk = findUserByReg_(reg), problems = [];
    if (!chk) problems.push('the row cannot be found by ID ' + reg);
    else {
      if (chk.role !== 'SuperAdmin') problems.push('role is "' + chk.role + '"');
      if (!toBool_(chk.active)) problems.push('active is off');
      if (String(chk.status) !== 'Approved') problems.push('status is "' + chk.status + '"');
      if (!keep && !verifyPassword_(pw, chk.salt, chk.passwordHash)) problems.push('the stored password hash does not match (check that the Users tab has passwordHash and salt columns and that no formula or format rule alters them)');
      if (isLoginLocked_(reg)) problems.push('the account is still locked out');
    }
    if (problems.length) throw new Error('Super Admin ' + reg + ' was written but the self-test failed: ' + problems.join('; ') + '.');

    var emailed = false;
    if (tempPw && validateEmail_(email)) {
      try { emailed = notifyStaffLogin_(email, name, reg, 'SuperAdmin', tempPw) === true; } catch (e) { Logger.log('Super Admin mail failed for ' + reg + ': ' + e); }
    }
    Logger.log('Super Admin ' + (existing ? 'repaired' : 'created') + ': ' + reg + '. Self-test passed. ' + (keep ? 'Password unchanged.' :
      (supplied ? 'Sign in with the password you supplied, then choose a new one when prompted.' :
        (emailed ? 'A one-time password was emailed to ' + email + '; sign in with it, then choose a new password.' : 'One-time password (not emailed): ' + tempPw + ' - sign in with it, then choose a new password.'))));
    return { ok: true, regNumber: reg, created: !existing, emailed: emailed, tempPassword: (tempPw && !emailed) ? tempPw : '' };
  }, 30000);
}
function createSuperAdmin(regNumber, fullName, email, password, forceConvert) {
  return saveSuperAdmin_({ reg: regNumber, fullName: fullName, email: email, password: password, forceConvert: forceConvert });
}
function repairSuperAdmin(regNumber, password, keepPassword, forceConvert) {
  return saveSuperAdmin_({ reg: regNumber, password: password, keepPassword: keepPassword, forceConvert: forceConvert, mustExist: true });
}
function setupSuperAdmin() {
  var reg = SUPERADMIN_DEFAULT_ID_;
  if (findUserByReg_(reg)) return repairSuperAdmin(reg);
  var email = '';
  try { email = cleanEmail_(Session.getActiveUser().getEmail() || ''); } catch (e) {}
  if (!validateEmail_(email)) email = cleanEmail_(mailEnquiriesAddress_());
  return createSuperAdmin(reg, 'Super Admin', email);
}

/* =========================== 5. SETUP / SEED =========================== */

function setUp() {
  var ss = getSpreadsheet_();
  Object.keys(HEADERS).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    var lastCol = Math.max(sheet.getLastColumn(), 0);
    if (lastCol === 0) {
      sheet.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]);
      sheet.getRange(1, 1, 1, HEADERS[name].length).setFontWeight('bold').setBackground('#14532d').setFontColor('#ffffff');
      sheet.setFrozenRows(1);
    } else {
      sheetHeaders_(name); // auto-append missing columns
    }
  });
  // Seed default config (the old shared default password is no longer used and is not written to the sheet)
  var cfgSheet = ss.getSheetByName('Config');
  if (cfgSheet.getLastRow() < 2) {
    cfgSheet.appendRow(['PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID, nowIso_()]);
    cfgSheet.appendRow(['ADMIN_EMAIL', ENQUIRIES_EMAIL, nowIso_()]);
  }
  try { ensureSettings_(); } catch (e) { Logger.log('ensureSettings_: ' + e); }
  Logger.log('setUp complete. Tabs: ' + Object.keys(HEADERS).join(', '));
}

/** Settings you can change in the Config tab (key | value). Missing ones are added with these defaults; existing values are never overwritten.
 *  LIMIT_MONTHS_* are PLACEHOLDER programme time limits \u2014 enter the real ones, then set TIME_LIMITS_ENABLED = yes. */
var NEW_SETTINGS = [
  ['SIMILARITY_LIMIT', '20'], ['REQUIRE_SIMILARITY', 'no'], ['EXAMINER_APPROVAL_REQUIRED', 'no'], ['PASSPORT_PRIVACY', 'private'],
  ['TIME_LIMITS_ENABLED', 'no'], ['LIMIT_MONTHS_MSc', '24'], ['LIMIT_MONTHS_MPhil', '36'], ['LIMIT_MONTHS_PhD', '60'], ['TIME_ALERT_MONTHS', '6'], ['ENDORSE_REMIND_DAYS', '3'], ['NUDGE_DAYS', '30'], ['EXAMINER_REMIND_DAYS', '7'], ['PUB_REQUIRED_PHD', '1'], ['PUB_REQUIRED_MSC', '0'], ['PUB_REQUIRE_VERIFIED', 'yes'], ['EXAMINER_DUE_SOON_DAYS', '3'],
  ['BLOCK_APPROVAL_ON_FORMAT', 'yes'], ['PROGRAMME_START_MONTH', '2026-11'], ['PROGRAMME_TIMEZONE', 'Africa/Lagos'], ['PROGRAMME_SEEDED', 'no'], ['SUPERVISOR_MAX_STUDENTS', '8'], ['FEEDBACK_DAYS', '7'], ['TEMPLATE_PROPOSAL_DEFENCE_FORM', ''], ['TEMPLATE_PROGRESS_PPTX', ''],
  ['LETTER_REF_PREFIX', 'UA/PHY/FPS'], ['LETTER_REF_SERIAL', '0'], ['LETTER_REF_PAD', '2'], ['LETTER_REF_RESET_YEARLY', 'no'], ['LETTER_REF_YEAR', ''],
  ['HOD_NAME', 'Dr. Medina Umar'], ['HOD_TITLE', 'Ag. HOD, Physics'], ['LETTER_LOGO_FILE_ID', '1LDjsF_70W2BpttMyLxfmltABCyUSPeHl'], ['LETTER_DEFAULT_TIME', '10.00 am'], ['LETTER_DEFAULT_VENUE', 'Physics Conference Room'],
  ['REGISTER_HOURLY_MAX', '20'], ['REGISTER_DAILY_MAX', '60'], ['ENQUIRY_HOURLY_MAX', '10'], ['ENQUIRY_DAILY_MAX', '30']
];
function ensureSettings_() {
  var sh = getSheet_('Config'), have = {}, added = [];
  readTable_('Config').forEach(function (r) { have[String(r.key)] = 1; });
  NEW_SETTINGS.forEach(function (kv) { if (!have[kv[0]]) { sh.appendRow([kv[0], kv[1], nowIso_()]); added.push(kv[0]); } });
  if (added.length) invalidateTable_('Config');
  return added;
}
function getSetting_(key, def) {
  var row = findWhere_('Config', function (r) { return String(r.key) === String(key); });
  return row ? String(row.value) : def;
}
function setSetting_(key, value) {
  var hit = findWhere_('Config', function (r) { return String(r.key) === String(key); });
  if (hit) updateRowByField_('Config', 'key', key, { value: String(value), updatedAt: nowIso_() });
  else appendRow_('Config', { key: String(key), value: String(value), updatedAt: nowIso_() });
  invalidateTable_('Config');
}

/* =========================== DRIVE FOLDERS (one per upload) =========================== */
/** Every kind of upload has its own Drive folder, created under the root folder (Config: PASSPORT_FOLDER_ID).
 *  The id of each folder is kept in the Config tab as FOLDER_<key>, so you can see them there, and you can point a row
 *  at a different folder by pasting its id. Run setupDriveFolders() ONCE from the editor (or use the sheet menu
 *  Postgraduate Journey -> Create Drive folders) to create them all; it is safe to run again.
 *  types = submission document types that go in the folder; examiners = examiner-report types.
 *  Existing files are never moved: they stay where they are and keep working. Only new uploads use the new folders.
 *  A folder that is missing or trashed is recreated automatically; if that is impossible the upload falls back to the root folder. */
var DRIVE_FOLDER_PLAN_ = [
  /* Registration */
  { key: 'PASSPORTS', name: 'Passport Photographs' },
  { key: 'ADMISSION_LETTERS', name: 'Admission Letters' },
  /* Journey documents live inside "Submissions", numbered in the order a student meets them */
  { key: 'SUBMISSIONS', name: 'Submissions' },
  { key: 'RESEARCH_PROPOSALS', parent: 'SUBMISSIONS', name: '01 Research Proposals', types: ['Research Proposal'] },
  { key: 'PROPOSAL_DEFENCE_FORMS', parent: 'SUBMISSIONS', name: '02 Proposal Defence Forms', types: ['Signed Proposal Defence Form'] },
  { key: 'PROPOSAL_DEFENCE_PRESENTATIONS', parent: 'SUBMISSIONS', name: '03 Proposal Defence Presentations', types: ['Proposal Defence Presentation (PPTX)'] },
  { key: 'PROGRESS_REPORTS', parent: 'SUBMISSIONS', name: '04 Progress Reports', types: ['Progress Report'] },
  { key: 'PROGRESS_PRESENTATIONS', parent: 'SUBMISSIONS', name: '05 Progress Presentations', types: ['Progress Presentation (PPTX)'] },
  { key: 'INTERNAL_EXAMINER_REPORTS', parent: 'SUBMISSIONS', name: '06 Internal Examiner Reports', examiners: ['Internal'] },
  { key: 'INTERNAL_RESPONSES', parent: 'SUBMISSIONS', name: '07 Responses to Internal Examiner', types: ['Comment-by-Comment Response (Internal Examiner)'] },
  { key: 'INTERNAL_CLEAN_COPIES', parent: 'SUBMISSIONS', name: '08 Corrected Clean Copies (Internal)', types: ['Corrected Clean Copy (Internal Examiner)'] },
  { key: 'SECOND_PROGRESS_REPORTS', parent: 'SUBMISSIONS', name: '09 Second Progress Reports (PhD)', types: ['Progress Report (Second Internal)'] },
  { key: 'SECOND_PROGRESS_PRESENTATIONS', parent: 'SUBMISSIONS', name: '10 Second Progress Presentations (PhD)', types: ['Progress Presentation (PPTX) (Second Internal)'] },
  { key: 'SECOND_INTERNAL_EXAMINER_REPORTS', parent: 'SUBMISSIONS', name: '11 Second Internal Examiner Reports (PhD)', examiners: ['Internal (Second)'] },
  { key: 'SECOND_INTERNAL_RESPONSES', parent: 'SUBMISSIONS', name: '12 Responses to Second Internal Examiner (PhD)', types: ['Comment-by-Comment Response (Internal Examiner) (Second Internal)'] },
  { key: 'SECOND_INTERNAL_CLEAN_COPIES', parent: 'SUBMISSIONS', name: '13 Corrected Clean Copies (Second Internal)', types: ['Corrected Clean Copy (Internal Examiner) (Second Internal)'] },
  { key: 'FEE_RECEIPTS', parent: 'SUBMISSIONS', name: '14 School Fees Receipts', types: ['Receipt of Fees'] },
  { key: 'EXAM_FEE_RECEIPTS', parent: 'SUBMISSIONS', name: '15 Examination Fee Receipts', types: ['Evidence of Payment for Examination'] },
  { key: 'PLAGIARISM_CERTIFICATES', parent: 'SUBMISSIONS', name: '16 Plagiarism Certificates', types: ['Plagiarism Certificate'] },
  { key: 'FINAL_THESES', parent: 'SUBMISSIONS', name: '17 Final Theses and Dissertations', types: ['Final Thesis/Dissertation'] },
  { key: 'EXTERNAL_EXAMINER_REPORTS', parent: 'SUBMISSIONS', name: '18 External Examiner Reports', examiners: ['External'] },
  { key: 'EXTERNAL_RESPONSES', parent: 'SUBMISSIONS', name: '19 Responses to External Examiner', types: ['Comment-by-Comment Response (External Examiner)'] },
  { key: 'FINAL_CORRECTIONS', parent: 'SUBMISSIONS', name: '20 Final Corrections', types: ['Final Correction'] },
  { key: 'OTHER_DOCUMENTS', parent: 'SUBMISSIONS', name: '99 Other Documents', types: [] },   // any type not listed above
  /* Messages, inquiries and letters */
  { key: 'ATTACHMENTS', name: 'Attachments' },
  { key: 'EXAM_NOTICES', name: 'Examination Notices' },
  /* Nightly spreadsheet copies (not an upload, but its id is kept in Config with the rest) */
  { key: 'BACKUPS', name: 'Backups' }
];
var DRIVE_FOLDER_BY_KEY_ = (function () { var m = {}; DRIVE_FOLDER_PLAN_.forEach(function (f) { m[f.key] = f; }); return m; })();
function driveRootFolder_() { return DriveApp.getFolderById(getSetting_('PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID)); }

/** The Drive folder for a plan key: the id in Config if it still works, else find (by name) or create it and remember the id. */
function driveFolder_(key) {
  var item = DRIVE_FOLDER_BY_KEY_[key];
  if (!item) throw new Error('Unknown Drive folder key: ' + key);
  var cfgKey = 'FOLDER_' + key, id = getSetting_(cfgKey, '');
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; }
    catch (e) { Logger.log('driveFolder_ ' + key + ': configured folder not usable (' + e + '); recreating.'); }
  }
  var parent = item.parent ? driveFolder_(item.parent) : driveRootFolder_();
  var it = parent.getFoldersByName(item.name), found = null;
  while (it.hasNext()) { var c = it.next(); if (!c.isTrashed()) { found = c; break; } }
  var folder = found || parent.createFolder(item.name);
  try { setSetting_(cfgKey, folder.getId()); } catch (e) { Logger.log('driveFolder_ could not record ' + cfgKey + ': ' + e); }
  return folder;
}
/** Never let a missing folder stop an upload: use the folder, else the root. */
function driveFolderOrRoot_(key) {
  try { return driveFolder_(key); }
  catch (e) { Logger.log('driveFolderOrRoot_ ' + key + ' -> root folder: ' + e); return driveRootFolder_(); }
}
/** Folder key for a submission document type (student upload) or an examiner type ('Internal', 'Internal (Second)', 'External'). */
function driveKeyForUpload_(type, examinerType) {
  var t = String(type || ''), x = String(examinerType || ''), hit = '';
  DRIVE_FOLDER_PLAN_.forEach(function (f) {
    if (hit) return;
    if (t && f.types && f.types.indexOf(t) !== -1) hit = f.key;
    else if (x && f.examiners && f.examiners.indexOf(x) !== -1) hit = f.key;
  });
  return hit || 'OTHER_DOCUMENTS';
}
/** RUN ONCE from the Apps Script editor: creates every upload folder under the root folder and writes each id to the
 *  Config tab (FOLDER_<name>). Existing folders with the same name are reused, ids you already set in Config are kept. */
function setupDriveFolders() {
  var made = [], reused = [], failed = [];
  DRIVE_FOLDER_PLAN_.forEach(function (item) {
    try {
      var before = getSetting_('FOLDER_' + item.key, '');
      var parent = item.parent ? driveFolder_(item.parent) : driveRootFolder_();
      var had = false, it = parent.getFoldersByName(item.name); while (it.hasNext()) { if (!it.next().isTrashed()) { had = true; break; } }
      var f = driveFolder_(item.key);
      (before || had ? reused : made).push((item.parent ? DRIVE_FOLDER_BY_KEY_[item.parent].name + ' / ' : '') + f.getName());
    } catch (e) { failed.push(item.name + ': ' + e); }
  });
  invalidateTable_('Config');
  var msg = 'setupDriveFolders: ' + made.length + ' created, ' + reused.length + ' already existed, ' + failed.length + ' failed.\n' +
    (made.length ? 'Created: ' + made.join('; ') + '\n' : '') + (failed.length ? 'FAILED: ' + failed.join(' | ') + '\n' : '') +
    'The ids are in the Config tab (rows FOLDER_...). New uploads now go to these folders; existing files stay where they are.';
  Logger.log(msg);
  return { created: made, existing: reused, failed: failed };
}

/** The planned folder for a key if it exists and is usable, else null. Never creates anything. */
function driveFolderIfExists_(key) {
  var id = getSetting_('FOLDER_' + key, '');
  if (!id) return null;
  try { var f = DriveApp.getFolderById(id); return f.isTrashed() ? null : f; } catch (e) { return null; }
}
function driveFolderIsEmpty_(f) { return !f.getFiles().hasNext() && !f.getFolders().hasNext(); }
/** Compares Drive with DRIVE_FOLDER_PLAN_. Looks at the root folder and at "Submissions" (where the numbered folders live):
 *    ok         folders recorded in Config (these are the ones the portal uses, whatever they are called)
 *    missing    planned folders not found (run setupDriveFolders)
 *    duplicates a second folder with a planned name that Config does not use
 *    strays     folders the plan does not know about
 *    loose      files sitting directly in the root or in "Submissions" instead of a proper folder (reported, never moved)
 *  With apply=true, duplicates and strays are moved to the Drive trash ONLY IF EMPTY and not named in Config (restorable
 *  for 30 days). A folder holding anything is never touched, only reported. */
function reviewDriveFolders_(apply) {
  var rep = { ok: 0, missing: [], unrecorded: [], duplicates: [], strays: [], loose: [], trashed: [], kept: [] };
  var inConfig = {};                                         // exact ids the portal is configured to use: the root and every FOLDER_ row
  inConfig[String(getSetting_('PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID))] = 1;
  DRIVE_FOLDER_PLAN_.forEach(function (item) { var cid = getSetting_('FOLDER_' + item.key, ''); if (cid) inConfig[String(cid)] = 1; });
  var root = driveRootFolder_(), subs = driveFolderIfExists_('SUBMISSIONS');
  DRIVE_FOLDER_PLAN_.forEach(function (item) { if (!driveFolderIfExists_(item.key)) rep.missing.push(item.name); });
  var scan = function (parentKey, parent, label) {
    var planned = {}; DRIVE_FOLDER_PLAN_.forEach(function (f) { if ((f.parent || '') === parentKey) planned[f.name] = f; });
    var it = parent.getFolders();
    while (it.hasNext()) {
      var f = it.next(), id = f.getId(), nm = f.getName(), item = planned[nm];
      if (f.isTrashed()) continue;
      if (inConfig[id]) { rep.ok++; continue; }
      if (item && !getSetting_('FOLDER_' + item.key, '')) { rep.unrecorded.push(label + nm); continue; }   // right name, id not in Config yet
      var tag = label + nm, empty = driveFolderIsEmpty_(f);
      (item ? rep.duplicates : rep.strays).push(tag + (empty ? ' (empty)' : ' (HAS CONTENT)'));
      if (empty) { if (apply) { try { f.setTrashed(true); rep.trashed.push(tag); } catch (e) { rep.kept.push(tag + ': ' + e); } } }
      else rep.kept.push(tag);
    }
    var fl = parent.getFiles(), n = 0;
    while (fl.hasNext() && n < 25) { rep.loose.push(label + fl.next().getName()); n++; }
  };
  scan('', root, '');
  if (subs) scan('SUBMISSIONS', subs, 'Submissions / ');
  rep.summary = 'Drive folders: ' + rep.ok + ' in use, ' + rep.missing.length + ' missing, ' + rep.duplicates.length + ' duplicate(s), ' + rep.strays.length + ' stray folder(s), ' +
    rep.loose.length + ' loose file(s)' + (apply ? '; ' + rep.trashed.length + ' empty folder(s) moved to trash.' : '.');
  Logger.log(rep.summary + '\n' +
    (rep.missing.length ? 'MISSING (run setupDriveFolders): ' + rep.missing.join('; ') + '\n' : '') +
    (rep.unrecorded.length ? 'Not yet recorded in Config (run setupDriveFolders): ' + rep.unrecorded.join('; ') + '\n' : '') +
    (rep.duplicates.length ? 'Duplicates: ' + rep.duplicates.join('; ') + '\n' : '') + (rep.strays.length ? 'Strays: ' + rep.strays.join('; ') + '\n' : '') +
    (rep.loose.length ? 'Loose files (not moved): ' + rep.loose.join('; ') + '\n' : '') + (rep.kept.length ? 'Left alone: ' + rep.kept.join('; ') : ''));
  return rep;
}
/** Read-only: reports what is out of place. Changes nothing. */
function checkDriveFolders() { return reviewDriveFolders_(false); }
/** Tidy-up. Default is a DRY RUN (nothing changes); run tidyDriveFolders(false) to move EMPTY duplicate/stray folders to the trash. */
function tidyDriveFolders(dryRun) { return reviewDriveFolders_(dryRun === false); }

/* =========================== 6. PUBLIC REGISTRATION =========================== */

var REG_RE_1 = /^UA\/pg20\d{2}\/\d{6}$/;
var REG_RE_2 = /^\d{2}\/\d{3}[A-Z]{3,4}\/\d{3,4}$/;
/** Older numbers: programme/faculty/number (Phd/sci/16586006) and the plain 9-10 digit matric number (1750806006). Case-insensitive. */
var REG_RE_3 = /^(PHD|MSC|MPHIL)\/[A-Z]{2,6}\/\d{5,10}$/i;
var REG_RE_4 = /^\d{9,10}$/;

/** Tidy a typed registration number: strip all whitespace and, for the NN/NNNLLLL/NNN form (e.g. 25/408PHYX/040),
 *  force every letter to UPPER case. Other formats (UA/pg2026/..., Phd/sci/...) keep the case they were typed in. */
function cleanRegInput_(reg) {
  var r = String(reg === undefined || reg === null ? '' : reg).replace(/\s+/g, '');
  return /^\d{2}\/\d{3}[A-Za-z]{3,4}\/\d{3,4}$/.test(r) ? r.toUpperCase() : r;
}
/** In the NN/NNNLLLL/NNN form the first two digits are the admission year (25 -> 2025); a year in the future is refused. */
function regYearOk_(reg) {
  var m = /^(\d{2})\/\d{3}[A-Z]{3,4}\/\d{3,4}$/.exec(String(reg || ''));
  return !m || parseInt(m[1], 10) <= (new Date().getFullYear() % 100);
}
function validateRegNumber_(reg) { return (REG_RE_1.test(reg) || REG_RE_2.test(reg) || REG_RE_3.test(reg) || REG_RE_4.test(reg)) && regYearOk_(reg); }
/** Academic year from the registration / admission number:
 *    UA/pg2026/003531  -> 2026  (the four digits after "pg")
 *    26/408PHYX/040    -> 2026  (the first two digits, read as 20xx)
 *    Phd/sci/16586006  -> 2016, 1750806006 -> 2017  (first two digits of the number part)
 *  Returns null when the number matches neither pattern. */
function academicYearFromReg_(reg) {
  var r = String(reg || '').trim().replace(/\s+/g, ''), m;
  if ((m = r.match(/^UA\/pg(\d{4})\//i))) return parseInt(m[1], 10);
  if ((m = r.match(/^(\d{2})\/\d{3}[A-Z]{3,4}\/\d{3,4}$/i))) return 2000 + parseInt(m[1], 10);
  // Older numbers: the first two digits of the number part are the admission year (Phd/sci/16586006 -> 2016, 1750806006 -> 2017).
  if ((m = r.match(/^(?:PHD|MSC|MPHIL)\/[A-Z]{2,6}\/(\d{2})\d{3,8}$/i)) || (m = r.match(/^(\d{2})\d{7,8}$/))) {
    var yy = parseInt(m[1], 10), now = new Date().getFullYear() % 100;
    return yy <= now ? 2000 + yy : null;
  }
  return null;
}
/** Academic session label: admission year 2024 -> "2024/2025". */
function sessionLabel_(year) { var y = parseInt(year, 10); return y ? y + '/' + (y + 1) : ''; }
function studentSession_(s) { return sessionLabel_(academicYearFromReg_(s.regNumber) || s.yearOfAdmission); }
/** Supervisor name with rank. Names that already start with a title (Prof., Dr., Engr. ...) are not given a second one. */
function supWithRank_(st) {
  if (!st) return '';
  var name = String(st.fullName || '').trim(), rank = String(st.rank || '').trim();
  if (!name) return '';
  if (/^(prof|professor|dr|engr|mr|mrs|ms|miss)\b\.?/i.test(name) || !rank) return name;
  return rank + ' ' + name;
}
/** Thesis/Dissertation title rules: entry opens at stage 6; once the PG Coordinator confirms it, it is locked until stage 11 (External Defence). */
var TITLE_OPEN_STAGE = '4 - Title Approval', TITLE_UNLOCK_STAGE = '12 - Thesis Submission';
function titleState_(s) {
  var idx = CFG.JOURNEY_STAGES.indexOf(String(s.currentStage || ''));
  var status = String(s.titleStatus || '') || (String(s.thesisTitle || '').trim() ? 'Pending' : '');
  var open = idx >= CFG.JOURNEY_STAGES.indexOf(TITLE_OPEN_STAGE);
  var locked = status === 'Confirmed' && idx < CFG.JOURNEY_STAGES.indexOf(TITLE_UNLOCK_STAGE);
  return { open: open, locked: locked, status: status };
}
/** RUN ONCE from the Apps Script editor: re-derives yearOfAdmission for every existing student from their registration number. */
function fixAcademicYears() {
  var n = 0, skipped = 0;
  readTable_('Students').forEach(function (st) {
    var y = academicYearFromReg_(st.regNumber);
    if (!y) { skipped++; return; }
    if (String(st.yearOfAdmission) !== String(y)) { updateRow_('Students', st.id, { yearOfAdmission: y, updatedAt: nowIso_() }); n++; }
  });
  Logger.log('fixAcademicYears: ' + n + ' updated, ' + skipped + ' skipped (unrecognised number format).');
}
/** Staff IDs: three uppercase letters "ACA" + 3 or 4 digits (e.g. ACA1234). */
var STAFF_ID_RE = /^ACA\d{3,4}$/;
function validateStaffId_(id) { return STAFF_ID_RE.test(String(id || '').trim().toUpperCase()); }
function validateEmail_(email) { var e = String(email || '').trim(); return e.length <= 254 && EMAIL_RE.test(e); }
function cleanEmail_(email) { return String(email || '').replace(/\s+/g, '').toLowerCase(); }
/** Nigerian mobile: returns 11-digit local format (08012345678) or null. Accepts +234 / 234 / missing leading 0. */
function validatePhone_(phone) {
  // Nigerian mobile: exactly 11 digits starting with 0 (08123456789). The country-code forms +234 8123 456 789,
  // 234 8123456789 and 00234... are accepted and stored in the 11-digit form. A number without the leading 0 is refused.
  var s = String(phone || '').replace(/[\s\-().]/g, '');
  if (/^(\+|00)?234/.test(s)) s = '0' + s.replace(/^(\+|00)?234/, '').replace(/^0/, '');
  return /^0[789][01]\d{8}$/.test(s) ? s : null;
}
function validateName_(name) { var s = String(name || '').trim(); return s.length >= 2 && /^[\p{L}\p{M}\s'\u2019\-]+$/u.test(s); }   // any letter or combining mark: Ad\u00e9ye\u0301m\u00ed, \u1ECCl\u00e1t\u00fanj\u00ed, M\u00fcller, Zo\u00eb
/** "jOHN  mary-jane o'brien" -> "John Mary-Jane O'Brien". */
function toTitleCase_(v) {
  return String(v === undefined || v === null ? '' : v).replace(/[\u2019\u2018`]/g, "'").replace(/\s+/g, ' ').trim()
    .toLowerCase().replace(/(^|[\s'\-])(\p{L})/gu, function (m, p, c) { return p + c.toUpperCase(); });
}

/** "o'brien  adeyemi" -> "O'BRIEN ADEYEMI". Surnames are always stored in UPPERCASE. */
function toUpperName_(v) {
  return String(v === undefined || v === null ? '' : v).replace(/[\u2019\u2018`]/g, "'").replace(/\s+/g, ' ').trim().toUpperCase();
}
var TITLE_SMALL_WORDS_ = ['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'via', 'vs', 'with'];

/* Acronyms and terms with a fixed spelling. Matching ignores case ("nacl", "Nacl" and "NACL" all become NaCl), and a
 * trailing s or 's is kept ("ngos" -> NGOs, "lga's" -> LGA's), so plurals need no entry of their own.
 * Left out on purpose, because they are also everyday words: IT, AIDS (handled by the HIV rule below), CAN, SON, NOUN, NUT, SEC,
 * PET, ART, ID, US, ATM, PIN, MAN. NIWA is not listed either (it is the test case for an unlisted acronym).
 * To add a term, add it to the right group; keep the spelling you want to see. */
var TITLE_TERMS_ = [].concat(
  // Nigerian government, regulators, security and public bodies
  ['FCT', 'FCTA', 'AMAC', 'LGA', 'FGN', 'NGO', 'NASS', 'INEC', 'NJC', 'EFCC', 'ICPC', 'CCB', 'CCT', 'NFIU', 'NDLEA', 'NAPTIP', 'NSCDC', 'NPF', 'NAF', 'DSS',
   'NIS', 'NCS', 'FRSC', 'FIRS', 'NIMC', 'NPC', 'NBS', 'CBN', 'NDIC', 'AMCON', 'NNPC', 'NLNG', 'NUPRC', 'NMDPRA', 'DPR', 'PTDF', 'NCDMB', 'NEPZA',
   'NSE', 'NGX', 'NCC', 'NBC', 'NTA', 'FRCN', 'NIPOST', 'NiMet', 'NAMA', 'FAAN', 'NCAA', 'NPA', 'NIMASA', 'NEMA', 'SEMA', 'NEMSA', 'NERC', 'NESREA',
   'NOSDRA', 'NIHSA', 'NDDC', 'NEDC', 'NSITF', 'PenCom', 'NHIS', 'NPHCDA', 'NCDC', 'NAFDAC', 'NITDA', 'NASRDA', 'NASENI', 'NABDA', 'NAERLS', 'NIFOR',
   'NIRSAL', 'SMEDAN', 'NEXIM', 'BOI', 'CAC', 'NIPC', 'NESG', 'NEITI', 'NSIA', 'CISLAC', 'SERAP', 'APC', 'PDP', 'NYSC'],
  // Nigerian education, professional bodies, unions and universities
  ['NUC', 'NBTE', 'NCCE', 'JAMB', 'WAEC', 'NECO', 'NABTEB', 'UTME', 'SSCE', 'TETFund', 'TRCN', 'COREN', 'ICAN', 'ANAN', 'NMA', 'NARD', 'JOHESU', 'MDCN',
   'NMCN', 'PCN', 'NBA', 'NUJ', 'NLC', 'TUC', 'ASUU', 'ASUP', 'SSANU', 'NASU', 'COEASU', 'NANS', 'NUPENG', 'PENGASSAN',
   'ABU', 'UI', 'UNN', 'OAU', 'UNILAG', 'UNIABUJA', 'UNIBEN', 'UNILORIN', 'UNIJOS', 'UNIZIK', 'UNICAL', 'UNIPORT', 'UNIMAID', 'UNIUYO', 'UNIOSUN', 'LASU',
   'FUTA', 'FUTMINNA', 'FUOYE', 'FUTO', 'BUK', 'NDA', 'AFIT'],
  // UN agencies and international bodies
  ['UN', 'UNICEF', 'UNESCO', 'UNDP', 'UNEP', 'UNHCR', 'UNFPA', 'UNAIDS', 'UNODC', 'UNIDO', 'UNCTAD', 'OCHA', 'UNOCHA', 'UNRWA', 'UNOPS', 'UNWTO', 'UNFCCC',
   'UNCCD', 'UNDRR', 'UNITAR', 'UNU', 'WHO', 'FAO', 'ILO', 'IMO', 'ITU', 'IAEA', 'ICAO', 'IFAD', 'IMF', 'WFP', 'WIPO', 'WMO', 'UPU', 'WTO', 'OECD', 'OPEC',
   'IFC', 'MIGA', 'AfDB', 'IPCC', 'IUCN', 'WWF', 'IOM', 'ICRC', 'IFRC', 'MSF', 'USAID', 'FCDO', 'JICA', 'GIZ', 'CDC', 'NIH', 'NASA', 'CERN', 'NSF',
   'ECOWAS', 'AU', 'NEPAD', 'SADC', 'EU', 'UK', 'USA', 'UAE', 'SDG', 'MDG'],
  // ICT, computing and AI
  ['AI', 'ML', 'DL', 'ICT', 'IoT', 'API', 'AR', 'VR', 'XR', 'GPS', 'GIS', 'GSM', 'LTE', 'SMS', 'USSD', 'LAN', 'WAN', 'VPN', 'IP', 'TCP', 'UDP', 'HTTP', 'HTTPS',
   'URL', 'HTML', 'CSS', 'SQL', 'XML', 'JSON', 'PDF', 'CPU', 'GPU', 'TPU', 'RAM', 'ROM', 'SSD', 'USB', 'LED', 'LCD', 'OLED', 'RFID', 'NFC', 'QR', 'ERP', 'CRM',
   'DBMS', 'SaaS', 'IaaS', 'PaaS', 'NLP', 'LLM', 'CNN', 'RNN', 'LSTM', 'SVM', 'KNN', 'PCA', 'GPT', 'ChatGPT', 'UAV', 'SCADA', 'PLC', 'FPGA', 'MATLAB',
   'SPSS', 'PHP', 'iOS', 'macOS', 'WiFi', 'PC', 'OS', 'CAD', 'MIS', 'DSP', 'BVN', 'NIN', 'OTP', 'SIM', 'UX', 'AWS', 'TV'],
  // Health and life sciences
  ['HIV', 'DNA', 'RNA', 'mRNA', 'tRNA', 'rRNA', 'cDNA', 'PCR', 'qPCR', 'ELISA', 'TB', 'HBV', 'HCV', 'HPV', 'STI', 'ARV', 'PMTCT', 'COVID', 'SARS', 'CoV', 'MERS',
   'BMI', 'BP', 'ECG', 'EEG', 'EMG', 'MRI', 'CT', 'CD4', 'CD8', 'ICU', 'OPD', 'ANC', 'ORS', 'IVF', 'HDL', 'LDL', 'ATP', 'ADP', 'PTSD', 'ADHD', 'COPD', 'CVD',
   'UTI', 'NCD', 'PHC', 'ARI', 'MDR', 'XDR', 'GMO', 'HPLC'],
  // Chemistry, materials and environment
  ['pH', 'pKa', 'pOH', 'NPK', 'HCl', 'NaCl', 'NaOH', 'KOH', 'KCl', 'CaCl2', 'MgCl2', 'FeCl3', 'AlCl3', 'H2O', 'H2O2', 'H2S', 'H2SO4', 'H3PO4', 'HNO3', 'HF',
   'NH3', 'NH4OH', 'NH4Cl', 'NH4NO3', 'KNO3', 'NaNO3', 'K2SO4', 'Na2SO4', 'CuSO4', 'FeSO4', 'ZnSO4', 'MgSO4', 'AgNO3', 'BaSO4', 'CaCO3', 'Na2CO3', 'NaHCO3',
   'KMnO4', 'K2Cr2O7', 'CaO', 'MgO', 'ZnO', 'CuO', 'NiO', 'TiO2', 'SnO2', 'SiO2', 'Al2O3', 'Fe2O3', 'Fe3O4', 'Co3O4', 'CeO2', 'WO3', 'MoS2', 'WS2', 'ZnS',
   'CdS', 'CdSe', 'CdTe', 'PbS', 'GaN', 'GaAs', 'InP', 'ITO', 'FTO', 'AZO', 'CIGS', 'CZTS', 'CO2', 'CH4', 'N2O', 'NO2', 'NOx', 'SO2', 'SOx', 'O3', 'N2', 'H2',
   'O2', 'PM2.5', 'PM10', 'CFC', 'VOC', 'BOD', 'COD', 'TDS', 'TSS', 'PAH', 'PCB', 'DDT', 'LPG', 'CNG', 'PMS', 'UV', 'IR', 'XRD', 'SEM', 'TEM', 'EDX', 'EDS',
   'FTIR', 'XPS', 'AFM', 'NMR', 'EPR', 'ESR', 'XRF', 'AAS', 'BET', 'TGA', 'DSC', 'DTA', 'DFT', 'PV', 'AC', 'DC', 'RF', 'EMF', '1D', '2D', '3D'],
  // Degrees and qualifications
  ['PhD', 'MSc', 'MPhil', 'BSc', 'BEng', 'MEng', 'MEd', 'MBBS', 'MBA', 'HND', 'OND', 'NCE', 'PGD']
);
/* Terms that are also ordinary words or element symbols (who, led, ram, Au, Eu, Tb ...): they take their listed spelling only when typed in capitals. */
var TITLE_CAPS_ONLY_ = ['who', 'led', 'ram', 'firs', 'wan', 'cad', 'ml', 'dl', 'au', 'ir', 'ar', 'hf', 'tb', 'eu', 'os'];
var TITLE_TERM_MAP_ = Object.create(null), TITLE_CAPS_ONLY_MAP_ = Object.create(null), TITLE_SMALL_MAP_ = Object.create(null);
TITLE_TERMS_.forEach(function (t) { TITLE_TERM_MAP_[t.toLowerCase()] = t; });
TITLE_CAPS_ONLY_.forEach(function (t) { TITLE_CAPS_ONLY_MAP_[t] = 1; });
TITLE_SMALL_WORDS_.forEach(function (t) { TITLE_SMALL_MAP_[t] = 1; });

/** Two or more letters, none of them lower case (NSCDC, AND). */
function titleIsCapsWord_(s) { var l = String(s).replace(/[^A-Za-z]/g, ''); return l.length >= 2 && l === l.toUpperCase(); }

/** The listed spelling of a word (stem + optional plural s), or '' when it is not a listed term or is an everyday word typed in lower case. */
function titleTerm_(seg) {
  var low = seg.toLowerCase(), base, hit;
  if (low in TITLE_TERM_MAP_) return (low in TITLE_CAPS_ONLY_MAP_ && !titleIsCapsWord_(seg)) ? '' : TITLE_TERM_MAP_[low];
  if (low.length > 2 && low.charAt(low.length - 1) === 's') {
    base = low.slice(0, -1);
    if (base in TITLE_TERM_MAP_ && !(base in TITLE_CAPS_ONLY_MAP_ && !titleIsCapsWord_(seg.slice(0, -1)))) return TITLE_TERM_MAP_[base] + 's';
  }
  return '';
}

/** True when the whole title is typed in capitals. Formulas (anything with a digit) and listed terms such as NaCl, pH or PhD are ignored in that test. */
function titleIsAllCaps_(s) {
  var any = false, parts = String(s).split(/[\s\-\/&\u2013\u2014]+/), i, core;
  for (i = 0; i < parts.length; i++) {
    core = parts[i].replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+]+$/g, '').replace(/'s$/i, '');
    if (!/[A-Za-z]/.test(core) || /\d/.test(core) || titleTerm_(core)) continue;
    if (/[a-z]/.test(core)) return false;
    any = true;
  }
  return any;
}

/** One word (no spaces, hyphens, slashes or ampersands). ctx: allCaps, bracketed, single (the token is just this word), first, afterBreak, afterHiv. */
function titleSeg_(seg, ctx) {
  if (!/[A-Za-z0-9]/.test(seg)) return seg;
  var low = seg.toLowerCase(), poss = /'s$/i.test(seg) ? "'s" : '', stem = poss ? seg.slice(0, -2) : seg, hit, letters, single;
  if (/^\d+(?:st|nd|rd|th)$/.test(low)) return low;                         // 3rd, 21st
  if (low === 'aids' && ctx.afterHiv) return 'AIDS';                       // HIV/AIDS, HIV and AIDS (but not "teaching aids")
  hit = titleTerm_(stem); if (hit) return hit + poss;                       // the list wins over every other rule
  if (/\d/.test(seg) && /[A-Z]/.test(seg)) return seg;                      // CO2, H2O2, PM2.5, Fe3O4, Cu2+, B12, 5G
  if (ctx.bracketed && ctx.single && titleIsCapsWord_(stem)) return seg;    // (NSCDC), (XYZ)
  letters = stem.replace(/[^A-Za-z]/g, '');
  if (/[A-Z]/.test(letters.slice(1)) && /[a-z]/.test(letters)) return seg;  // NaCl, PhD, iPhone
  single = letters.length === 1 && /[A-Z]/.test(letters);
  if (!ctx.allCaps && (single || titleIsCapsWord_(stem)) && !(!single && ctx.single && TITLE_SMALL_MAP_[low])) return seg;   // typed in capitals on purpose (FCT, Vitamin A); a small word such as AND still goes lower case
  if (ctx.single && !ctx.first && !ctx.afterBreak && TITLE_SMALL_MAP_[low]) return low;
  return low.replace(/^([^a-z0-9]*)([a-z])/, function (m, p, ch) { return p + ch.toUpperCase(); });
}

/** What was typed while the cursor is still in the last word: only the basic rules, so a half-typed word such as "un" (university) is not turned into UN. */
function titleLight_(w, first, afterBreak) {
  var letters = w.replace(/[^A-Za-z]/g, ''), caps = (letters.match(/[A-Z]/g) || []).length, lw, core;
  if (caps >= 2 || (letters.length === 1 && caps === 1)) return w;
  lw = w.toLowerCase(); core = lw.replace(/^[^a-z]+|[^a-z]+$/g, '');
  if (!first && !afterBreak && TITLE_SMALL_MAP_[core]) return lw;
  return lw.replace(/(^[("'\[\u201C]*|[-\/])([a-z])/g, function (m, p, ch) { return p + ch.toUpperCase(); });
}

/** Title case for thesis and dissertation titles. */
function titleCaseCore_(s, live) {
  var allCaps = !live && titleIsAllCaps_(s), first = true, afterBreak = false, prev1 = '', prev2 = '';
  return s.replace(/\S+/g, function (w, off) {
    var out, m = /^([(\["'\u201C\u2018{]*)([\s\S]*?)([.,;:!?)\]}"'\u201D\u2019]*)$/.exec(w), lead = m[1], core = m[2], trail = m[3], parts, i, low1, hiv = false;
    if (live && off + w.length === s.length) out = titleLight_(w, first, afterBreak);          // word still being typed
    else if (!/[A-Za-z0-9]/.test(core)) out = w;
    else {
      parts = core.split(/([\-\/&\u2013\u2014])/);
      var bracketed = /[(\[]/.test(lead) && /[)\]]/.test(trail), single = parts.length === 1, hivBefore = prev1 === 'hiv' || ((prev1 === 'and' || prev1 === '&') && prev2 === 'hiv');
      for (i = 0; i < parts.length; i += 2) {
        low1 = parts[i].toLowerCase();
        parts[i] = titleSeg_(parts[i], { allCaps: allCaps, bracketed: bracketed, single: single, first: first, afterBreak: afterBreak, afterHiv: hivBefore || hiv });
        hiv = low1 === 'hiv';
      }
      out = lead + parts.join('') + trail;
    }
    prev2 = prev1; prev1 = core.toLowerCase();
    first = false; afterBreak = /[:?]$/.test(w);
    return out;
  });
}

/** Thesis / dissertation title case. Rules, in order of priority (see titleSeg_):
 *  listed acronyms and terms get their fixed spelling; ordinals (3rd) go lower case; any word with both a capital and a digit
 *  (CO2, Fe3O4, 5G) and any mixed-case word (NaCl, PhD, iPhone) stays as typed; a capitalised single word in brackets stays;
 *  in a normal title other all-caps words stay (FCT) except small words such as AND, which go lower case;
 *  a title typed entirely in capitals keeps only the list, digit words and bracketed words in capitals.
 *  Small connecting words stay lower case unless first or straight after a colon / question mark. */
function toTitleText_(v) {
  var s = String(v === undefined || v === null ? '' : v).replace(/[\u2019\u2018]/g, "'").replace(/\s+/g, ' ').trim();
  return titleCaseCore_(s, false);
}

/** Serialised wrapper: one writer at a time so read-check-write cannot interleave. */
function api_register_locked_(payload) {
  if (!payload) throw new Error('Missing form data.');
  if (payload.consent !== true) throw new Error('Please read and accept the Privacy Notice and Consent Form before submitting your registration.');
  var reg = cleanRegInput_(payload.regNumber);
  if (!validateRegNumber_(reg)) throw new Error('Invalid registration number. Use UA/pg2026/003531, 26/408PHYX/040 (capital letters; the first two digits are the admission year and cannot be in the future), Phd/sci/16586006 or 1750806006.');
  payload.surname = toUpperName_(payload.surname);
  payload.firstName = toTitleCase_(payload.firstName);
  payload.otherNames = toTitleCase_(payload.otherNames);
  if (payload.surname && !validateName_(payload.surname)) throw new Error('Surname must be at least 2 letters.');
  if (payload.firstName && !validateName_(payload.firstName)) throw new Error('First name must be at least 2 letters (letters, hyphen and apostrophe only).');
  if (payload.otherNames && !validateName_(payload.otherNames)) throw new Error('Other names may contain letters, spaces, hyphens and apostrophes only.');
  var email = cleanEmail_(payload.email);
  if (!validateEmail_(email)) throw new Error('Invalid email address. Use the form name@example.com.');
  var phone = payload.phoneNumber ? validatePhone_(payload.phoneNumber) : '';
  if (payload.phoneNumber && !phone) throw new Error('Invalid phone number. Use 11 digits starting with 0 (e.g. 08123456789), or the +234 form (e.g. +234 8123 456 789).');
  if (CFG.PROGRAMMES.indexOf(payload.programme) === -1) throw new Error('Invalid programme.');
  if (CFG.SPECIALISATIONS.indexOf(payload.specialisation) === -1) throw new Error('Invalid specialisation.');
  if (['Male', 'Female'].indexOf(payload.gender) === -1) throw new Error('Gender must be Male or Female.');
  var fd = resolveFacDep_(payload.faculty, payload.department);

  if (findUserByReg_(reg)) throw new Error('Registration number already registered.');
  if (findWhere_('Users', function (u) { return String(u.email || '').toLowerCase() === email; })) throw new Error('This email address is already used by another account. Use a different email, or contact the PG Coordinator if this is a mistake.');

  // Public and unauthenticated: every registration writes rows and sends two emails, so cap the volume before any of that happens.
  if (rateLimitHit_('reg_hour', capSetting_('REGISTER_HOURLY_MAX', 20), 3600) || dailyCapHit_('reg', capSetting_('REGISTER_DAILY_MAX', 60)))
    throw new Error('Registration is very busy right now. Please try again later, or contact the PG Coordinator.');

  var salt = makeSalt_();
  var now = nowIso_();
  var fullName = [payload.firstName, payload.otherNames, payload.surname].filter(Boolean).join(' ');

  appendRow_('Students', {
    regNumber: reg,
    surname: String(payload.surname || '').trim(),
    firstName: String(payload.firstName || '').trim(),
    otherNames: String(payload.otherNames || '').trim(),
    gender: payload.gender,
    phoneNumber: phone,
    email: email,
    faculty: fd.faculty,
    department: fd.department,
    programme: payload.programme,
    specialisation: payload.specialisation,
    passportFileId: '',
    passportUrl: '',
    admissionLetterUrl: '',
    mainSupervisorId: '',
    coSupervisorId: '',
    coSupervisor2Id: '',
    currentStage: START_STAGE_,
    yearOfAdmission: academicYearFromReg_(reg) || new Date().getFullYear(),
    createdAt: now,
    updatedAt: now
  });

  appendRow_('Users', {
    regNumber: reg,
    email: email,
    passwordHash: hashPassword_(genTempPassword_(), salt),   // placeholder nobody knows; a one-time password is emailed on approval
    salt: salt,
    role: 'Student',
    fullName: fullName || reg,
    firstLogin: true,
    active: true,
    status: 'Pending',
    createdAt: now
  });

  logAudit_('system', 'public', 'REGISTER', reg, 'New student: ' + (fullName || reg) + ' | NDPA consent accepted (privacy notice & consent form v2026-12-31) at ' + now + '; signed copy to be submitted physically');
  try {
    notifyRegistrationReceived_({
      regNumber: reg,
      firstName: String(payload.firstName || '').trim(),
      surname: String(payload.surname || '').trim(),
      otherNames: String(payload.otherNames || '').trim(),
      gender: payload.gender,
      phoneNumber: phone,
      email: email,
      faculty: fd.faculty,
      department: fd.department,
      programme: payload.programme,
      specialisation: payload.specialisation
    });
  } catch (mailErr) { Logger.log('Registration email failed for ' + reg + ': ' + (mailErr && mailErr.message ? mailErr.message : mailErr)); }
  return { ok: true, message: 'Registration submitted. Awaiting PG Coordinator approval. Please submit your signed Privacy Notice & Consent Form physically to the PG Coordinator.' };
}
function api_register(payload) { verifyTurnstile_(payload && payload.captchaToken); var a = arguments; return withScriptLock_(function () { return api_register_locked_.apply(null, a); }, 30000); }

/** Branded "registration received" email to the student (coordinator BCC'd). */
function notifyRegistrationReceived_(p) {
  if (!p.email || !EMAIL_RE.test(String(p.email))) return;
  var rows = [
    ['Registration number', p.regNumber],
    ['Name', p.firstName + ' ' + p.surname + (p.otherNames ? ' ' + p.otherNames : '')],
    ['Gender', p.gender],
    ['Phone', p.phoneNumber],
    ['Email', p.email],
    ['Faculty', p.faculty],
    ['Department', p.department],
    ['Programme', p.programme],
    ['Specialisation', p.specialisation]
  ];
  var greeting = [p.firstName, p.surname].filter(Boolean).join(' ') || 'Student';
  var text = [CFG.APP_NAME + ' — registration received', '', 'Dear ' + greeting + ',', '',
    'Your registration has been received and is awaiting approval by the PG Coordinator.', '']
    .concat(rows.map(function (r) { return r[0] + ': ' + (r[1] || '—'); }))
    .concat(['', 'Please also submit your signed Privacy Notice & Consent Form physically to the PG Coordinator.',
      'You will receive another email once your registration has been reviewed.',
      'You can also check your status on the Register page at any time.']).join('\n');
  var html = '<h2 style="color:#14532d;margin:0 0 4px;font-size:18px">' + escHtml_(CFG.APP_NAME) + '</h2>' +
    '<p style="color:#66756f;margin:0 0 16px;font-size:13px">Registration received</p>' +
    '<p style="margin:0 0 12px">Dear ' + escHtml_(greeting) + ', your registration has been received and is <strong>awaiting approval</strong> by the PG Coordinator.</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px">' +
    rows.map(function (r) {
      return '<tr><td style="padding:6px 8px;border:1px solid #e2e8e4;background:#f4f7f5;color:#14532d;white-space:nowrap"><strong>' + escHtml_(r[0]) + '</strong></td><td style="padding:6px 8px;border:1px solid #e2e8e4">' + escHtml_(String(r[1] || '—')) + '</td></tr>';
    }).join('') +
    '</table><p style="color:#66756f;font-size:13px;margin-top:12px">Please also submit your signed Privacy Notice &amp; Consent Form physically to the PG Coordinator. You will receive another email once your registration has been reviewed. You can also check your status on the Register page at any time.</p>';
  // Sent to the student alone (no BCC, no portal link): BCC'ing a third party and links to a free-hosting domain both raise the spam score.
  sendPortalMail_({ to: p.email, subject: 'Registration received — ' + p.regNumber, body: text, htmlBody: html, noLoginLink: true });
  noteOversight_('New registration awaiting approval — ' + p.regNumber,
    greeting + ' (' + p.regNumber + ', ' + p.programme + ') is awaiting approval on the Coordinator dashboard.');
}

/** Branded approve/reject decision email to the student. */
function notifyRegistrationDecision_(target, status, reason, tempPassword) {
  if (!target || !target.email || !EMAIL_RE.test(String(target.email))) return false;
  var approved = status === 'Approved';
  var name = String(target.fullName || target.regNumber);
  var head = approved ? 'Registration approved' : 'Registration not approved';
  var line1 = approved
    ? 'Your registration has been approved. You can now sign in with your registration number and the one-time password below.'
    : 'Your registration was not approved.';
  var rows = approved
    ? [['Registration number', target.regNumber], ['One-time password', tempPassword || '(use "Forgot password?" on the sign-in page)']]
    : [['Reason', String(reason || '').trim() || 'Not stated.']];
  var text = [CFG.APP_NAME + ' — ' + head, '', 'Dear ' + name + ',', '', line1, '']
    .concat(rows.map(function (r) { return r[0] + ': ' + r[1]; }))
    .concat(['', approved ? 'You will be asked to choose a new password at your first sign-in.' : 'For clarification, contact ' + mailEnquiriesAddress_() + '.']).join('\n');
  var html = '<h2 style="color:#14532d;margin:0 0 4px;font-size:18px">' + escHtml_(CFG.APP_NAME) + '</h2>' +
    '<p style="color:#66756f;margin:0 0 16px;font-size:13px">' + escHtml_(head) + '</p>' +
    '<p style="margin:0 0 10px">Dear ' + escHtml_(name) + ', ' + escHtml_(line1) + '</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px">' + rows.map(function (r, i) {
      return '<tr><td style="padding:6px 8px;border:1px solid #e2e8e4;background:#f4f7f5;color:#14532d;white-space:nowrap"><strong>' + escHtml_(r[0]) + '</strong></td><td style="padding:6px 8px;border:1px solid #e2e8e4' + (approved && i === 1 ? ';font-family:monospace' : '') + '">' + escHtml_(r[1]) + '</td></tr>';
    }).join('') + '</table>' +
    '<p style="color:#66756f;font-size:13px;margin-top:12px">' + (approved ? 'You will be asked to choose a new password at your first sign-in.' : 'For clarification, contact the PG Coordinator at ' + escHtml_(mailEnquiriesAddress_()) + '.') + '</p>';
  return sendPortalMail_({ to: target.email, subject: head + ' — ' + target.regNumber + ' (' + CFG.APP_NAME + ')', body: text, htmlBody: html, immediate: approved, securityMail: true });
}

/** Branded account-created email (coordinator added a student directly). */
function notifyStudentAccountCreated_(p) {
  if (!p.email || !EMAIL_RE.test(String(p.email))) return false;
  var name = String((p.firstName || '') + ' ' + (p.surname || '')).trim() || p.regNumber;
  var rows = [['Registration number', p.regNumber], ['Name', name], ['One-time password', p.password], ['Programme', p.programme || '—']];
  var text = [CFG.APP_NAME + ' — portal account created', '', 'Dear ' + name + ',', '',
    'An account has been created for you by the PG Coordinator. You can now sign in to the portal.', '',
    'Registration number: ' + p.regNumber,
    'One-time password: ' + p.password, '',
    'For your security you will be asked to choose a new password at first sign-in.', '',
    'Open the portal Login page to sign in.'].join('\n');
  var html = '<h2 style="color:#14532d;margin:0 0 4px;font-size:18px">' + escHtml_(CFG.APP_NAME) + '</h2>' +
    '<p style="color:#66756f;margin:0 0 16px;font-size:13px">Portal account created</p>' +
    '<p style="margin:0 0 12px">Dear ' + escHtml_(name) + ', an account has been created for you by the PG Coordinator. You can now sign in to the portal.</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px">' +
    rows.map(function (r, i) {
      return '<tr><td style="padding:6px 8px;border:1px solid #e2e8e4;background:#f4f7f5;color:#14532d;white-space:nowrap"><strong>' + escHtml_(r[0]) + '</strong></td><td style="padding:6px 8px;border:1px solid #e2e8e4' + (i === 2 ? ';font-family:monospace' : '') + '">' + escHtml_(String(r[1] || '—')) + '</td></tr>';
    }).join('') +
    '</table><p style="color:#66756f;font-size:13px;margin-top:12px">For your security you will be asked to choose a new password at first sign-in. Open the portal Login page to sign in.</p>';
  return sendPortalMail_({ to: p.email, subject: 'Portal account created — ' + p.regNumber + ' (' + CFG.APP_NAME + ')', body: text, htmlBody: html, immediate: true, securityMail: true });
}

/**
 * RUN THIS ONCE from the Apps Script editor (select "authorizeServices" in the
 * function dropdown -> Run) and accept every permission prompt. This grants the
 * script its Drive / Sheets / Mail / Cache scopes. Without it, the web app throws
 * "Exception: Access denied: DriveApp" when a registration tries to upload a photo.
 * After authorising, redeploy: Deploy -> Manage deployments -> Edit -> Version: New version.
 */
function authorizeServices() {
  var folderId = getSetting_('PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID);
  var folder = DriveApp.getFolderById(folderId);          // forces the Drive scope prompt
  var probe = folder.createFile('authorize-check.txt', 'ok');   // forces WRITE access
  try { probe.getSharingAccess(); }                       // forces READ of sharing metadata
  catch (e) { Logger.log('WARNING: the portal cannot read file sharing (' + e.message + '). Uploads still work, but access checks may be limited.'); }
  probe.setTrashed(true);
  getSpreadsheet_().getName();                            // Sheets scope
  MailApp.getRemainingDailyQuota();                       // Mail scope
  try {                                                   // External-request scope + Drive API (large uploads)
    var pr = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (pr.getResponseCode() !== 200) Logger.log('WARNING: Drive API check returned ' + pr.getResponseCode() + '. Enable the Drive API service (Services +) or uploads over 10 MB will fail.');
  } catch (e) { Logger.log('WARNING: UrlFetchApp not authorised: ' + e); }
  Logger.log('Authorised OK. Drive folder: ' + folder.getName() + '. Files stay private; the portal grants access per viewer. Now redeploy as a NEW VERSION.');
}

/**
 * RUN ONCE from the Apps Script editor to convert EXISTING rows: every raw URL in
 * Students.passportUrl / Submissions.driveFileUrls becomes a clickable "View passport" / "View file".
 * Safe to re-run (cells that are already links are skipped).
 */
function formatLinkColumns() {
  var converted = 0;
  Object.keys(LINK_COLUMNS).forEach(function (name) {
    var sheet = getSheet_(name), headers = sheetHeaders_(name), last = sheet.getLastRow();
    if (last < 2) return;
    Object.keys(LINK_COLUMNS[name]).forEach(function (field) {
      var ci = headers.indexOf(field);
      if (ci < 0) return;
      var rng = sheet.getRange(2, ci + 1, last - 1, 1);
      var vals = rng.getValues(), rts = rng.getRichTextValues();
      for (var i = 0; i < vals.length; i++) {
        if (richTextUrls_(rts[i][0]).length) continue;           // already a link
        var urls = urlsFromText_(vals[i][0]);
        if (!urls.length) continue;
        writeLinkCell_(sheet, i + 2, ci, urls.join(' '), LINK_COLUMNS[name][field]);
        converted++;
      }
    });
  });
  invalidateTable_('Students'); invalidateTable_('Submissions');
  Logger.log('formatLinkColumns: converted ' + converted + ' cell(s).');
}


/** Optional admission letter (PDF only, up to 3 MB). Not public: only the PG Coordinator(s) and HoD get view access in Drive. */
function saveAdmissionLetter_(filePayload, regNumber) {
  // The letter is PDF-only, so the type is decided by the file CONTENT (the %PDF- signature checked below),
  // not by the browser-reported MIME type, which is empty or application/octet-stream on many phones/PCs.
  var parts = String(filePayload.dataUrl).split(','), mime = 'application/pdf', ext = 'pdf';
  var bytes = Utilities.base64Decode(parts[1] || '');
  try { assertMagicBytes_(ext, bytes); } catch (e) { throw new Error('The admission letter must be a PDF file.'); }
  if (bytes.length > 3 * 1024 * 1024) throw new Error('The admission letter must be under 3 MB.');
  try {
    var folder = driveFolderOrRoot_('ADMISSION_LETTERS');
    var file = folder.createFile(Utilities.newBlob(bytes, mime, String(regNumber).replace(/[\/\\]/g, '-') + '_admission_' + new Date().getTime() + '.' + ext));
    readTable_('Users').forEach(function (u) {
      if ((u.role === 'PG_Coordinator' || u.role === 'HoD') && toBool_(u.active) && EMAIL_RE.test(String(u.email || ''))) { try { grantFileRole_(file.getId(), u.email, 'reader'); } catch (e) {} }
    });
    return { id: file.getId(), url: file.getUrl() };
  } catch (e) {
    Logger.log('saveAdmissionLetter_ failed: ' + e);
    throw new Error('Could not save the admission letter. Please try again, or register without it and give it to the PG Coordinator.');
  }
}
/** Stage 1 document from the config-driven dashboard. Uses the same private storage as the registration form. */
function api_uploadAdmissionLetter(token, p) {
  var user = requireUser_(token); assertWritable_(); assertRole_(user, ['Student'], 'Only students can upload an admission letter.');
  var stu = studentByReg_(user.regNumber); if (!stu) throw new Error('Student profile not found.');
  var info = saveAdmissionLetter_(p, user.regNumber);
  try { lockFile_(DriveApp.getFileById(info.id)); } catch (e) { Logger.log('admission lock: ' + e); }
  updateRow_('Students', stu.id, { admissionLetterUrl: info.url, updatedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'UPLOAD_ADMISSION_LETTER', user.regNumber, info.id);
  return { url: info.url, id: info.id };
}
/** Possible duplicates among registered students: same phone number, or the same first name + surname. */
function dupFlags_(stu, all) {
  var flags = [];
  if (!stu || !stu.regNumber) return flags;
  var nm = (String(stu.firstName || '') + '|' + String(stu.surname || '')).toLowerCase();
  (all || []).forEach(function (o) {
    if (String(o.regNumber) === String(stu.regNumber)) return;
    if (stu.phoneNumber && String(o.phoneNumber) === String(stu.phoneNumber)) flags.push('Same phone number as ' + o.regNumber);
    else if ((String(o.firstName || '') + '|' + String(o.surname || '')).toLowerCase() === nm) flags.push('Same name as ' + o.regNumber);
  });
  return flags.slice(0, 3);
}

/* ---- passport photo privacy ----
 * Passport photos are ALWAYS private: they are never link-shared, and the portal serves them
 * through api_getPhotos to the student, their supervisors and the Coordinator / HoD / Super Admin.
 * PASSPORT_PRIVACY in the Config tab is kept for older sheets but is no longer read. */
function passportPrivate_() { return true; }
function api_getPhotos(token, ids, size) {
  var user = requireUser_(token), want = (ids || []).slice(0, 8).map(String), allowed = {};
  var isPriv = ['PG_Coordinator', 'SuperAdmin'].indexOf(user.role) > -1;
  if (!isPriv) return {};
  readTable_('Students').forEach(function (st) {
    if (!st.passportFileId) return;
    allowed[String(st.passportFileId)] = 1;
  });
  /* P4: size === 'thumb' serves Drive's small generated thumbnail (a few KB), which fits the script cache and is shared by every user for
     6 hours. The full photo (often over the 100 KB cache limit) was re-read from Drive on every page open. Falls back to the full photo
     when Drive has no thumbnail yet. */
  var thumb = String(size || '') === 'thumb', pre = thumb ? 'pht_' : 'ph_', out = {}, cache = CacheService.getScriptCache();
  var okIds = want.filter(function (id) { return allowed[id]; });
  if (!okIds.length) return out;
  var hits = {}; try { hits = cache.getAll(okIds.map(function (id) { return pre + id; })) || {}; } catch (e) {}
  okIds.forEach(function (id) {
    var hit = hits[pre + id]; if (hit) { out[id] = hit; return; }
    try {
      var f = DriveApp.getFileById(id), blob = thumb ? f.getThumbnail() : null;
      if (!blob) blob = f.getBlob();
      var data = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
      out[id] = data; if (data.length < 95000) cache.put(pre + id, data, 21600);
    } catch (e) { Logger.log('photo ' + id + ': ' + e); }
  });
  return out;
}
/** Official printable student record(s) with full PII (name, phone, passport photo id).
 *  Restricted to PG_Coordinator and SuperAdmin; every generation is recorded in AuditLog. */
function api_getStudentRecordForPrint(token, regNumbers) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'SuperAdmin'], 'Only the PG Coordinator can generate full student record forms.');
  var list = Array.isArray(regNumbers) ? regNumbers : (regNumbers ? [regNumbers] : []);
  var want = list.map(function (r) { return String(r || '').trim(); }).filter(Boolean);
  if (!want.length) throw new Error('No student registration number provided.');
  var wantSet = {}; want.forEach(function (r) { wantSet[r] = 1; });
  var staffById = {}, staffRecById = {};
  readTable_('Staff').forEach(function (st) { staffById[st.id] = st.fullName; staffRecById[st.id] = st; });
  var records = readTable_('Students').filter(function (s) { return wantSet[String(s.regNumber || '').trim()]; }).map(function (s) {
    var admissionYear = academicYearFromReg_(s.regNumber) || s.yearOfAdmission || '';
    var co2Id = co2IdFor_(s);
    return {
      regNumber: String(s.regNumber || '').trim(),
      fullName: fullNameOf_(s),
      surname: s.surname || '',
      firstName: s.firstName || '',
      otherNames: s.otherNames || '',
      gender: s.gender || '',
      yearOfAdmission: admissionYear,
      session: studentSession_(s),
      faculty: normFaculty_(s.faculty),
      department: s.department || '',
      programme: s.programme || '',
      specialisation: s.specialisation || '',
      currentStage: s.currentStage || '',
      email: s.email || '',
      phoneNumber: s.phoneNumber || '',
      passportFileId: s.passportFileId || '',
      thesisTitle: s.thesisTitle || '',
      titleStatus: titleState_(s).status,
      mainSupervisor: staffById[s.mainSupervisorId] || '',
      coSupervisor: staffById[s.coSupervisorId] || '',
      secondCoSupervisor: staffById[co2Id] || '',
      mainSupervisorLabel: supWithRank_(staffRecById[s.mainSupervisorId]),
      coSupervisorLabel: supWithRank_(staffRecById[s.coSupervisorId]),
      secondCoSupervisorLabel: supWithRank_(staffRecById[co2Id])
    };
  });
  if (records.length === 1) {
    logAudit_(user.id, user.regNumber, 'RECORD_FORM_PRINT', records[0].regNumber, 'Generated official student record form');
  } else if (records.length > 1) {
    logAudit_(user.id, user.regNumber, 'BULK_RECORD_PRINT', 'bulk', 'Generated ' + records.length + ' official student record forms');
  }
  return { records: records };
}
/** Existing rows may still hold a link-shared photo; run once (safe to re-run) to remove it. */
function restrictExistingPassports() {
  var n = 0, t0 = Date.now();
  readTable_('Students').forEach(function (st) {
    if (!st.passportFileId || Date.now() - t0 > 270000) return;
    try { DriveApp.getFileById(st.passportFileId).setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); n++; } catch (e) { Logger.log('restrict ' + st.regNumber + ': ' + e); }
  });
  Logger.log('Passport photos made private: ' + n);
  return n;
}
/** RUN ONCE before go-live: removes the seeded demo accounts from the sheet.
 *  Accounts are matched on the EMAIL only (demo.*@…), never on the password:
 *  real logins can still sit on the default password, and deleting those would
 *  destroy live accounts.
 *    removeDemoAccounts()              -> DRY RUN, nothing is written (default)
 *    removeDemoAccounts(false)         -> deletes the logins + demo students
 *    removeDemoAccounts(false, false)  -> deletes the logins only
 *  The demo student rows (Students tab) go with the accounts; the Staff tab is
 *  never touched (its rows carry real @uniabuja.edu.ng addresses). Submissions,
 *  announcements and the other tabs are left alone — they are only reported. */
function removeDemoAccounts(dryRun, withStudents) {
  if (dryRun === undefined) dryRun = true;
  if (withStudents === undefined) withStudents = true;
  var isDemo = function (v) { return /^demo[._-]/i.test(String(v || '').trim().split('@')[0]); };

  var plan = [];
  (withStudents ? ['Users', 'Students'] : ['Users']).forEach(function (tab) {
    readTableSafe_(tab).forEach(function (r) {
      if (isDemo(r.email)) plan.push({ tab: tab, row: r._row, id: r.id, reg: String(r.regNumber || ''), email: String(r.email || ''), role: String(r.role || '') });
    });
  });
  var removedIds = {}, removedRegs = {};
  plan.forEach(function (p) { removedIds[p.id] = 1; if (p.reg) removedRegs[p.reg] = 1; });

  if (plan.length && !dryRun) {
    withScriptLock_(function () {
      plan.slice().sort(function (a, b) { return a.tab === b.tab ? b.row - a.row : (a.tab < b.tab ? -1 : 1); })
        .forEach(function (p) {
          getSheet_(p.tab).deleteRow(p.row);
          invalidateTable_(p.tab);
          logAudit_('', 'go-live', 'REMOVE_DEMO_ACCOUNT', p.reg || p.id, p.tab + ': ' + p.email);
        });
    }, 30000);
  }

  // anything else that still points at the removed accounts — reported, not deleted
  var others = [];
  Object.keys(HEADERS).forEach(function (tab) {
    if (plan.some(function (p) { return p.tab === tab; })) return;
    readTableSafe_(tab).forEach(function (r) {
      Object.keys(r).forEach(function (k) {
        if (k === '_row') return;
        var v = String(r[k] === undefined || r[k] === null ? '' : r[k]);
        if (!v) return;
        if (removedIds[v] || (removedRegs[v] && /reg/i.test(k))) others.push(tab + '.' + k + '=' + v);
      });
    });
  });
  others = others.filter(function (o) { return o.indexOf('AuditLog.action=REMOVE_DEMO_ACCOUNT') === -1; });

  var msg = 'removeDemoAccounts' + (dryRun ? ' (DRY RUN — nothing written)' : '') + ': ' + plan.length + ' row(s) matched — ' +
    (plan.map(function (p) { return p.tab + ':' + p.email; }).join(', ') || 'none') +
    (others.length ? '. Still referencing them (left alone): ' + others.join(', ') : '. Nothing else references them.');
  Logger.log(msg);
  return { dryRun: !!dryRun, matched: plan.map(function (p) { return p.tab + ':' + p.email; }), stillReferenced: others };
}



function savePassportPhoto_(filePayload, regNumber) {
  var parts = String(filePayload.dataUrl).split(',');
  var mimeMatch = parts[0].match(/data:(.*?);/);
  var mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  // Phase 4: HEIC (phone cameras) is accepted here and stored as JPG — the browser normally
  // converts to JPEG via the resize step before the upload, so this is a tolerance, not a path.
  if (mime === 'image/jpg' || mime === 'image/pjpeg') mime = 'image/jpeg';
  if (['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'image/webp', 'image/gif', 'image/bmp'].indexOf(mime) === -1) throw new Error('Passport must be a photo (JPG, PNG, WEBP or HEIC).');
  var bytes = Utilities.base64Decode(parts[1]);
  var ext = ({ 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/heic': 'heic', 'image/heif': 'heif' })[mime] || 'jpg';
  if (ext === 'jpg' || ext === 'png') assertMagicBytes_(ext, bytes);
  if (bytes.length > CFG.UPLOAD_MAX_BYTES) throw new Error('Passport photo must be under 5 MB.');
  var blob = Utilities.newBlob(bytes, mime, regNumber.replace(/[\/\\]/g, '-') + '_passport_' + new Date().getTime() + '.' + ext);
  try {
    var folder = driveFolderOrRoot_('PASSPORTS');
    var file = folder.createFile(blob);
    // Photos are served through api_getPhotos only. Locking is BEST-EFFORT: the file is already saved at this
    // point, and setSharing can be refused (Workspace sharing policy, or the folder owned by another account)
    // even when uploading works. Failing registration here made students see an "authorisation" error although
    // the photo had uploaded, and every retry left another orphan copy in the folder.
    lockFile_(file);
    return { id: file.getId(), url: file.getUrl() };
  } catch (e) {
    Logger.log('savePassportPhoto_ failed: ' + e);
    var m = String((e && e.message) || e);
    if (/access denied|authori[sz]ation|permission/i.test(m)) {
      throw new Error('Passport upload is not available right now (the portal\u2019s Drive permission has not been authorised). ' +
        'Please contact ' + mailEnquiriesAddress_() + ' and try again later.');
    }
    throw new Error('Could not save the passport photo: ' + m);
  }
}

/* =========================== 7. STAFF & SUPERVISORS =========================== */

function api_listStaff(token) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'HoD', 'Staff', 'Submission_Inspector'], 'You cannot view the staff list.');
  return filterWhere_('Staff', function (s) { return toBool_(s.active); })
    .map(function (s) { return { id: s.id, fullName: s.fullName, email: s.email, rank: s.rank, specialisation: s.specialisation }; });
}

/** A staff member's email is held in two places: the Staff tab (roster) and the Users tab (login, profile, notices).
 *  Copies the Staff-tab email onto the matching login so an edit in either the sheet or the app shows everywhere.
 *  Returns true when a login was changed. Skips blank/invalid emails and addresses already used by another account. */
function syncStaffEmailToLogin_(st) {
  if (!st) return false;
  var em = cleanEmail_(st.email);
  if (!em || !validateEmail_(em)) return false;
  var u = findWhere_('Users', function (x) { return String(x.regNumber) === String(st.id) && x.role !== 'SuperAdmin' && x.role !== 'Student'; });
  if (!u || String(u.email || '').trim().toLowerCase() === em.toLowerCase()) return false;
  if (findWhere_('Users', function (x) { return x !== u && String(x.email || '').trim().toLowerCase() === em.toLowerCase(); })) { Logger.log('syncStaffEmail: ' + em + ' already used by another account (' + st.id + ')'); return false; }
  updateRow_('Users', u.id, { email: em });
  logAudit_('system', 'sync', 'SYNC_STAFF_EMAIL', st.id, String(u.email || '') + ' -> ' + em);
  return true;
}
/** Run from the editor (or daily trigger) after editing staff emails directly in the Staff sheet. */
function syncStaffEmails() {
  return withScriptLock_(function () {
    invalidateTable_('Staff'); invalidateTable_('Users');
    var n = 0;
    readTable_('Staff').forEach(function (st) { try { if (syncStaffEmailToLogin_(st)) n++; } catch (e) { Logger.log('syncStaffEmails ' + st.id + ': ' + e); } });
    Logger.log('Staff logins updated: ' + n);
    return n;
  }, 30000);
}
function api_saveStaff_locked_(token, payload) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot manage staff.');
  if (!payload || !payload.fullName) throw new Error('Full name is required.');
  var staffEmail = cleanEmail_(payload.email);
  if (staffEmail && !validateEmail_(staffEmail)) throw new Error('Invalid email address. Use the form name@example.com.');
  var fields = {
    fullName: String(payload.fullName).trim(),
    email: staffEmail,
    rank: String(payload.rank || '').trim(),
    specialisation: String(payload.specialisation || '').trim(),
    active: payload.active !== false
  };
  if (payload.id) { updateRow_('Staff', payload.id, fields); try { syncStaffEmailToLogin_(findById_('Staff', payload.id)); } catch (e) { Logger.log(e); } return { id: payload.id }; }
  fields.createdAt = nowIso_();
  var row = appendRow_('Staff', fields);
  logAudit_(user.id, user.regNumber, 'ADD_STAFF', row.id, fields.fullName);
  return { id: row.id };
}
function api_saveStaff() { var a = arguments; return withScriptLock_(function () { return api_saveStaff_locked_.apply(null, a); }, 30000); }

/* ==================== CORRECT A STUDENT'S REGISTRATION NUMBER ====================
 *  changeRegNumber('OLD/NUMBER', 'NEW/NUMBER')          -> DRY RUN (default): lists every cell that would change
 *  changeRegNumber('OLD/NUMBER', 'NEW/NUMBER', false)   -> applies the change
 *
 *  The registration number is the key of Users and Students, so it must never be edited by hand in the sheet: the
 *  student's rows in the other tabs would stop matching. This function renames it everywhere in one locked step:
 *  Users, Students, and every cell that holds it (regNumber, ownerReg, createdBy, createdByReg ... in Submissions,
 *  Meetings, Notifications, Messages, Inquiries, Requests, PresentationIntents, Examiners, Actions, Reviews, Concerns,
 *  CheckIns, SubComments, plus the reg lists in Seminars, Meetings.seenBy and Messages.readBy). yearOfAdmission is
 *  recalculated from the new number. The student keeps the same password and must sign in again with the NEW number.
 *  Not changed: the AuditLog (history stays as it was; one CHANGE_REG_NUMBER entry is added), free text and history
 *  notes, and Drive file names. Refuses when the new number is invalid or already in use, or when the old one is not a
 *  student (staff IDs are linked to the Staff tab and are not handled here). */
var REG_CASCADE_SKIP_ = { Config: 1, Staff: 1, Templates: 1, Announcements: 1, Deadlines: 1, ProgrammeSessions: 1, AuditLog: 1 };
var REG_LIST_COLS_ = { seenBy: 1, readBy: 1, presenters: 1, attendees: 1 };

function changeRegNumber(oldReg, newReg, dryRun) {
  if (dryRun === undefined) dryRun = true;
  var ss = getSpreadsheet_();
  var oldIn = String(oldReg || '').trim(), nw = cleanRegInput_(newReg);
  if (!oldIn || !nw) throw new Error('Usage: changeRegNumber("OLD", "NEW"). Both numbers are required.');
  var acct = findUserByReg_(oldIn);
  var stu = findWhere_('Students', function (r) { return normReg_(r.regNumber) === normReg_(oldIn); });
  if (!acct || !stu) throw new Error('No registered student with number "' + oldIn + '".');
  if (String(acct.role) !== 'Student') throw new Error(oldIn + ' is a ' + acct.role + ' login, not a student. This function only corrects student numbers.');
  if (!validateRegNumber_(nw)) throw new Error('"' + nw + '" is not a valid registration number format.');
  if (normReg_(nw) === normReg_(oldIn) && nw === String(acct.regNumber).trim()) throw new Error('The new number is the same as the old one.');
  var clash = findUserByReg_(nw) || findWhere_('Students', function (r) { return normReg_(r.regNumber) === normReg_(nw); });
  if (clash && normReg_(nw) !== normReg_(oldIn)) throw new Error('"' + nw + '" is already registered to another account. Nothing was changed.');
  var key = normReg_(oldIn), report = { dryRun: !!dryRun, from: String(acct.regNumber).trim(), to: nw, cells: {}, total: 0 };

  var hitsByTab = {};
  Object.keys(HEADERS).filter(function (n) { return !REG_CASCADE_SKIP_[n]; }).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;
    var vals = sheet.getDataRange().getValues(), heads = vals[0].map(function (h) { return String(h).trim(); }), hits = [];
    for (var r = 1; r < vals.length; r++) for (var c = 0; c < heads.length; c++) {
      var v = vals[r][c];
      if (v === '' || v === null || v === undefined) continue;
      if (REG_LIST_COLS_[heads[c]]) {
        var s = String(v), out = s.split(/([,|]\s*)/).map(function (t) { return normReg_(t) === key ? nw : t; }).join('');
        if (out !== s) hits.push({ r: r + 1, c: c + 1, v: out });
      } else if (normReg_(v) === key) hits.push({ r: r + 1, c: c + 1, v: nw });
    }
    if (hits.length) { hitsByTab[name] = { sheet: sheet, hits: hits }; report.cells[name] = hits.length; report.total += hits.length; }
  });

  if (!dryRun) {
    withScriptLock_(function () {
      Object.keys(hitsByTab).forEach(function (name) {
        var t = hitsByTab[name];
        t.hits.forEach(function (h) { t.sheet.getRange(h.r, h.c).setValue(cellSafe_(h.v)); });
        invalidateTable_(name);
      });
      invalidateTable_('Users'); invalidateTable_('Students');
      var yr = academicYearFromReg_(nw);
      if (yr) updateRow_('Students', nw, { yearOfAdmission: yr, updatedAt: nowIso_() });
      else updateRow_('Students', nw, { updatedAt: nowIso_() });
      try { clearTableCaches(); } catch (e) {}
      try { clearLoginFailures_(normReg_(oldIn)); clearLoginFailures_(normReg_(nw)); } catch (e) {}
    }, 60000);
    try { notifyStudent_(nw, 'Registration number updated', 'Your registration number has been corrected to ' + nw + '. Please use it to sign in. Your password is unchanged.'); } catch (e) { Logger.log(e); }
    try { logAudit_('system', 'editor', 'CHANGE_REG_NUMBER', nw, report.from + ' -> ' + nw + ' (' + report.total + ' cells)'); } catch (e) {}
  }
  var msg = 'changeRegNumber ' + report.from + ' -> ' + nw + (dryRun ? ' (DRY RUN - nothing changed)' : '') + '\n' +
    'Cells ' + (dryRun ? 'to update' : 'updated') + ': ' + report.total + ' ' + JSON.stringify(report.cells);
  Logger.log(msg);
  return report;
}

/* ==================== ONE-TIME MIGRATION: REMOVE THE "id" COLUMN FROM Users AND Students ====================
 *  removeIdColumns()        -> DRY RUN (default): checks every row and reports, changes nothing
 *  removeIdColumns(false)   -> deletes the "id" column from Users and Students
 *
 *  Users and Students are now keyed by the registration number (staff ID for staff logins): the code gives each row a
 *  virtual id equal to its regNumber, so nothing else changes. The column is only deleted when, in every row, id equals
 *  regNumber (otherwise other tabs could point at an id that would vanish). Any mismatch is listed and nothing is deleted.
 *  Safe to re-run; a tab that has no id column is skipped. Take a backup copy of the spreadsheet first. */
function removeIdColumns(dryRun) {
  if (dryRun === undefined) dryRun = true;
  var report = { dryRun: !!dryRun, tabs: {}, mismatches: [] };
  var plan = [];
  Object.keys(REGNUM_KEYED_).forEach(function (name) {
    var sheet = getSpreadsheet_().getSheetByName(name);
    if (!sheet || sheet.getLastColumn() < 1) { report.tabs[name] = 'tab not found - skipped'; return; }
    var heads = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
    var idCol = heads.indexOf('id') + 1, regCol = heads.indexOf('regNumber') + 1;
    if (!regCol) { report.mismatches.push(name + ': no regNumber column - cannot continue'); return; }
    if (!idCol) { report.tabs[name] = 'no id column - already done'; return; }
    var n = Math.max(0, sheet.getLastRow() - 1), bad = 0;
    if (n) {
      var ids = sheet.getRange(2, idCol, n, 1).getValues(), regs = sheet.getRange(2, regCol, n, 1).getValues();
      for (var i = 0; i < n; i++) {
        var idv = String(ids[i][0]).trim(), rg = String(regs[i][0]).trim();
        if (idv !== '' && idv !== rg) { bad++; report.mismatches.push(name + ' row ' + (i + 2) + ': id "' + idv + '" differs from regNumber "' + rg + '"'); }
      }
    }
    report.tabs[name] = (bad ? bad + ' mismatch(es) - ' : 'ok - ') + n + ' row(s); id column ' + (dryRun ? 'would be' : 'will be') + ' deleted';
    plan.push({ sheet: sheet, idCol: idCol, name: name, bad: bad });
  });
  var blocked = report.mismatches.length > 0;
  if (!dryRun && !blocked) {
    withScriptLock_(function () {
      plan.forEach(function (p) { p.sheet.deleteColumn(p.idCol); report.tabs[p.name] = 'id column deleted'; });
      Object.keys(REGNUM_KEYED_).forEach(function (name) { try { invalidateTable_(name); } catch (e) {} });
      try { clearTableCaches(); } catch (e) {}
    }, 60000);
    try { logAudit_('system', 'migration', 'REMOVE_ID_COLUMNS', 'Users,Students', JSON.stringify(report.tabs)); } catch (e) {}
  }
  var msg = 'removeIdColumns' + (dryRun ? ' (DRY RUN - nothing changed)' : '') + '\n' +
    Object.keys(report.tabs).map(function (k) { return k + ': ' + report.tabs[k]; }).join('\n') +
    (blocked ? '\nBLOCKED - nothing was deleted. Fix these first:\n  ' + report.mismatches.join('\n  ') : '');
  Logger.log(msg);
  return report;
}

/* ==================== TRAINING RESET ====================
 *  resetForTraining()               -> DRY RUN: nothing is changed, the report shows what WOULD be removed (default)
 *  resetForTraining(false)          -> performs the reset
 *  resetForTraining(false, true)    -> also clears Announcements, Deadlines and Seminars
 *
 *  Removes: every Student (and Examiner) login in Users, all rows of Students and of the student-generated tabs
 *  (Submissions, Meetings, Messages, Inquiries, Requests, Notifications, AuditLog ...), and the uploaded files in Drive
 *  (passports, submissions, admission letters, attachments, examination notices).
 *  Keeps: header rows, the Staff tab, every staff / HoD / PG Coordinator / Inspector / SuperAdmin login in Users,
 *  Templates, ProgrammeSessions, Config (only the letter reference counter is reset), the Backups folder, and every
 *  Drive file that Config or Script Properties points to (logos, letter templates).
 *  Refuses to run if it would leave no active SuperAdmin or PG Coordinator able to sign in.
 *
 *  IDs: Users and Students rows always take the registration number as their id (appendRow_), so fresh registrations
 *  get reg-number ids. The other tabs (Submissions, Meetings ...) hold many rows per student, so they keep their
 *  prefixed sequence (Sub01, Mtg01 ...). Those counters read the sheet, so they restart at 01 once the tabs are empty.
 *  Safe to re-run: if the Drive clean-up stops at the time limit, run it again to finish. */
var TRAINING_WIPE_TABS_ = ['Students', 'Submissions', 'SubComments', 'Meetings', 'Actions', 'Messages', 'Inquiries', 'Requests',
  'PresentationIntents', 'Examiners', 'Reviews', 'Concerns', 'CheckIns', 'Publications', 'Clearance', 'SupervisorHistory', 'Notifications', 'AuditLog'];
var TRAINING_CALENDAR_TABS_ = ['Announcements', 'Deadlines', 'Seminars'];
var TRAINING_WIPE_ROLES_ = ['student', 'examiner'];
var TRAINING_DRIVE_FOLDERS_ = ['Submissions', 'Admission Letters', 'Attachments', 'Examination Notices', 'Passport Photographs'];   // 'Submissions' holds the numbered per-upload folders; they are cleared with it

/** Drive file ids that must never be trashed: anything named in Config, Script Properties or the default logo URLs. */
function trainingProtectedIds_() {
  var ids = {};
  var add = function (s) { (String(s || '').match(/[-\w]{25,}/g) || []).forEach(function (m) { ids[m] = 1; }); };
  readTableSafe_('Config').forEach(function (r) { add(r.value); });
  add(CFG.DEFAULT_LOGO_URL); add(CFG.DEFAULT_CBS_LOGO_URL);
  try { var p = PropertiesService.getScriptProperties().getProperties(); Object.keys(p).forEach(function (k) { add(p[k]); }); } catch (e) {}
  return ids;
}

/** Delete the given 1-based row numbers, merging neighbours into single deleteRows calls (bottom-up so numbers stay valid). */
function trainingDeleteRows_(sheet, rows) {
  rows = rows.slice().sort(function (a, b) { return b - a; });
  var i = 0;
  while (i < rows.length) {
    var start = rows[i], n = 1;
    while (i + n < rows.length && rows[i + n] === start - n) n++;
    sheet.deleteRows(start - n + 1, n);
    i += n;
  }
}

/** Remove every data row of a tab but keep the header. Returns the number of rows removed. */
function trainingWipeTab_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) return 0;
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var n = last - 1;
  if (sheet.getMaxRows() <= last) sheet.insertRowsAfter(last, 1);   // Sheets refuses to delete every non-frozen row
  sheet.deleteRows(2, n);
  return n;
}

function resetForTraining(dryRun, clearCalendar) {
  if (dryRun === undefined) dryRun = true;
  var t0 = Date.now(), BUDGET_MS = 270000;
  var ss = getSpreadsheet_();
  var rep = { dryRun: !!dryRun, usersRemoved: [], usersKept: [], tabs: {}, driveTrashed: 0, driveSkippedProtected: 0, driveErrors: 0, drivePartial: false, idWarnings: [] };

  /* ---- 1. Users: split into students/examiners (go) and everyone else (stays) ---- */
  var users = readTableSafe_('Users'), drop = [], keep = [];
  users.forEach(function (u) {
    (TRAINING_WIPE_ROLES_.indexOf(String(u.role || '').trim().toLowerCase()) > -1 ? drop : keep).push(u);
  });
  var canSignIn = keep.some(function (u) {
    return ['SuperAdmin', 'PG_Coordinator'].indexOf(String(u.role || '').trim()) > -1 && toBool_(u.active) && String(u.status) === 'Approved';
  });
  if (!canSignIn) throw new Error('Reset cancelled: it would leave no active, approved SuperAdmin or PG Coordinator in Users. Nothing was changed.');
  rep.usersRemoved = drop.map(function (u) { return u.regNumber + ' (' + u.role + ')'; });
  rep.usersKept = keep.map(function (u) { return u.regNumber + ' (' + u.role + ')'; });
  keep.forEach(function (u) {
    if (String(u.id || '') !== String(u.regNumber || '').trim()) rep.idWarnings.push('Users: id "' + u.id + '" differs from regNumber "' + u.regNumber + '"');
  });

  /* ---- 2. Count what each tab would lose ---- */
  var tabs = TRAINING_WIPE_TABS_.concat(clearCalendar ? TRAINING_CALENDAR_TABS_ : []);
  tabs.forEach(function (name) { var sh = ss.getSheetByName(name); rep.tabs[name] = sh ? Math.max(0, sh.getLastRow() - 1) : 0; });

  /* ---- 3. Facts needed for the Drive step, read BEFORE the sheets are emptied ---- */
  var passportIds = {};
  readTableSafe_('Students').forEach(function (s) { if (s.passportFileId) passportIds[String(s.passportFileId)] = 1; });
  var protectedIds = trainingProtectedIds_();

  /* ---- 4. Sheets ---- */
  if (!dryRun) {
    withScriptLock_(function () {
      trainingDeleteRows_(getSheet_('Users'), drop.map(function (u) { return u._row; }));
      tabs.forEach(function (name) { trainingWipeTab_(ss, name); });
      try { setSetting_('LETTER_REF_SERIAL', '0'); setSetting_('LETTER_REF_YEAR', ''); } catch (e) { Logger.log('letter counter reset: ' + e); }
      Object.keys(HEADERS).forEach(function (name) { try { invalidateTable_(name); } catch (e) {} });
      clearTableCaches();
    }, 60000);
  }

  /* ---- 5. Drive: trash uploaded files, keep the folders and Backups ---- */
  var root = null;
  try { root = DriveApp.getFolderById(getSetting_('PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID)); } catch (e) { rep.driveError = 'Drive folder not reachable: ' + e; }
  var handle = function (f, allowed) {
    if (Date.now() - t0 > BUDGET_MS) { rep.drivePartial = true; return false; }
    var id = f.getId();
    if (protectedIds[id]) { rep.driveSkippedProtected++; return true; }
    if (!allowed(f, id)) return true;
    if (!dryRun) { try { f.setTrashed(true); } catch (e) { rep.driveErrors++; return true; } }
    rep.driveTrashed++;
    return true;
  };
  var walk = function (folder) {
    var files = folder.getFiles();
    while (files.hasNext()) { if (!handle(files.next(), function () { return true; })) return; }
    var subs = folder.getFolders();
    while (subs.hasNext() && !rep.drivePartial) walk(subs.next());
  };
  if (root) {
    // loose files in the root: only passport photos (known id, or the reg_passport_<time>.<ext> name the portal gives them)
    var rootFiles = root.getFiles();
    while (rootFiles.hasNext()) {
      if (!handle(rootFiles.next(), function (f, id) { return !!passportIds[id] || /_passport_\d+\.\w+$/i.test(f.getName()); })) break;
    }
    TRAINING_DRIVE_FOLDERS_.forEach(function (n) {
      if (rep.drivePartial) return;
      var it = root.getFoldersByName(n);
      if (it.hasNext()) walk(it.next());
    });
  }

  /* ---- 6. Record it and report ---- */
  if (!dryRun) logAudit_('', 'training-reset', 'TRAINING_RESET', 'ALL', 'Removed ' + drop.length + ' login(s), cleared ' + tabs.length + ' tab(s), trashed ' + rep.driveTrashed + ' file(s)');
  var msg = 'resetForTraining' + (dryRun ? ' (DRY RUN — nothing changed)' : '') + '\n' +
    'Logins removed (' + rep.usersRemoved.length + '): ' + (rep.usersRemoved.join(', ') || 'none') + '\n' +
    'Logins kept (' + rep.usersKept.length + '): ' + (rep.usersKept.join(', ') || 'none') + '\n' +
    'Rows ' + (dryRun ? 'to clear' : 'cleared') + ': ' + Object.keys(rep.tabs).map(function (k) { return k + '=' + rep.tabs[k]; }).join(', ') + '\n' +
    'Drive files ' + (dryRun ? 'to trash' : 'trashed') + ': ' + rep.driveTrashed + ' (protected, skipped: ' + rep.driveSkippedProtected + ', errors: ' + rep.driveErrors + ')' +
    (rep.drivePartial ? '\nDrive clean-up stopped at the time limit — run resetForTraining(false) again to finish.' : '') +
    (rep.driveError ? '\n' + rep.driveError : '') +
    (rep.idWarnings.length ? '\nID warnings: ' + rep.idWarnings.join('; ') : '');
  Logger.log(msg);
  return rep;
}

/* ==================== TRAINING RESET - KEEP REGISTERED STUDENTS ====================
 *  resetKeepingStudents()               -> DRY RUN (default): changes nothing, reports what WOULD happen
 *  resetKeepingStudents(false)          -> performs it
 *  resetKeepingStudents(false, true)    -> also clears Announcements, Deadlines and Seminars
 *
 *  For a session that starts at SUPERVISOR ALLOCATION. Every student keeps their login (Users row, password, email),
 *  their Students profile, passport photo and admission letter. For each student it then:
 *    - removes the main / co-supervisor and sets the stage back to "3 - Supervisor Allocation"
 *    - clears the thesis title and its approval, the nudge date, every "File - ..." column and the latest-upload fields
 *  It empties the tabs that hold work done after allocation (Submissions, SubComments, Meetings, Actions, Messages,
 *  Inquiries, Requests, PresentationIntents, Examiners, Reviews, Concerns, CheckIns, Notifications, AuditLog), removes
 *  Examiner logins, and trashes the uploaded files in Drive's Submissions, Attachments and Examination Notices folders.
 *  Keeps: Staff, all other logins, Templates, ProgrammeSessions, Config (including the letter counter), the Backups folder,
 *  the passport photos and the Admission Letters folder. Refuses to run if no active SuperAdmin / PG Coordinator would remain. */
var TRAINING_KEEP_WIPE_TABS_ = ['Submissions', 'SubComments', 'Meetings', 'Actions', 'Messages', 'Inquiries', 'Requests',
  'PresentationIntents', 'Examiners', 'Reviews', 'Concerns', 'CheckIns', 'Publications', 'Clearance', 'SupervisorHistory', 'Notifications', 'AuditLog'];
var TRAINING_KEEP_DRIVE_FOLDERS_ = ['Submissions', 'Attachments', 'Examination Notices'];
var TRAINING_START_STAGE_ = START_STAGE_;   // the training reset keeps students at the same starting stage

/** Put every Students row back to the allocation stage with nothing allocated. Returns {students, withSupervisor}. */
function trainingResetStudentRows_(ss, dryRun) {
  var sheet = ss.getSheetByName('Students'), out = { students: 0, withSupervisor: 0 };
  if (!sheet || sheet.getLastRow() < 2) return out;
  var n = sheet.getLastRow() - 1, lastCol = sheet.getLastColumn();
  var heads = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  var col = function (name) { return heads.indexOf(name) + 1; };
  out.students = n;
  var mainCol = col('mainSupervisorId'), coCol = col('coSupervisorId'), co2Col = col('coSupervisor2Id');
  if (mainCol || coCol || co2Col) {
    var mains = mainCol ? sheet.getRange(2, mainCol, n, 1).getValues() : [], cos = coCol ? sheet.getRange(2, coCol, n, 1).getValues() : [], co2s = co2Col ? sheet.getRange(2, co2Col, n, 1).getValues() : [];
    for (var i = 0; i < n; i++) if ((mains[i] && String(mains[i][0]).trim()) || (cos[i] && String(cos[i][0]).trim()) || (co2s[i] && String(co2s[i][0]).trim())) out.withSupervisor++;
  }
  if (dryRun) return out;
  var blank = ['mainSupervisorId', 'coSupervisorId', 'coSupervisor2Id', 'thesisTitle', 'titleStatus', 'titleConfirmedBy', 'titleConfirmedAt', 'titleUpdatedAt',
    'lastNudgeAt', 'Latest Upload Date', 'Latest Upload Type'];
  heads.forEach(function (h) { if (h.indexOf('File - ') === 0) blank.push(h); });
  blank.forEach(function (h) { var c = col(h); if (c) sheet.getRange(2, c, n, 1).clearContent(); });
  var sc = col('currentStage');
  if (sc) { var vals = []; for (var k = 0; k < n; k++) vals.push([TRAINING_START_STAGE_]); sheet.getRange(2, sc, n, 1).setValues(vals); }
  var uc = col('updatedAt');
  if (uc) { var now = nowIso_(), u = []; for (var m = 0; m < n; m++) u.push([now]); sheet.getRange(2, uc, n, 1).setValues(u); }
  return out;
}

function resetKeepingStudents(dryRun, clearCalendar) {
  if (dryRun === undefined) dryRun = true;
  var t0 = Date.now(), BUDGET_MS = 270000;
  var ss = getSpreadsheet_();
  var rep = { dryRun: !!dryRun, examinersRemoved: [], tabs: {}, students: 0, studentsWithSupervisor: 0, driveTrashed: 0, driveSkippedProtected: 0, driveErrors: 0, drivePartial: false };

  /* 1. Users: only Examiner logins go; students and staff keep their logins */
  var users = readTableSafe_('Users'), drop = [], keep = [];
  users.forEach(function (u) { (String(u.role || '').trim().toLowerCase() === 'examiner' ? drop : keep).push(u); });
  var canSignIn = keep.some(function (u) {
    return ['SuperAdmin', 'PG_Coordinator'].indexOf(String(u.role || '').trim()) > -1 && toBool_(u.active) && String(u.status) === 'Approved';
  });
  if (!canSignIn) throw new Error('Reset cancelled: it would leave no active, approved SuperAdmin or PG Coordinator in Users. Nothing was changed.');
  rep.examinersRemoved = drop.map(function (u) { return u.regNumber; });

  /* 2. Counts */
  var tabs = TRAINING_KEEP_WIPE_TABS_.concat(clearCalendar ? TRAINING_CALENDAR_TABS_ : []);
  tabs.forEach(function (name) { var sh = ss.getSheetByName(name); rep.tabs[name] = sh ? Math.max(0, sh.getLastRow() - 1) : 0; });
  var protectedIds = trainingProtectedIds_();

  /* 3. Sheets */
  var st = { students: 0, withSupervisor: 0 };
  if (dryRun) st = trainingResetStudentRows_(ss, true);
  else withScriptLock_(function () {
    trainingDeleteRows_(getSheet_('Users'), drop.map(function (u) { return u._row; }));
    st = trainingResetStudentRows_(ss, false);
    tabs.forEach(function (name) { trainingWipeTab_(ss, name); });
    Object.keys(HEADERS).forEach(function (name) { try { invalidateTable_(name); } catch (e) {} });
    clearTableCaches();
  }, 60000);
  rep.students = st.students; rep.studentsWithSupervisor = st.withSupervisor;

  /* 4. Drive: submissions, attachments and notices only (passports and admission letters stay) */
  var root = null;
  try { root = DriveApp.getFolderById(getSetting_('PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID)); } catch (e) { rep.driveError = 'Drive folder not reachable: ' + e; }
  var walk = function (folder) {
    var files = folder.getFiles();
    while (files.hasNext()) {
      if (Date.now() - t0 > BUDGET_MS) { rep.drivePartial = true; return; }
      var f = files.next();
      if (protectedIds[f.getId()]) { rep.driveSkippedProtected++; continue; }
      if (!dryRun) { try { f.setTrashed(true); } catch (e) { rep.driveErrors++; continue; } }
      rep.driveTrashed++;
    }
    var subs = folder.getFolders();
    while (subs.hasNext() && !rep.drivePartial) walk(subs.next());
  };
  if (root) TRAINING_KEEP_DRIVE_FOLDERS_.forEach(function (n) {
    if (rep.drivePartial) return;
    var it = root.getFoldersByName(n);
    if (it.hasNext()) walk(it.next());
  });

  /* 5. Record + report */
  if (!dryRun) logAudit_('', 'training-reset', 'TRAINING_RESET_KEEP_STUDENTS', 'ALL', 'Reset ' + rep.students + ' student(s) to allocation stage, cleared ' + tabs.length + ' tab(s), trashed ' + rep.driveTrashed + ' file(s)');
  var msg = 'resetKeepingStudents' + (dryRun ? ' (DRY RUN — nothing changed)' : '') + '\n' +
    'Students kept with their logins: ' + rep.students + ' (' + rep.studentsWithSupervisor + ' currently have a supervisor, which ' + (dryRun ? 'would be' : 'was') + ' removed)\n' +
    'Examiner logins ' + (dryRun ? 'to remove' : 'removed') + ': ' + (rep.examinersRemoved.join(', ') || 'none') + '\n' +
    'Rows ' + (dryRun ? 'to clear' : 'cleared') + ': ' + Object.keys(rep.tabs).map(function (k) { return k + '=' + rep.tabs[k]; }).join(', ') + '\n' +
    'Drive files ' + (dryRun ? 'to trash' : 'trashed') + ': ' + rep.driveTrashed + ' (protected, skipped: ' + rep.driveSkippedProtected + ', errors: ' + rep.driveErrors + ')' +
    (rep.drivePartial ? '\nDrive clean-up stopped at the time limit — run resetKeepingStudents(false) again to finish.' : '') +
    (rep.driveError ? '\n' + rep.driveError : '');
  Logger.log(msg);
  return rep;
}

/* ==================== 7b. COORDINATOR: ADD/REMOVE STAFF & STUDENTS + IMPORT ==================== */

/** Delete matching rows from a sheet (row-delete helper the coordinator removals need). */
function removeWhere_(name, predicate) {
  assertWritable_();
  return withScriptLock_(function () {
    var sheet = getSheet_(name), headers = sheetHeaders_(name);
    var values = sheet.getDataRange().getValues();
    var removed = 0;
    for (var i = values.length - 1; i >= 1; i--) {
      var obj = {};
      for (var c = 0; c < headers.length; c++) obj[headers[c]] = sheetCellValue_(values[i][c]);
      if (predicate(obj)) { sheet.deleteRow(i + 1); removed++; }
    }
    if (removed) invalidateTable_(name);
    return removed;
  }, 30000);
}

function api_removeStaff_locked_(token, staffId) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can remove staff.');
  var staff = findById_('Staff', staffId);
  if (!staff) throw new Error('Staff member not found.');
  if (String(staffId) === String(user.id)) throw new Error('You cannot remove your own staff record.');
  var affected = filterWhere_('Students', function (s) {
    return String(s.mainSupervisorId) === String(staffId) || String(s.coSupervisorId) === String(staffId) || String(s.coSupervisor2Id) === String(staffId);
  });
  affected.forEach(function (s) {
    [['mainSupervisorId', supRoleLabel_(s, 0)], ['coSupervisorId', supRoleLabel_(s, 1)], ['coSupervisor2Id', supRoleLabel_(s, 2)]].forEach(function (rl) { if (String(s[rl[0]]) === String(staffId)) supHistoryAdd_(s.regNumber, rl[1], staffId, staff.fullName, '', '', 'Supervisor record removed from the portal', user.fullName); });
    updateRow_('Students', s.id, {
      mainSupervisorId: String(s.mainSupervisorId) === String(staffId) ? '' : s.mainSupervisorId,
      coSupervisorId: String(s.coSupervisorId) === String(staffId) ? '' : s.coSupervisorId,
      coSupervisor2Id: String(s.coSupervisor2Id) === String(staffId) ? '' : s.coSupervisor2Id,
      updatedAt: nowIso_()
    });
  });
  removeWhere_('Staff', function (r) { return String(r.id) === String(staffId); });
  var email = String(staff.email || '').toLowerCase();
  var deactivated = 0;
  if (email) {
    filterWhere_('Users', function (u) {
      return String(u.email || '').toLowerCase() === email && toBool_(u.active) &&
        String(u.id) !== String(user.id) && u.role !== 'PG_Coordinator' && u.role !== 'HoD' && u.role !== 'SuperAdmin';
    }).forEach(function (u) { updateRow_('Users', u.id, { active: false }); deactivated++; });
  }
  logAudit_(user.id, user.regNumber, 'REMOVE_STAFF', String(staffId),
    staff.fullName + (affected.length ? ' · unassigned from ' + affected.length + ' student(s)' : '') +
    (deactivated ? ' · login deactivated' : ''));
  return { ok: true, unassigned: affected.length, loginsDeactivated: deactivated };
}
function api_removeStaff() { var a = arguments; return withScriptLock_(function () { return api_removeStaff_locked_.apply(null, a); }, 30000); }

/** Validates one student record and creates the Students + Users rows. The account is Approved and gets a random one-time
 *  password. Shared by "Add Student" and the CSV import. Returns what is needed to email the student. */
function createStudentAccount_(actor, payload, auditNote) {
  if (!payload) throw new Error('Missing form data.');
  var reg = cleanRegInput_(payload.regNumber);
  if (!validateRegNumber_(reg)) throw new Error('Invalid registration number. Use UA/pg2026/003531, 26/408PHYX/040 (capital letters; the first two digits are the admission year and cannot be in the future), Phd/sci/16586006 or 1750806006.');
  payload.surname = toUpperName_(payload.surname);
  payload.firstName = toTitleCase_(payload.firstName);
  payload.otherNames = toTitleCase_(payload.otherNames);
  if (!validateName_(payload.surname)) throw new Error('Surname must be at least 2 letters.');
  if (!validateName_(payload.firstName)) throw new Error('First name must be at least 2 letters (letters, hyphen and apostrophe only).');
  if (payload.otherNames && !validateName_(payload.otherNames)) throw new Error('Other names may contain letters, spaces, hyphens and apostrophes only.');
  var email = cleanEmail_(payload.email);
  if (!validateEmail_(email)) throw new Error('Invalid email address. Use the form name@example.com.');
  var phone = validatePhone_(payload.phoneNumber);
  if (!phone) throw new Error('Invalid phone number. Use 11 digits starting with 0 (e.g. 08123456789), or the +234 form (e.g. +234 8123 456 789).');
  if (CFG.PROGRAMMES.indexOf(payload.programme) === -1) throw new Error('Invalid programme.');
  if (CFG.SPECIALISATIONS.indexOf(payload.specialisation) === -1) throw new Error('Invalid specialisation.');
  if (['Male', 'Female'].indexOf(payload.gender) === -1) throw new Error('Gender must be Male or Female.');
  var fd = resolveFacDep_(payload.faculty, payload.department);
  var year = academicYearFromReg_(reg) || new Date().getFullYear();   // always derived from the registration number
  if (findUserByReg_(reg)) throw new Error('Registration number already exists.');
  if (findWhere_('Users', function (u) { return String(u.email || '').toLowerCase() === email; })) throw new Error('That email address is already used by another account.');
  var pw = genTempPassword_(), salt = makeSalt_(), now = nowIso_();
  appendRow_('Students', {
    regNumber: reg, surname: String(payload.surname).trim(), firstName: String(payload.firstName).trim(), otherNames: String(payload.otherNames || '').trim(),
    gender: payload.gender, phoneNumber: phone, email: email, faculty: fd.faculty, department: fd.department,
    programme: payload.programme, specialisation: payload.specialisation, passportFileId: '', passportUrl: '',
    mainSupervisorId: '', coSupervisorId: '', coSupervisor2Id: '', currentStage: START_STAGE_, yearOfAdmission: year, createdAt: now, updatedAt: now
  });
  appendRow_('Users', {
    regNumber: reg, email: email, passwordHash: hashPassword_(pw, salt), salt: salt, role: 'Student',
    fullName: String(payload.firstName).trim() + ' ' + String(payload.surname).trim(), firstLogin: true, active: true, status: 'Approved', createdAt: now
  });
  logAudit_(actor.id, actor.regNumber, 'ADD_STUDENT', reg, (auditNote || 'Student added directly by coordinator') + ': ' + payload.firstName + ' ' + payload.surname);
  return { regNumber: reg, email: email, firstName: String(payload.firstName).trim(), surname: String(payload.surname).trim(), programme: payload.programme, password: pw };
}

function api_addStudent_locked_(token, payload) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can add students.');
  var made = createStudentAccount_(user, payload);
  var sent = false;
  try { sent = notifyStudentAccountCreated_(made); } catch (mailErr) { Logger.log('addStudent mail failed for ' + made.regNumber + ': ' + (mailErr && mailErr.message ? mailErr.message : mailErr)); }
  return { ok: true, regNumber: made.regNumber, emailed: !!sent, message: sent ? 'Student added. Sign-in details sent to ' + made.email + '.' : 'Student added, but the email could not be sent. Use Reset PW to send sign-in details again.' };
}
function api_addStudent() { var a = arguments; return withScriptLock_(function () { return api_addStudent_locked_.apply(null, a); }, 30000); }

/* ---- CSV import of students (PG Coordinator) ---- */
var STUDENT_IMPORT_MAX = 60;
var STUDENT_IMPORT_ALIASES = {
  regNumber: ['reg', 'regnumber', 'regno', 'registrationnumber', 'matricnumber', 'matricno', 'regnum'], surname: ['surname', 'lastname', 'familyname'],
  firstName: ['firstname', 'givenname', 'forename'], otherNames: ['othernames', 'othername', 'middlename', 'middlenames'], gender: ['gender', 'sex'],
  phoneNumber: ['phonenumber', 'phone', 'mobile', 'phoneno', 'mobilenumber'], email: ['email', 'emailaddress', 'mail'],
  faculty: ['faculty'], department: ['department', 'dept'], programme: ['programme', 'program'], specialisation: ['specialisation', 'specialization']
};
function parseCsv_(text) {
  var s = String(text || '').replace(/^\uFEFF/, ''), first = s.split(/\r?\n/)[0] || '';
  var delim = ',', best = (first.match(/,/g) || []).length;
  [';', '\t'].forEach(function (d) { var n = first.split(d).length - 1; if (n > best) { best = n; delim = d; } });
  var rows = [], row = [], cur = '', q = false;
  for (var i = 0; i < s.length; i++) {
    var c = s.charAt(i);
    if (q) { if (c === '"') { if (s.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s.charAt(i + 1) === '\n') i++; row.push(cur); cur = ''; if (row.join('').trim() !== '') rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.join('').trim() !== '') rows.push(row);
  return rows;
}
/** Default faculty/department for rows that leave them blank: Faculty of Physical Sciences / Physics. */
function defaultFacDep_() {
  var d = readFacDep_(), f = FACULTY_PHYSICAL_SCIENCES, depts = d.map[f] || [], dep = '';
  depts.forEach(function (x) { if (!dep && /^physics$/i.test(x)) dep = x; });
  depts.forEach(function (x) { if (!dep && /physics/i.test(x)) dep = x; });
  return { faculty: f, department: dep };
}
function matchList_(list, v) { var k = String(v || '').trim().toLowerCase(), hit = ''; list.forEach(function (x) { if (x.toLowerCase() === k) hit = x; }); return hit; }
function importPrepare_(token, csvText) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can import students.');
  var table = parseCsv_(csvText);
  if (table.length < 2) throw new Error('The file needs a header row and at least one student row.');
  var head = table[0].map(normKey_), map = {};
  Object.keys(STUDENT_IMPORT_ALIASES).forEach(function (f) {
    for (var c = 0; c < head.length; c++) if (STUDENT_IMPORT_ALIASES[f].indexOf(head[c]) !== -1) { map[f] = c; return; }
  });
  ['regNumber', 'surname', 'firstName', 'gender', 'phoneNumber', 'email', 'programme', 'specialisation'].forEach(function (f) {
    if (map[f] === undefined) throw new Error('Column missing from the file: ' + f + '. Download the template to see the expected columns.');
  });
  var rows = table.slice(1);
  if (rows.length > STUDENT_IMPORT_MAX) throw new Error('Import at most ' + STUDENT_IMPORT_MAX + ' students at a time (this file has ' + rows.length + '). Split it into smaller files.');
  return { user: user, map: map, rows: rows, dflt: defaultFacDep_() };
}

/** CSV import. Parsing and checks run under one short lock; then each account is created under its own short lock and its
 *  one-time-password email is sent after that lock is released, so a 60-row file never keeps everyone else waiting. */
function api_importStudents(token, csvText) {
  var ctx = withScriptLock_(function () { return importPrepare_(token, csvText); }, 30000);
  var map = ctx.map, rows = ctx.rows, dflt = ctx.dflt, added = [], failed = [], emailed = 0;
  rows.forEach(function (r, i) {
    var cell = function (f) { return map[f] === undefined ? '' : String(r[map[f]] === undefined ? '' : r[map[f]]).trim(); };
    var line = i + 2, reg = cell('regNumber').replace(/^UA\/PG/i, 'UA/pg');
    try {
      var g = cell('gender').toLowerCase();
      var made = withScriptLock_(function () { return createStudentAccount_(ctx.user, {
        regNumber: reg, surname: cell('surname'), firstName: cell('firstName'), otherNames: cell('otherNames'),
        gender: g === 'male' || g === 'm' ? 'Male' : (g === 'female' || g === 'f' ? 'Female' : cell('gender')),
        phoneNumber: cell('phoneNumber'), email: cell('email'),
        faculty: cell('faculty') || dflt.faculty, department: cell('department') || dflt.department,
        programme: matchList_(CFG.PROGRAMMES, cell('programme')) || cell('programme'),
        specialisation: matchList_(CFG.SPECIALISATIONS, cell('specialisation')) || cell('specialisation')
      }, 'Imported from CSV'); }, 30000);   // one short lock per account
      added.push({ regNumber: made.regNumber, name: made.firstName + ' ' + made.surname });
      try { if (notifyStudentAccountCreated_(made)) emailed++; } catch (e) { Logger.log('import mail ' + made.regNumber + ': ' + e); }
    } catch (e) { failed.push({ row: line, regNumber: reg, error: String((e && e.message) || e) }); }
  });
  try { withScriptLock_(function () { logAudit_(ctx.user.id, ctx.user.regNumber, 'IMPORT_STUDENTS', 'Students', added.length + ' added, ' + failed.length + ' failed'); }, 30000); } catch (e) { Logger.log('import audit: ' + e); }
  return { ok: true, added: added, failed: failed, emailed: emailed };
}

function api_removeStudent_locked_(token, regNumber) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can remove students.');
  var reg = String(regNumber || '').trim();
  if (String(reg) === String(user.regNumber)) throw new Error('You cannot remove your own record.');
  var student = studentByReg_(reg);
  var account = userByRegExact_(reg);
  if (!student && !account) throw new Error('Student not found.');
  var removedSubs = removeWhere_('Submissions', function (r) { return String(r.regNumber) === reg; });
  if (student) removeWhere_('Students', function (r) { return String(r.regNumber) === reg; });
  if (account) removeWhere_('Users', function (r) { return String(r.regNumber) === reg; });
  var name = student ? fullNameOf_(student) : (account ? account.fullName : reg);
  logAudit_(user.id, user.regNumber, 'REMOVE_STUDENT', reg,
    'Removed ' + name + (removedSubs ? ' · ' + removedSubs + ' submission(s) removed' : ''));
  return { ok: true, message: name + ' removed.' };
}
function api_removeStudent() { var a = arguments; return withScriptLock_(function () { return api_removeStudent_locked_.apply(null, a); }, 30000); }

/* ---- Coordinator: correct a student's registration number from the dashboard ----
 *  changeRegNumber() earlier in this file is the single source of truth for the cascade across Users, Students and
 *  every linked tab. This endpoint only adds authentication, the coordinator role check, a read-only-preview guard
 *  and the 30-second lock. It always applies the change (dryRun = false); the dashboard confirms first and then
 *  shows the returned cell counts. */
function api_changeStudentRegNumber_l(token, oldReg, newReg) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can change registration numbers.');
  assertWritable_();
  var report = changeRegNumber(oldReg, newReg, false);
  return { ok: true, from: report.from, to: report.to, total: report.total, cells: report.cells };
}
function api_changeStudentRegNumber() { return L_(api_changeStudentRegNumber_l, arguments); }

/* ---- Sheet-driven staff import — the Staff tab is the source of truth ----
 * Paste the roster (e.g. an exported staff list) into the Staff tab and run
 * importStaff() from the Apps Script editor. Column headers are matched
 * fuzzily and renamed to the canonical Staff fields; roles are normalised;
 * ACA staff get portal logins with a random one-time password that is emailed to them
 * (firstLogin forces a change at sign-in). */

var STAFF_HEADER_ALIASES = {
  id: ['id', 'staff id', 'staff code', 'staff no', 'staff number', 'aca no', 'aca number'],
  fullName: ['name', 'full name', 'staff name', 'fullname', 'name of staff'],
  email: ['email', 'email address', 'e mail', 'mail', 'official email'],
  rank: ['rank', 'title', 'position', 'designation', 'grade'],
  specialisation: ['specialisation', 'specialization', 'speciality', 'specialty', 'research area', 'area of specialisation', 'area of specialization'],
  role: ['role', 'portal role', 'user role', 'access role'],
  active: ['active', 'is active', 'status', 'enabled'],
  createdAt: ['created at', 'created', 'date created', 'date added', 'date joined', 'joined']
};
var STAFF_ROLE_ALIASES = {
  'pg coordinator': 'PG_Coordinator', 'coordinator': 'PG_Coordinator',
  'hod': 'HoD', 'head of department': 'HoD', 'head department': 'HoD',
  'submission inspector': 'Submission_Inspector', 'compliance inspector': 'Submission_Inspector',
  'compliance': 'Submission_Inspector', 'inspector': 'Submission_Inspector',
  'staff': 'Staff', 'lecturer': 'Staff', 'supervisor': 'Staff', 'academic': 'Staff',
  'student': 'Student'
};
/** Lowercase + strip punctuation: "e-mail ", "Full_Name" → "e mail" / "full name". */
function normHeader_(v) {
  return String(v === undefined || v === null ? '' : v).toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}
/** Header-matching key: normHeader_ without spaces, so "createdAt", "created at"
 *  and "Created-At" all collapse to "createdat" and hit the same alias. */
function normKey_(v) { return normHeader_(v).replace(/ /g, ''); }
/** Map a free-text role note ("PG Coordinator", "Compliance Inspector", "HoD")
 *  onto CFG.ROLES; null when the value is not a role at all (e.g. "Dr.", a
 *  specialisation, a phone number). Exact alias table first, then substrings. */
function normalizeRole_(v) {
  var n = normHeader_(v);
  if (!n) return null;
  if (STAFF_ROLE_ALIASES[n]) return STAFF_ROLE_ALIASES[n];
  if (n.indexOf('coordinator') !== -1) return 'PG_Coordinator';
  if (n.indexOf('head of dep') !== -1 || n.indexOf('head dept') !== -1 || n === 'hod') return 'HoD';
  if (n.indexOf('inspector') !== -1) return 'Submission_Inspector';
  if (n.indexOf('academic') !== -1 || n.indexOf('lecturer') !== -1 || n.indexOf('supervisor') !== -1) return 'Staff';
  return null;
}
/** Derive a Staff.rank from the person's name when the tab has no rank column:
 *  "Prof. A.D.A Buba" → Professor; "Dr. …" → Dr.; "Mr./Mrs./Ms./Engr. …" kept. */
function staffRankFromName_(name) {
  var n = String(name || '').trim();
  if (/^(professor|prof)\.?\b/i.test(n)) return 'Professor';
  if (/^dr\.?\b/i.test(n)) return 'Dr.';
  if (/^engr\.?\b/i.test(n)) return 'Engr.';
  var m = /^(mr|mrs|ms|miss)\.?\b/i.exec(n);
  if (m) return m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() + '.';
  return '';
}
/** Parse an "active" cell: true/false/'yes'/'no'/'inactive'…; null = blank
 *  (the importer treats blank as ACTIVE — a freshly pasted roster is live). */
function staffActiveValue_(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (v === true || v === false) return v;
  if (typeof v === 'number') return v !== 0;
  var n = normHeader_(v);
  if (n === 'false' || n === '0' || n === 'no' || n === 'inactive' || n === 'disabled') return false;
  if (n === 'true' || n === '1' || n === 'yes' || n === 'active' || n === 'enabled') return true;
  return null;
}
function colLetter_(i) { return String.fromCharCode(65 + Math.max(0, Math.min(25, i))); }

/** Match the Staff tab's header row (and, by values, its role column) onto the
 *  canonical Staff fields. Non-destructive: renames happen later in importStaff.
 *  Returns { map, warnings, demoteCi? } — demoteCi is a header cell to blank
 *  because its column lost the "role" name to a value-detected role column. */
function detectStaffColumns_(headersRaw, values) {
  var canon = ['id', 'fullName', 'email', 'rank', 'specialisation', 'role', 'active', 'createdAt'];
  var map = {}, used = {}, warnings = [], demoteCi;
  if (headersRaw.some(function (c) { return validateStaffId_(String(c || '').trim().toUpperCase()); })) {
    throw new Error('The Staff tab\u2019s FIRST ROW looks like data (an ACA staff ID), not headers. ' +
      'Insert a header row on top — e.g. id, fullName, email, role — so the column names survive the paste, then re-run importStaff().');
  }
  var aliasNorm = {};
  canon.forEach(function (f) { aliasNorm[f] = (STAFF_HEADER_ALIASES[f] || []).map(normKey_); });
  headersRaw.forEach(function (h, ci) {
    var nk = normKey_(h);
    if (!nk) return;
    for (var i = 0; i < canon.length; i++) {
      var f = canon[i];
      if (map[f] === undefined && aliasNorm[f].indexOf(nk) !== -1) { map[f] = ci; used[ci] = f; return; }
    }
  });
  // Positional fallback (A=id, B=fullName, C=email) — only into EMPTY-header columns.
  [['id', 0], ['fullName', 1], ['email', 2]].forEach(function (pair) {
    var f = pair[0], ci = pair[1];
    if (map[f] !== undefined || used[ci] || ci >= headersRaw.length) return;
    if (String(headersRaw[ci] || '').trim() !== '') return;
    map[f] = ci; used[ci] = f;
    warnings.push('Unnamed column ' + colLetter_(ci) + ' treated as ' + f + '.');
  });
  // Role column by values (>=75% of non-empty cells map to a known role). Runs when
  // there is NO role header, or when the role column exists but is EMPTY - a pasted
  // role note that landed in a free-text column (e.g. specialisation) then wins.
  var roleHeaderCi = map.role, headerRoleEmpty = true;
  if (roleHeaderCi !== undefined) {
    for (var r = 1; r < values.length; r++) {
      var rv = values[r][roleHeaderCi];
      if (rv !== '' && rv !== null && rv !== undefined) { headerRoleEmpty = false; break; }
    }
  }
  if (headerRoleEmpty) {
    var best = -1, bestCi = -1;
    for (var ci = 0; ci < headersRaw.length; ci++) {
      if (used[ci] && used[ci] !== 'rank' && used[ci] !== 'specialisation') continue;
      var nonEmpty = 0, roleish = 0;
      for (var r = 1; r < values.length; r++) {
        var v = values[r][ci];
        if (v === '' || v === null || v === undefined) continue;
        nonEmpty++;
        if (normalizeRole_(v)) roleish++;
      }
      if (nonEmpty && roleish / nonEmpty >= 0.75 && roleish / nonEmpty > best) { best = roleish / nonEmpty; bestCi = ci; }
    }
    if (bestCi !== -1) {
      var was = used[bestCi];
      if (was) { delete map[was]; warnings.push('Column ' + colLetter_(bestCi) + ' contains roles \u2014 used as the role column instead of "' + was + '".'); }
      else warnings.push('Column ' + colLetter_(bestCi) + ' (' + (String(headersRaw[bestCi] || '').trim() || 'blank header') + ') treated as role.');
      if (roleHeaderCi !== undefined && roleHeaderCi !== bestCi) demoteCi = roleHeaderCi;   // old empty role column loses its header
      map.role = bestCi; used[bestCi] = 'role';
    }
  }
  // A "rank" column that actually holds phone numbers (pasted phone column landing
  // on rank) → unmap it; rank is then derived from each name.
  if (map.rank !== undefined) {
    var nonEmpty = 0, phoneish = 0;
    for (var r = 1; r < values.length; r++) {
      var cell = values[r][map.rank];
      if (cell === '' || cell === null || cell === undefined) continue;
      nonEmpty++;
      var digits = String(cell).replace(/[^0-9]/g, '');
      if (digits.length >= 7 && digits.length <= 15 && String(cell).indexOf('@') === -1) phoneish++;
    }
    if (nonEmpty && phoneish / nonEmpty >= 0.75) {
      var rankCi = map.rank;
      delete map.rank;
      warnings.push('Column ' + colLetter_(rankCi) + ' holds phone numbers \u2014 not stored; rank is derived from names.');
    }
  }
  headersRaw.forEach(function (h, ci) {
    if (!used[ci]) warnings.push('Column ' + colLetter_(ci) + ' (' + (String(h || '').trim() || 'blank header') + ') is not stored \u2014 no matching Staff field.');
  });
  return { map: map, warnings: warnings, demoteCi: demoteCi };
}

/**
 * SHEET-DRIVEN STAFF IMPORT — the Staff tab is the source of truth. Run from
 * the Apps Script editor (no arguments): importStaff()
 *
 * 1. Matches the tab's headers fuzzily onto the Staff fields (id, fullName,
 *    email, rank, specialisation, role, active, createdAt) and renames the
 *    matched cells to those canonical names — so a straight paste of an
 *    exported roster (Id | name | email | Phone | role-note) just works.
 * 2. Normalises each row: rank derived from the name when missing, active
 *    blank → TRUE, role notes ("PG Coordinator", "HoD", "Compliance
 *    Inspector") mapped onto CFG.ROLES.
 * 3. Reconciles Users logins for every ACA staff ID: creates missing logins
 *    with a random one-time password that is emailed (firstLogin forces a
 *    password change), syncs fullName/email/role, reactivates, and finally
 *    deactivates ACA logins that the Staff tab no longer backs (PG_Coordinator
 *    / HoD accounts are NEVER deactivated — a warning is raised instead).
 *
 * Idempotent: re-running against an unchanged tab makes no writes.
 */
function importStaff() {
  return withScriptLock_(function () { return importStaff_locked_(); }, 60000);
}
function importStaff_locked_() {
  var now = nowIso_();
  var sheet = getSheet_('Staff');
  var values = sheet.getDataRange().getValues();
  var headersRaw = (values[0] || []).map(function (h) { return String(h); });
  var summary = {
    ok: true, rows: 0, staffRowsCreated: 0, staffRowsUpdated: 0,
    loginsCreated: 0, loginsEmailed: 0, loginsSynced: 0, loginsReactivated: 0, loginsDeactivated: 0,
    skipped: [], warnings: []
  };
  var hasData = values.length >= 2 && values.slice(1).some(function (r) {
    return r.join('').toString().replace(/\s/g, '') !== '';
  });
  if (!hasData) {
    summary.warnings.push('The Staff tab has no data rows \u2014 nothing imported.');
    logImportSummary_(summary);
    return summary;
  }

  var det = detectStaffColumns_(headersRaw, values);   // throws if row 1 is data
  var map = det.map;
  summary.warnings = det.warnings;

  // 1. Rename matched header cells to the canonical field names.
  Object.keys(map).forEach(function (f) {
    var ci = map[f];
    if (String(sheet.getRange(1, ci + 1).getValue()) !== f) sheet.getRange(1, ci + 1).setValue(f);
  });
  if (det.demoteCi !== undefined && String(sheet.getRange(1, det.demoteCi + 1).getValue()) !== '') {
    sheet.getRange(1, det.demoteCi + 1).setValue('');   // vacated role header; sheetHeaders_ recycles the column
  }
  invalidateTable_('Staff');
  var headers = sheetHeaders_('Staff');   // appends any missing canonical columns (incl. role)
  var rows = readTable_('Staff');
  summary.rows = rows.length;

  var roleColFound = map.role !== undefined;
  if (!roleColFound) summary.warnings.push('No role column found \u2014 every row defaults to role "Staff".');
  var warnedOnce = {};
  var warnOnce = function (msg) { if (!warnedOnce[msg]) { warnedOnce[msg] = 1; summary.warnings.push(msg); } };
  // Field accessor reads ONLY mapped columns — an unmapped canonical field (e.g. a
  // "rank" column that turned out to hold phone numbers) contributes nothing.
  var presentAca = {};

  // 2. Normalise + upsert every roster row in place (by physical row number).
  rows.forEach(function (row) {
    var fld = function (f) {
      if (map[f] === undefined) return '';
      var v = row[f];
      return String(v === undefined || v === null ? '' : v).trim();
    };
    var rawId = fld('id');
    var id = rawId.toUpperCase();
    var name = fld('fullName');
    var email = fld('email');
    var role = roleColFound ? (normalizeRole_(fld('role')) || 'Staff') : 'Staff';
    if (roleColFound && fld('role') && !normalizeRole_(fld('role'))) {
      warnOnce('Unrecognised role "' + fld('role') + '" (row ' + row._row + ') \u2014 defaults to Staff.');
    }
    var activeVal = staffActiveValue_(map.active === undefined ? '' : row.active);
    var active = activeVal === null ? true : activeVal;
    var idIsAca = validateStaffId_(id);
    if (idIsAca) presentAca[id] = active;   // even for rows skipped below (never deactivate on a bad name)

    if (name.length < 2) { summary.skipped.push({ row: row._row, id: id || '(blank)', reason: 'Missing name' }); return; }
    if (id && !idIsAca && !/^Stf\d+$/.test(id)) {
      summary.skipped.push({ row: row._row, id: id, reason: 'Bad staff ID (expected ACA + 3\u20134 digits, or Stf##)' });
      return;
    }
    var hadId = rawId !== '';
    if (!hadId) {
      id = nextId_('Staff');
      summary.warnings.push('Row ' + row._row + ' (' + name + ') has no staff ID \u2014 assigned ' + id + '; portal logins need an ACA ID.');
    }

    var want = {
      id: id,
      fullName: name,
      email: email,
      rank: fld('rank') || staffRankFromName_(name),
      specialisation: fld('specialisation'),
      active: active,
      createdAt: fld('createdAt') || now,
      role: role
    };
    var patch = {};
    Object.keys(want).forEach(function (f) {
      var cur = row[f];
      var same = f === 'active'
        ? !(cur === '' || cur === undefined || cur === null) && toBool_(cur) === active
        : String(cur === undefined || cur === null ? '' : cur).trim() === String(want[f]);
      if (!same) patch[f] = want[f];
    });
    if (Object.keys(patch).length) {
      writeRowPatch_(sheet, headers, row._row, patch);
      invalidateTable_('Staff');
      if (patch.id && !hadId) summary.staffRowsCreated++; else summary.staffRowsUpdated++;
    }
    if (idIsAca) {
      row.__importId = id;
      row.__importName = name;
      row.__importEmail = email;
      row.__importRole = role;
    }
  });

  // 3. Reconcile portal logins for every valid ACA roster row.
  rows.forEach(function (row) {
    var id = row.__importId;
    if (!id) return;
    var name = row.__importName, email = row.__importEmail, role = row.__importRole;
    var u = findWhere_('Users', function (x) { return String(x.regNumber) === id; });
    if (u && u.role === 'SuperAdmin') return;   // Super Admin logins are never managed by the Staff roster
    if (!u) {
      if (!validateEmail_(email)) { summary.skipped.push({ id: id, reason: 'No login created \u2014 missing/invalid email' }); return; }
      if (findWhere_('Users', function (x) { return String(x.email || '').toLowerCase() === email.toLowerCase(); })) {
        summary.warnings.push('No login for ' + id + ' \u2014 email ' + email + ' already belongs to another account.');
        return;
      }
      var salt = makeSalt_(), tempPw = genTempPassword_();
      appendRow_('Users', {
        regNumber: id, email: email,
        passwordHash: hashPassword_(tempPw, salt), salt: salt,
        role: role, fullName: name, firstLogin: true, active: true, status: 'Approved', createdAt: now
      });
      summary.loginsCreated++;
      if (notifyStaffLogin_(email, name, id, role, tempPw)) summary.loginsEmailed++;
      else summary.warnings.push('Login created for ' + id + ' but the email with the one-time password was not sent \u2014 they can use Forgot password.');
      return;
    }
    var up = {};
    if (String(u.fullName || '').trim() !== name) up.fullName = name;
    if (validateEmail_(email) &&
        String(u.email || '').toLowerCase() !== email.toLowerCase() &&
        !findWhere_('Users', function (x) { return x !== u && String(x.email || '').toLowerCase() === email.toLowerCase(); })) {
      up.email = email;
    }
    var protectedRole = u.role === 'PG_Coordinator' || u.role === 'HoD';
    var targetRole = (protectedRole && role === 'Staff') ? String(u.role) : role;
    if (targetRole !== String(u.role || '')) up.role = targetRole;
    else if (protectedRole && role === 'Staff') {
      warnOnce('Login ' + id + ' keeps its ' + u.role + ' role (the roster row has no role note).');
    }
    if (String(u.status || '') !== 'Approved') up.status = 'Approved';
    if (!toBool_(u.active)) up.active = true;
    if (Object.keys(up).length) {
      updateRow_('Users', u.id, up);
      summary.loginsSynced++;
      if (up.active === true) summary.loginsReactivated++;
    }
  });

  // 4. Deactivate ACA logins the Staff tab no longer backs (missing or inactive row).
  if (Object.keys(presentAca).length) {
    filterWhere_('Users', function (u) { return validateStaffId_(String(u.regNumber || '').trim()); }).forEach(function (u) {
      var key = String(u.regNumber).trim();
      if (presentAca[key] === true) return;
      var r = String(u.role || '');
      if (r === 'SuperAdmin') return;   // never deactivate a Super Admin: it is not listed in the Staff tab
      if (r === 'PG_Coordinator' || r === 'HoD') {
        warnOnce('Login ' + key + ' (' + r + ') is ' + (presentAca[key] === false ? 'inactive in the Staff tab' : 'missing from the Staff tab') +
          ' but was NOT deactivated (protected role \u2014 review it manually).');
        return;
      }
      if (toBool_(u.active)) { updateRow_('Users', u.id, { active: false }); summary.loginsDeactivated++; }
    });
  } else {
    summary.warnings.push('No valid ACA rows found in the Staff tab \u2014 login deactivation skipped (re-run after fixing the roster).');
  }

  clearTableCache_('Staff');
  logImportSummary_(summary);
  return summary;
}
function logImportSummary_(s) {
  Logger.log('importStaff \u2192 rows: ' + s.rows +
    ' | staff rows created/updated: ' + s.staffRowsCreated + '/' + s.staffRowsUpdated +
    ' | logins created (emailed ' + s.loginsEmailed + ')/synced/reactivated/deactivated: ' + s.loginsCreated + '/' + s.loginsSynced + '/' + s.loginsReactivated + '/' + s.loginsDeactivated);
  s.warnings.forEach(function (w) { Logger.log('  ! ' + w); });
  s.skipped.forEach(function (x) { Logger.log('  - skipped: ' + JSON.stringify(x)); });
  try {
    logAudit_('system', 'import', 'IMPORT_STAFF', 'Staff',
      'rows=' + s.rows + ', staff created/updated=' + s.staffRowsCreated + '/' + s.staffRowsUpdated +
      ', logins created/synced/deactivated=' + s.loginsCreated + '/' + s.loginsSynced + '/' + s.loginsDeactivated);
  } catch (e) {}
}

/* =========================== 8. SUPERVISOR ASSIGNMENT =========================== */

function api_assignSupervisors_locked_(token, regNumber, mainSupervisorId, coSupervisorId, secondCoSupervisorId, reason) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'HoD'], 'Only the PG Coordinator or HoD can assign supervisors.');
  if (!regNumber) throw new Error('Reg number required.');
  var student = studentByReg_(regNumber);
  if (!student) throw new Error('Student not found.');
  if (mainSupervisorId && !findById_('Staff', mainSupervisorId)) throw new Error('Main supervisor not found in Staff list.');
  if (coSupervisorId && !findById_('Staff', coSupervisorId)) throw new Error('Co-supervisor not found in Staff list.');
  if (secondCoSupervisorId && !isPhd_(student.programme)) throw new Error('Co-supervisor II can only be assigned to a PhD student.');
  if (secondCoSupervisorId && !findById_('Staff', secondCoSupervisorId)) throw new Error('Co-supervisor II not found in Staff list.');
  var ids = [mainSupervisorId || '', coSupervisorId || '', secondCoSupervisorId || ''].filter(Boolean);
  for (var i = 0; i < ids.length; i++) for (var j = i + 1; j < ids.length; j++) {
    if (String(ids[i]) === String(ids[j])) throw new Error('Each supervisor role must be a different person.');
  }
  var co2 = isPhd_(student.programme) ? (secondCoSupervisorId || '') : '';
  var patch = { mainSupervisorId: mainSupervisorId || '', coSupervisorId: coSupervisorId || '', coSupervisor2Id: co2, updatedAt: nowIso_() };
  var oldIds = supervisorIdsFor_(student);
  var supChanges = [[supRoleLabel_(student, 0), student.mainSupervisorId, mainSupervisorId || ''], [supRoleLabel_(student, 1), student.coSupervisorId, coSupervisorId || ''], [supRoleLabel_(student, 2), co2IdFor_(student), co2]]
    .filter(function (c) { return String(c[1] || '') !== String(c[2] || ''); });
  reason = String(reason || '').trim().slice(0, 300);
  if (!reason && BULK_QUIET_) reason = 'Bulk assignment';
  if (supChanges.some(function (c) { return c[1]; }) && reason.length < 5) throw new Error('Give a reason for replacing or removing a supervisor (for example: sabbatical, resignation, conflict of interest, or student request).');
  updateRow_('Students', student.id, patch);
  supChanges.forEach(function (c) { supHistoryAdd_(student.regNumber, c[0], c[1], staffNameOf_(c[1]), c[2], staffNameOf_(c[2]), reason, user.fullName); });
  if (mainSupervisorId && stageIdx_(student.currentStage) <= stageIdx_('3 - Supervisor Allocation')) { try { advanceStageTo_(student, S_.TITLE, 'supervisors assigned'); } catch (e) { Logger.log(e); } }
  var mainName = mainSupervisorId ? (findById_('Staff', mainSupervisorId) || {}).fullName || '' : 'None';
  var coName = coSupervisorId ? (findById_('Staff', coSupervisorId) || {}).fullName || '' : 'None';
  var co2Name = co2 ? (findById_('Staff', co2) || {}).fullName || '' : 'None';
  logAudit_(user.id, user.regNumber, 'ASSIGN_SUPERVISORS', regNumber, 'Main: ' + mainName + ', ' + supRoleLabel_(student, 1) + ': ' + coName + ', ' + supRoleLabel_(student, 2) + ': ' + co2Name);
  notifyStudent_(regNumber, 'Supervisors assigned', 'Main supervisor: ' + supLabel_(mainSupervisorId) + '\n' + supRoleLabel_(student, 1) + ': ' + supLabel_(coSupervisorId) + (co2 ? '\n' + supRoleLabel_(student, 2) + ' (PhD): ' + supLabel_(co2) : ''));
  notifySupervisors_(student, student.mainSupervisorId, student.coSupervisorId, student.coSupervisor2Id, mainSupervisorId, coSupervisorId, co2);
  try { var fresh = findById_('Students', student.id); intentsResyncSupervisors_(fresh, user); } catch (e) { Logger.log('intent resync: ' + e); }
  return { ok: true, _syncReg: String(regNumber), _oldEmails: supervisorEmails_(oldIds) };
}
function api_assignSupervisors() {
  var a = arguments, res = withScriptLock_(function () { return api_assignSupervisors_locked_.apply(null, a); }, 30000);
  try { syncStudentFileAccess_(res._syncReg, res._oldEmails); } catch (e) { Logger.log('sync after assign: ' + e); }
  return { ok: true };
}

/** 10b exists only for PhD students; everyone else skips it between the first internal exam and stage 11. */
function assertStageAllowedForStudent_(student, stage) {
  if (stage === S_.SECOND_INTERNAL && !isPhd_(student.programme))
    throw new Error('The second internal examination is a PhD-only stage. ' + (student.fullName || student.regNumber) + ' is on ' + (student.programme || 'a non-PhD') + ' programme.');
}
function api_updateStudentStage_locked_(token, regNumber, stage) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can update the stage.');
  if (CFG.JOURNEY_STAGES.indexOf(stage) === -1) throw new Error('Invalid stage.');
  var student = studentByReg_(regNumber);
  if (!student) throw new Error('Student not found.');
  assertStageAllowedForStudent_(student, stage);
  updateRow_('Students', student.id, { currentStage: stage, updatedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'UPDATE_STAGE', regNumber, stage);
  notifyStudent_(regNumber, 'Journey stage updated', 'Your postgraduate journey stage is now: ' + stage + '.');
  return { ok: true };
}

/* ---- bulk actions for the PG Coordinator ---- */
function api_bulkUpdateStage_l(token, regs, stage) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can update stages.');
  regs = (regs || []).map(String).slice(0, 200);
  if (!regs.length) throw new Error('Select at least one student.');
  if (CFG.JOURNEY_STAGES.indexOf(stage) === -1) throw new Error('Choose a valid stage.');
  var ok = 0, failed = [];
  regs.forEach(function (r) { try { api_updateStudentStage_locked_(token, r, stage); ok++; } catch (e) { failed.push({ regNumber: r, error: String((e && e.message) || e) }); } });
  logAudit_(user.id, user.regNumber, 'BULK_STAGE', 'Students', ok + ' students -> ' + stage);
  return { updated: ok, failed: failed };
}
function api_bulkUpdateStage() { return L_(api_bulkUpdateStage_l, arguments); }
/** Assigns the chosen supervisor(s) to many students. A blank choice keeps each student's existing supervisor in that role.
 *  Co-supervisor II is PhD-only: non-PhD students are skipped for that slot with a warning. */
function api_bulkAssignSupervisors_l(token, regs, mainId, coId, secondCoSupervisorId) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Only the PG Coordinator or HoD can assign supervisors.');
  regs = (regs || []).map(String).slice(0, 100);
  if (!regs.length) throw new Error('Select at least one student.');
  if (!mainId && !coId && !secondCoSupervisorId) throw new Error('Choose at least one supervisor.');
  var ok = [], failed = [], warnings = [], sync = [], names = {};
  var co2Regs = [];
  BULK_QUIET_ = true;
  try {
    regs.forEach(function (r) {
      try {
        var stu = studentByReg_(r);
        if (!stu) throw new Error('Student not found.');
        var phd = isPhd_(stu.programme);
        if (secondCoSupervisorId && !phd) warnings.push({ regNumber: r, error: 'Co-supervisor II is PhD-only; skipped for ' + (stu.programme || 'this programme') + '.' });
        var res = api_assignSupervisors_locked_(token, r, mainId || stu.mainSupervisorId || '', coId || stu.coSupervisorId || '', phd ? secondCoSupervisorId || '' : '');
        ok.push(r); sync.push({ reg: res._syncReg, old: res._oldEmails }); names[r] = fullNameOf_(stu);
        if (phd && secondCoSupervisorId) co2Regs.push(r);
      } catch (e) { failed.push({ regNumber: r, error: String((e && e.message) || e) }); }
    });
  } finally { BULK_QUIET_ = false; }
  var allPhd = ok.length > 0 && ok.every(function (r) { var st0 = studentByReg_(r && r.regNumber ? r.regNumber : r); return !!st0 && isPhd_(st0.programme); });
  var coBulkLabel = allPhd ? 'Co-supervisor I' : 'Co-supervisor';
  [[mainId, SUPERVISOR_ROLE_LABELS_[0], ok], [coId, coBulkLabel, ok], [secondCoSupervisorId, SUPERVISOR_ROLE_LABELS_[2], co2Regs]].forEach(function (p) {
    if (!p[0] || !p[2].length) return;
    var st = findById_('Staff', p[0]), su = staffUserFor_(p[0]);
    if (su) addNote_(su.regNumber, 'Assigned as ' + p[1] + ' to ' + p[2].length + ' student(s).');
    if (st && EMAIL_RE.test(String(st.email || ''))) { try { sendPortalMail_({ to: st.email, subject: 'You were assigned ' + p[2].length + ' student(s) as ' + p[1], body: 'Dear ' + st.fullName + ',\n\nYou were assigned as ' + p[1] + ' to:\n\n' + p[2].map(function (r) { return '- ' + names[r] + ' (' + r + ')'; }).join('\n') + '\n\nOpen My Students in the portal for details.' }); } catch (e) {} }
  });
  logAudit_(user.id, user.regNumber, 'BULK_ASSIGN', 'Students', ok.length + ' students');
  return { updated: ok.length, failed: failed, warnings: warnings, _sync: sync };
}
function api_bulkAssignSupervisors() {
  var a = arguments, res = L_(api_bulkAssignSupervisors_l, a), t0 = Date.now();
  (res._sync || []).forEach(function (x) { if (Date.now() - t0 > 200000) return; try { syncStudentFileAccess_(x.reg, x.old); } catch (e) { Logger.log('bulk sync: ' + e); } });
  delete res._sync;
  return res;
}
function api_updateStudentStage() { var a = arguments; return withScriptLock_(function () { return api_updateStudentStage_locked_.apply(null, a); }, 30000); }

/* =========================== 9. PROFILE / PHOTO UPDATE =========================== */

function api_updateProfilePhoto(token, filePayload) {
  var user = requireUser_(token);
  assertWritable_();
  var student = studentByReg_(user.regNumber);
  if (!student) throw new Error('Student profile not found.');
  var fileInfo = savePassportPhoto_(filePayload, user.regNumber);
  // Trash old photo
  if (student.passportFileId) { try { DriveApp.getFileById(student.passportFileId).setTrashed(true); } catch (e) {} }
  updateRow_('Students', student.id, { passportFileId: fileInfo.id, passportUrl: fileInfo.url, updatedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'UPDATE_PHOTO', user.regNumber, 'Profile photo updated');
  return { ok: true, url: fileInfo.url, id: fileInfo.id };
}

function api_updateProfile(token, payload) {
  var user = requireUser_(token);
  var student = studentByReg_(user.regNumber);
  if (!student) throw new Error('Student profile not found.');
  var phone = payload.phoneNumber ? validatePhone_(payload.phoneNumber) : student.phoneNumber;
  if (payload.phoneNumber && !phone) throw new Error('Phone must be exactly 11 digits.');
  updateRow_('Students', student.id, { phoneNumber: phone || student.phoneNumber, updatedAt: nowIso_() });
  return { ok: true };
}

/* =========================== 10. STUDENT DASHBOARD =========================== */

function api_getStudentDashboardBase_(token) {
  var user = requireUser_(token);
  var student = studentByReg_(user.regNumber);
  if (!student) throw new Error('Student profile not found.');
  var mainSup = student.mainSupervisorId ? findById_('Staff', student.mainSupervisorId) : null;
  var coSup = student.coSupervisorId ? findById_('Staff', student.coSupervisorId) : null;
  var coSup2 = co2IdFor_(student) ? findById_('Staff', co2IdFor_(student)) : null;
  var subs = filterWhere_('Submissions', function (s) { return String(s.regNumber) === String(user.regNumber); });
  subs.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  var anns = filterWhere_('Announcements', function (a) { return toBool_(a.active) && annVisibleTo_(a, 'Student'); });
  anns.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return {
    student: {
      regNumber: student.regNumber, surname: '', firstName: '', otherNames: '',
      gender: student.gender, phoneNumber: '', email: student.email,
      faculty: normFaculty_(student.faculty), department: student.department, programme: student.programme,
      specialisation: student.specialisation, passportUrl: '', passportFileId: '',
      currentStage: student.currentStage, yearOfAdmission: academicYearFromReg_(student.regNumber) || student.yearOfAdmission,
      session: studentSession_(student), thesisTitle: student.thesisTitle || '', titleStatus: titleState_(student).status,
      titleOpen: titleState_(student).open, titleLocked: titleState_(student).locked,
      mainSupervisor: mainSup ? { id: mainSup.id, fullName: mainSup.fullName, email: mainSup.email, rank: mainSup.rank } : null,
      coSupervisor: coSup ? { id: coSup.id, fullName: coSup.fullName, email: coSup.email, rank: coSup.rank } : null,
      secondCoSupervisor: coSup2 ? { id: coSup2.id, fullName: coSup2.fullName, email: coSup2.email, rank: coSup2.rank } : null
    },
    submissions: subs.map(function (s) { return { id: s.id, regNumber: s.regNumber, type: s.type, status: s.status, inspectorComments: s.inspectorComments, supervisorNotes: s.supervisorNotes, createdAt: s.createdAt }; }),
    announcements: anns.slice(0, 10).map(annItem_),
    meetings: filterWhere_('Meetings', function (m) { return String(m.regNumber) === String(user.regNumber); }).map(function (m) { var o = stripRow_(m); o.status = o.status || 'Logged'; return o; }).reverse(),
    deadlines: upcomingDeadlines_(),
    seminars: seminarList_(true, user.regNumber),
    requests: filterWhere_('Requests', function (r) { return String(r.regNumber) === String(user.regNumber); }).map(stripRow_).reverse(),
    presentationIntents: presentationIntentsForStudent_(user),
    templates: templatesFor_(),
    examiners: studentExaminers_(student.regNumber),
    examinerReport: externalReportFor_(student.regNumber),
    examinerFeedback: examinerFeedbackForStudent_(student.regNumber),
    documents: documentsForStudent_(user, student),
    downloads: downloadsForStudent_(),
    documentCatalog: documentCatalogPayload_(),
    finalPackage: finalPackageStatus_(student.regNumber),
    stages: CFG.JOURNEY_STAGES,
    timeInfo: timeInfo_(student)
  };
}

/* =========================== 11. SUBMISSIONS =========================== */

/** Stage, programme, feedback trigger and closing stage all come from the one catalogue entry. */
function validateSubmissionStage_(stu, type) {
  var doc = documentByType_(type);
  if (!doc || doc.uploader !== 'Student') throw new Error('That document type is no longer student-uploadable. Use the new document sections.');
  var idx = stageIdx_(stu && stu.currentStage);
  if (idx < 0) throw new Error('Your current journey stage is not set. Ask the PG Coordinator to update it before submitting.');
  if (!docAppliesTo_(doc, stu)) throw new Error('\u201C' + doc.name + '\u201D is not available for your programme.');
  var fbNow = examinerFeedbackForStudent_(stu.regNumber);
  if (docAvailableForStudent_(doc, stu, fbNow)) return;
  var key = documentFeedbackKey_(doc);
  if (key && !feedbackReceived_(fbNow, key))
    throw new Error('\u201C' + doc.name + '\u201D opens when examiner feedback has been received. Check Examiner Feedback on your dashboard.');
  if (doc.closesAt && idx >= stageIdx_(doc.closesAt))
    throw new Error('\u201C' + doc.name + '\u201D must be uploaded before stage \u201C' + doc.closesAt + '\u201D.');
  throw new Error('\u201C' + doc.name + '\u201D opens at stage \u201C' + doc.stage + '\u201D. Complete the earlier steps first, or request a stage update if your stage is wrong.');
}

function api_createSubmission_locked_(token, payload) {
  var user = requireUser_(token);
  assertRole_(user, ['Student'], 'Only students can submit documents.');
  var doc = payload && documentByType_(payload.type);
  if (!doc || doc.uploader !== 'Student') throw new Error('Invalid submission type.');
  var asDraft = payload.asDraft === true || String(payload.asDraft) === 'true';
  var stuForStage = studentByReg_(user.regNumber);
  if (!asDraft) validateSubmissionStage_(stuForStage, payload.type);   // stage rules apply when the draft is submitted
  if (!payload.driveFileUrls) throw new Error('Drive file URL is required.');
  assertUploadLinkKind_(payload.type, payload.driveFileUrls, user);
  var now = nowIso_();
  var url = String(payload.driveFileUrls).trim();
  var row = appendRow_('Submissions', {
    regNumber: user.regNumber,
    type: payload.type,
    driveFileUrls: url,
    status: asDraft ? 'Draft' : 'Submitted',
    inspectorComments: '',
    supervisorNotes: '',
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
    history: pushFileHistory_(null, asDraft ? 'Draft saved' : 'Uploaded', url, payload.fileName, '', user.fullName)
  });
  if (!asDraft) { renameSubmissionFiles_(user.regNumber, payload.type, payload.driveFileUrls); syncStudentFileLink_(user.regNumber, payload.type, payload.driveFileUrls, now); }
  logAudit_(user.id, user.regNumber, asDraft ? 'SAVE_DRAFT' : 'CREATE_SUBMISSION', row.id, 'Type: ' + payload.type);
  return { id: row.id, draft: asDraft };
}
function api_createSubmission() {
  var a = arguments, res = withScriptLock_(function () { return api_createSubmission_locked_.apply(null, a); }, 30000);
  try { var sub = findById_('Submissions', res.id); if (sub && !res.draft) { shareSubmissionFiles_(sub); afterSubmissionSent_(sub); } } catch (e) { Logger.log('share after create: ' + e); }
  return res;
}

function api_listSubmissions(token, filter) {
  var user = requireUser_(token);
  var list;
  if (user.role === 'Student') {
    list = filterWhere_('Submissions', function (s) { return String(s.regNumber) === String(user.regNumber); });
  } else if (user.role === 'Staff') {
    var myStudents = filterWhere_('Students', function (s) { return supOf_(user, s); });
    var regMap = {};
    myStudents.forEach(function (s) { regMap[s.regNumber] = 1; });
    list = filterWhere_('Submissions', function (s) { return regMap[s.regNumber]; });
  } else if (user.role === 'Submission_Inspector') {
    list = readTable_('Submissions').slice();
  } else {
    if (user.role === 'Examiner') return [];   // examiners use api_getExaminerDashboard only
    list = readTable_('Submissions');
  }
  if (user.role !== 'Student') list = list.filter(function (s) { return canSeeSubmission_(user, s); });   // drafts and restricted files stay hidden   // drafts stay private to the student
  list.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return list.map(function (s) {
    var stu = studentByReg_(s.regNumber);
    return {
      id: s.id, regNumber: s.regNumber, type: s.type, status: s.status,
      driveFileUrls: s.driveFileUrls, inspectorComments: s.inspectorComments,
      supervisorNotes: s.supervisorNotes, createdAt: s.createdAt, checklist: s.checklist || '', endorsedBy: s.endorsedBy || '', assignedTo: s.assignedTo || '', assignedName: assignedName_(s.assignedTo), history: parseHist_(s.history), overdue: overdue_(s), checklistItems: checklistFor_(s.type), reviewedBy: s.reviewedBy || '', reviewedAt: s.reviewedAt || '',
      compliance: user.role === 'Student' ? null : parseCompliance_(s.compliance),
      similarity: (user.role === 'Student' || s.similarity === '' || s.similarity === undefined) ? '' : s.similarity, similarityUrl: user.role === 'Student' ? '' : (s.similarityUrl || ''), similarityBy: user.role === 'Student' ? '' : (s.similarityBy || ''), similarityAt: user.role === 'Student' ? '' : (s.similarityAt || ''),
      blockOnFormat: formatBlockOn_(), similarityLimit: similarityLimit_(), similarityTracked: COMPLIANCE_TYPES.indexOf(s.type) !== -1, waitingDays: daysSince_(s.createdAt),
      studentName: (['PG_Coordinator', 'SuperAdmin'].indexOf(user.role) > -1 && stu) ? fullNameOf_(stu) : '', programme: stu ? stu.programme : ''
    };
  });
}

function api_updateSubmissionStatus_locked_(token, submissionId, newStatus, comments, checklist) {
  var user = requireUser_(token);
  assertRole_(user, ['Submission_Inspector', 'PG_Coordinator'], 'You cannot update submission status.');
  if (CFG.SUBMISSION_STATUSES.indexOf(newStatus) === -1) throw new Error('Invalid status.');
  if ((newStatus === 'Rejected' || newStatus === 'Changes Requested') && !String(comments || '').trim()) throw new Error('Comments are required for Rejected / Changes Requested.');
  var sub = findById_('Submissions', submissionId);
  if (!sub) throw new Error('Submission not found.');
  if (isPaymentType_(sub.type) && user.role !== 'PG_Coordinator') throw new Error('Only the PG Coordinator can review payment documents.');
  if (String(sub.status) === 'Draft') throw new Error('This submission is still a draft and has not been sent for review.');
  if (newStatus === 'Approved' && sub.type === 'Final Thesis/Dissertation' && String(getSetting_('REQUIRE_SIMILARITY', 'no')).toLowerCase() === 'yes') {   // optional gate (Config: REQUIRE_SIMILARITY = yes)
    if (sub.similarity === '' || sub.similarity === undefined) throw new Error('Record the similarity result before approving the final thesis.');
    if (parseFloat(sub.similarity) > similarityLimit_()) throw new Error('The similarity (' + sub.similarity + '%) is above the allowed limit of ' + similarityLimit_() + '%. Request changes instead.');
  }
  if (newStatus === 'Approved' && COMPLIANCE_TYPES.indexOf(sub.type) !== -1 && formatBlockOn_()) {   // approval is blocked while the format check lists must-fix issues
    var fc = parseCompliance_(sub.compliance);
    if (!fc || (fc.version || 0) < FORMAT_CHECK_VERSION) fc = processCompliance_(sub, true);
    var fcHigh = (fc.issues || []).filter(function (i) { return i.severity === 'high'; });
    if (fcHigh.length) throw new Error('Approval blocked: the format check lists ' + fcHigh.length + ' must-fix issue(s), e.g. \u201C' + fcHigh[0].category + ': ' + String(fcHigh[0].message).slice(0, 140) + '\u201D. Request changes so the student can fix and resubmit.');
  }
  if (newStatus === 'Rejected' || newStatus === 'Changes Requested') comments = numberIssues_(comments);
  var ticked = []; try { ticked = JSON.parse(checklist || '[]'); } catch (e) {}
  if (newStatus === 'Approved' && ticked.length < checklistFor_(sub.type).length) throw new Error('Tick every checklist item before approving.');
  updateRow_('Submissions', submissionId, { history: pushHistory_(sub, { at: nowIso_(), by: user.fullName, status: newStatus, comments: String(comments || '').trim() }), checklist: JSON.stringify(ticked), status: newStatus, inspectorComments: String(comments || '').trim(), updatedAt: nowIso_(), reviewedBy: user.fullName + ' (' + user.role + ')', reviewedAt: nowIso_() });
  if (newStatus === 'Approved') { try { autoAdvance_(sub); } catch (e) { Logger.log(e); } }
  try { notifyOversight_(sub, newStatus, comments, user); } catch (e) { Logger.log('Oversight mail failed: ' + e); }
  logAudit_(user.id, user.regNumber, 'SUBMISSION_STATUS', submissionId, newStatus + ': ' + (comments || ''));
  // Email the student
  var stuUser = userByRegExact_(sub.regNumber);
  if (stuUser && EMAIL_RE.test(stuUser.email)) {
    sendPortalMail_({
      to: stuUser.email,
      subject: 'Submission Update: ' + sub.type + ' — ' + newStatus,
      body: 'Dear ' + (stuUser.fullName || 'Student') + ',\n\nYour submission "' + sub.type + '" (ID: ' + submissionId + ') status has been updated to: ' + newStatus + '.\n\nComments: ' + (comments || 'None') + '\n\n' + CFG.APP_NAME,
      htmlBody: '<p style="margin:0 0 12px">Dear <strong>' + escHtml_(stuUser.fullName || 'Student') + '</strong>,</p>' +
        '<p>Your submission <strong>' + escHtml_(sub.type) + '</strong> (ID: <code>' + escHtml_(submissionId) + '</code>) status has been updated to:</p>' +
        '<p style="margin:0 0 12px"><span style="display:inline-block;padding:4px 12px;border-radius:6px;background:#d1fae5;color:#047857;font-weight:600">' + escHtml_(newStatus) + '</span></p>' +
        (comments ? '<p><strong>Comments:</strong> ' + escHtml_(comments) + '</p>' : '')
    });
  }
  return { ok: true };
}
/** Bell only: tell the PG Coordinator and HoD when a submission is approved / rejected / etc. */
function notifyOversight_(sub, status, comments, actor) {
  noteOversight_('Submission ' + status + ': ' + sub.type + ' — ' + sub.regNumber,
    actor.fullName + ' (' + actor.role + ') set "' + sub.type + '" by ' + sub.regNumber + ' to ' + status + '. Comments: ' + (comments || 'None'), actor.id);
}
function api_updateSubmissionStatus() { var a = arguments; return withScriptLock_(function () { return api_updateSubmissionStatus_locked_.apply(null, a); }, 30000); }

function api_addSupervisoryNote_locked_(token, submissionId, note) {
  var user = requireUser_(token);
  assertRole_(user, SUPERVISOR_ROLES_, 'You cannot add supervisory notes.');
  if (!String(note || '').trim()) throw new Error('Note text is required.');
  var sub = findById_('Submissions', submissionId);
  if (!sub) throw new Error('Submission not found.');
  if (assignedSupervisor_(user)) {
    var noteStu = studentByReg_(sub.regNumber);
    if (!noteStu || !supOf_(user, noteStu)) throw new Error('Not your student.');
  }
  var existing = String(sub.supervisorNotes || '');
  var stamped = existing + (existing ? '\n' : '') + '[' + user.fullName + ', ' + nowIso_().slice(0, 10) + ']: ' + String(note).trim();
  updateRow_('Submissions', submissionId, { supervisorNotes: stamped, updatedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'SUPERVISORY_NOTE', submissionId, String(note).substring(0, 100));
  return { ok: true };
}
function api_addSupervisoryNote() { var a = arguments; return withScriptLock_(function () { return api_addSupervisoryNote_locked_.apply(null, a); }, 30000); }


/** Once the Coordinator has confirmed a title it is locked until the external defence. A student who must change it sends a request;
 *  approving the request applies the new wording and keeps it confirmed. */
function api_requestTitleChange_l(token, newTitle, reason) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can request a title change.');
  var stu = studentByReg_(user.regNumber);
  if (!stu) throw new Error('Student profile not found.');
  if (!titleState_(stu).locked) throw new Error('Your title is not locked, so you can edit it directly on your dashboard.');
  var t = toTitleText_(newTitle), why = String(reason || '').trim();
  if (t.length < 10) throw new Error('Please enter the full new title (at least 10 characters).');
  if (t.length > 400) throw new Error('The title must be 400 characters or fewer.');
  if (t.toLowerCase() === String(stu.thesisTitle || '').trim().toLowerCase()) throw new Error('That is the same as your current title.');
  if (why.length < 10) throw new Error('Please explain why the title must change (at least 10 characters).');
  if (findWhere_('Requests', function (r) { return String(r.regNumber) === String(user.regNumber) && r.type === 'Title change' && r.status === 'Pending'; })) throw new Error('You already have a title change request awaiting the PG Coordinator.');
  var r = appendRow_('Requests', { regNumber: user.regNumber, type: 'Title change', reason: '[Title] ' + t + '\n[Reason] ' + why.slice(0, 1200), status: 'Pending', decisionNote: '', createdAt: nowIso_(), decidedBy: '', decidedAt: '' });
  logAudit_(user.id, user.regNumber, 'CREATE_REQUEST', r.id, 'Title change');
  notifyCoordinators_('Title change request — ' + user.regNumber, 'Title change request from ' + user.fullName,
    user.fullName + ' (' + user.regNumber + ') asks to change the confirmed title.\nCurrent: ' + stu.thesisTitle + '\nRequested: ' + t + '\nReason: ' + why + '\n\nDecide it on the Coordinator page.');
  return { id: r.id };
}
function api_requestTitleChange() { return L_(api_requestTitleChange_l, arguments); }
/** Portal-bell notes for role users. Notifications to PG Coordinator / HoD are NEVER emailed; account/security
 *  messages are the only exception and must opt in with securityMail: true. */
function noteRoleUsers_(roles, subject, text, exceptId) {
  filterWhere_('Users', function (u) {
    return roles.indexOf(u.role) !== -1 && toBool_(u.active) && String(u.status) === 'Approved' && String(u.id) !== String(exceptId || '');
  }).forEach(function (u) { addNote_(u.regNumber, subject + ': ' + String(text).slice(0, 280)); });
}
function noteOversight_(subject, text, exceptId) { noteRoleUsers_(['PG_Coordinator', 'HoD'], subject, text, exceptId); }
/** Bell only for every active, approved PG Coordinator. mailBody is ignored: role email is off. */
function notifyCoordinators_(subject, note, mailBody) {
  noteRoleUsers_(['PG_Coordinator'], subject, note);
}

/* ---- self-service email change (all roles; the new address must confirm with a code) ---- */
function api_requestEmailChange(token, newEmail) {
  var user = requireUser_(token);
  if (__actor) throw new Error('Email cannot be changed while signed in as another user.');
  var em = cleanEmail_(newEmail);
  if (!validateEmail_(em)) throw new Error('Invalid email address. Use the form name@example.com.');
  if (em === String(user.email || '').toLowerCase()) throw new Error('That is already your email address.');
  if (findWhere_('Users', function (x) { return String(x.email || '').toLowerCase() === em && String(x.id) !== String(user.id); })) throw new Error('That email address is already used by another account.');
  var cache = CacheService.getScriptCache(), n = parseInt(cache.get('emcn_' + user.id) || '0', 10);
  if (n >= 3) throw new Error('Too many requests. Please try again in an hour.');
  cache.put('emcn_' + user.id, String(n + 1), 3600);
  var code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('emc_' + user.id, JSON.stringify({ h: hashCode_(code + ':' + user.id), email: em }), 1800); cache.remove('emca_' + user.id);
  sendPortalMail_({ to: em, subject: 'Confirm your new email address', securityMail: true, body: 'Your confirmation code is ' + code + '. It expires in 30 minutes. If you did not request this change, ignore this email.' });
  return { message: 'A 6-digit code was sent to ' + em + '. Enter it to confirm the change.' };
}
function api_confirmEmailChange(token, code) {
  var user = requireUser_(token), cache = CacheService.getScriptCache(), raw = cache.get('emc_' + user.id), tries = parseInt(cache.get('emca_' + user.id) || '0', 10);
  if (!raw || tries >= 5) throw new Error('The code expired or there were too many attempts. Request a new code.');
  var st = JSON.parse(raw);
  if (!safeEqual_(hashCode_(String(code || '').trim() + ':' + user.id), String(st.h))) { cache.put('emca_' + user.id, String(tries + 1), 1800); throw new Error('Incorrect code.'); }
  if (findWhere_('Users', function (x) { return String(x.email || '').toLowerCase() === st.email && String(x.id) !== String(user.id); })) throw new Error('That email address is already used by another account.');
  var old = String(user.email || '');
  updateRow_('Users', user.id, { email: st.email });
  if (user.role === 'Student') { var stu = studentByReg_(user.regNumber); if (stu) updateRow_('Students', stu.id, { email: st.email, updatedAt: nowIso_() }); }
  else { var sf = findById_('Staff', user.regNumber) || findWhere_('Staff', function (x) { return old && String(x.email || '').toLowerCase() === old.toLowerCase(); }); if (sf) updateRow_('Staff', sf.id, { email: st.email }); }
  cache.remove('emc_' + user.id);
  logAudit_(user.id, user.regNumber, 'CHANGE_EMAIL', user.regNumber, old + ' -> ' + st.email);
  return { ok: true, email: st.email };
}

/* ---- saved templates (reply texts for inquiries/messages; comment snippets for inspectors) ---- */
var TEMPLATE_ROLES = ['Staff', 'PG_Coordinator', 'HoD', 'Submission_Inspector'];
var BUILTIN_TEMPLATES = {
  reply: [
    { title: 'Received', body: 'Thank you for your message. We have received it and will get back to you shortly.' },
    { title: 'More information needed', body: 'Please send us more details about your request, including your registration number and the stage or document concerned, so that we can help.' },
    { title: 'Visit the office', body: 'Please visit the PG Coordinator\u2019s office with the relevant documents so that this can be handled in person.' },
    { title: 'Resolved', body: 'This has been resolved. If you still need help, please send a new inquiry.' }
  ],
  comment: [
    { title: 'Margins', body: 'Page margins do not meet the requirement (left 4.0 cm; top, right and bottom 2.5 cm).' },
    { title: 'Citations missing from references', body: 'Some in-text citations have no matching entry in the reference list.' },
    { title: 'References never cited', body: 'Some entries in the reference list are not cited in the text.' },
    { title: 'Similarity too high', body: 'The similarity index is above the allowed limit. Please revise and attach the new similarity report.' },
    { title: 'Endorsement missing', body: 'The supervisor endorsement is missing. Please attach it.' },
    { title: 'Corrections', body: 'Please address the examiners\u2019 corrections point by point and indicate where each change was made.' }
  ]
};
function api_listTemplates(token) {
  var user = requireUser_(token); assertRole_(user, TEMPLATE_ROLES, 'Templates are not available for your role.');
  var mine = filterWhere_('Templates', function (t) { return String(t.owner) === String(user.regNumber); }).map(function (t) { return { id: t.id, kind: t.kind, title: t.title, body: t.body }; });
  return { builtin: BUILTIN_TEMPLATES, mine: mine };
}
function api_saveTemplate_l(token, kind, title, body) {
  var user = requireUser_(token); assertRole_(user, TEMPLATE_ROLES, 'Templates are not available for your role.');
  kind = String(kind || ''); if (['reply', 'comment'].indexOf(kind) === -1) throw new Error('Invalid template type.');
  var t = String(title || '').replace(/\s+/g, ' ').trim(), b = String(body || '').trim();
  if (t.length < 2 || t.length > 60) throw new Error('Give the template a short title (2\u201360 characters).');
  if (b.length < 5 || b.length > 1500) throw new Error('The template text must be 5\u20131500 characters.');
  var mine = filterWhere_('Templates', function (x) { return String(x.owner) === String(user.regNumber); });
  if (mine.length >= 40) throw new Error('You have 40 saved templates. Delete some before adding more.');
  var r = appendRow_('Templates', { owner: user.regNumber, kind: kind, title: t, body: b, createdAt: nowIso_() });
  return { id: r.id };
}
function api_saveTemplate() { return L_(api_saveTemplate_l, arguments); }
function api_deleteTemplate_l(token, id) {
  var user = requireUser_(token), t = findById_('Templates', id);
  if (!t || String(t.owner) !== String(user.regNumber)) throw new Error('Template not found.');
  removeWhere_('Templates', function (x) { return String(x.id) === String(id); });
  return { ok: true };
}
function api_deleteTemplate() { return L_(api_deleteTemplate_l, arguments); }

/* ---- draft submissions ---- */
function api_submitDraft_l(token, id, url) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can submit documents.');
  var sub = findById_('Submissions', id);
  if (!sub || String(sub.regNumber) !== String(user.regNumber)) throw new Error('Submission not found.');
  if (String(sub.status) !== 'Draft') throw new Error('Only drafts can be submitted this way.');
  validateSubmissionStage_(studentByReg_(user.regNumber), sub.type);
  var link = String(url || '').trim() || String(sub.driveFileUrls || '');
  if (!urlsFromText_(link).length) throw new Error('A valid file link is required.');
  assertUploadLinkKind_(sub.type, link, user);
  var now = nowIso_();
  updateRow_('Submissions', id, { driveFileUrls: link, status: 'Submitted', createdAt: now, updatedAt: now, compliance: '', history: pushFileHistory_(sub, 'Submitted from draft', link, '', '', user.fullName) });
  renameSubmissionFiles_(user.regNumber, sub.type, link); syncStudentFileLink_(user.regNumber, sub.type, link, now);
  logAudit_(user.id, user.regNumber, 'CREATE_SUBMISSION', id, 'Type: ' + sub.type + ' (from draft)');
  return { ok: true, id: id };
}
function api_submitDraft() {
  var a = arguments, res = L_(api_submitDraft_l, a);
  try { var sub = findById_('Submissions', a[1]); if (sub) { shareSubmissionFiles_(sub); afterSubmissionSent_(sub); } } catch (e) { Logger.log('share after draft submit: ' + e); }
  return res;
}
function api_deleteDraft_l(token, id) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can delete their drafts.');
  var sub = findById_('Submissions', id);
  if (!sub || String(sub.regNumber) !== String(user.regNumber)) throw new Error('Submission not found.');
  if (String(sub.status) !== 'Draft') throw new Error('Only drafts can be deleted.');
  removeWhere_('Submissions', function (x) { return String(x.id) === String(id); });
  logAudit_(user.id, user.regNumber, 'DELETE_DRAFT', id, sub.type);
  return { ok: true };
}
function api_deleteDraft() { return L_(api_deleteDraft_l, arguments); }

/* =========================== 12. COORDINATOR =========================== */

function api_getCoordinatorDashboard(token) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'HoD'], 'Access denied.');
  var showPii = ['PG_Coordinator', 'SuperAdmin'].indexOf(user.role) > -1;
  var users = readTable_('Users');
  var students = readTable_('Students');
  var pending = users.filter(function (u) { return u.role === 'Student' && String(u.status) === 'Pending'; }).map(function (u) {
    var stu = studentByReg_(u.regNumber) || {};
    return { regNumber: u.regNumber, fullName: showPii ? u.fullName : '', email: showPii ? u.email : '', programme: stu.programme || '', status: u.status,
      phoneNumber: showPii ? (stu.phoneNumber || '') : '', admissionLetterUrl: stu.admissionLetterUrl || '', flags: dupFlags_(stu, students) };
  });
  var allStudents = students.map(function (s) {
    var main = s.mainSupervisorId ? findById_('Staff', s.mainSupervisorId) : null;
    var co = s.coSupervisorId ? findById_('Staff', s.coSupervisorId) : null;
    var co2 = co2IdFor_(s) ? findById_('Staff', co2IdFor_(s)) : null;
    var u = userByRegExact_(s.regNumber);
    return {
      regNumber: String(s.regNumber || '').trim(), fullName: showPii ? fullNameOf_(s) : '', firstName: showPii ? (s.firstName || '') : '', surname: showPii ? (s.surname || '') : '', programme: s.programme, specialisation: s.specialisation,
      gender: s.gender || '', yearOfAdmission: academicYearFromReg_(s.regNumber) || s.yearOfAdmission || '', email: showPii ? (s.email || (u && u.email) || '') : '',
      phoneNumber: showPii ? (s.phoneNumber || '') : '', faculty: normFaculty_(s.faculty), department: s.department || '',
      passportFileId: showPii ? (s.passportFileId || '') : '', admissionLetterUrl: s.admissionLetterUrl || '', mainSupervisor: main ? main.fullName : '', coSupervisor: co ? co.fullName : '', secondCoSupervisor: co2 ? co2.fullName : '',
      mainSupervisorId: s.mainSupervisorId || '', coSupervisorId: s.coSupervisorId || '', secondCoSupervisorId: co2IdFor_(s),
      currentStage: s.currentStage, status: u ? u.status : '',
      session: studentSession_(s), thesisTitle: s.thesisTitle || '', titleStatus: titleState_(s).status
    };
  });
  var staffList = filterWhere_('Staff', function (s) { return toBool_(s.active); }).map(function (s) { return { id: s.id, fullName: s.fullName, rank: s.rank, specialisation: s.specialisation, load: loadOf_(s.id) }; });
  var logins = readTable_('Users').filter(function (u) { return u.role !== 'Student'; }).map(function (u) { return { id: u.id, regNumber: u.regNumber, fullName: u.fullName, email: u.email, role: u.role, active: toBool_(u.active) }; });
  var stageRequests = readTable_('Requests').filter(function (r) { return r.type === 'Stage change' && r.status === 'Pending'; }).map(function (r) {
    var stu = studentByReg_(r.regNumber);
    var m = String(r.reason || '').match(/^\[Stage: ([^\]]+)\]\s*([\s\S]*)$/);
    return { id: r.id, regNumber: r.regNumber, studentName: (showPii && stu) ? fullNameOf_(stu) : '', currentStage: stu ? stu.currentStage : '',
      requestedStage: m ? normStage_(m[1]) : '', note: m ? m[2] : String(r.reason || ''), createdAt: r.createdAt };
  }).reverse();
  var titleRequests = readTable_('Requests').filter(function (r) { return r.type === 'Title change' && r.status === 'Pending'; }).map(function (r) {
    var stu = studentByReg_(r.regNumber);
    var m = String(r.reason || '').match(/^\[Title\] ([^\n]+)\n\[Reason\] ([\s\S]*)$/);
    return { id: r.id, regNumber: r.regNumber, studentName: (showPii && stu) ? fullNameOf_(stu) : '', currentTitle: stu ? stu.thesisTitle || '' : '', requestedTitle: m ? m[1] : '', reason: m ? m[2] : String(r.reason || ''), createdAt: r.createdAt };
  }).reverse();
  return { pending: pending, students: allStudents, staff: staffList, logins: logins, stages: CFG.JOURNEY_STAGES, stageRequests: stageRequests, titleRequests: titleRequests,
    presentationIntents: presentationIntentsForCoordinator_(user) };
}

function api_approveStudent_locked_(token, regNumber) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can approve students.');
  var target = (function (u) { return u && u.role === 'Student' ? u : null; })(userByRegExact_(regNumber));
  if (!target) throw new Error('Student account not found.');
  if (String(target.status) !== 'Pending') throw new Error('This student registration is no longer pending.');
  updateRow_('Users', target.id, { status: 'Approved' });
  var tempPw = issueTempPassword_(target);   // fresh random one-time password, emailed below
  logAudit_(user.id, user.regNumber, 'APPROVE_STUDENT', regNumber, 'Approved');
  var emailed = false;
  try { emailed = notifyRegistrationDecision_(target, 'Approved', '', tempPw) === true; } catch (mailErr) { Logger.log('Approve email failed for ' + regNumber + ': ' + (mailErr && mailErr.message ? mailErr.message : mailErr)); }
  if (!emailed) Logger.log('Approve email NOT delivered for ' + regNumber + ' (mail quota or invalid address). Coordinator was shown the one-time password.');
  // Only when the email could not be sent is the one-time password revealed (to the Coordinator) so it is never lost.
  return emailed ? { ok: true, emailed: true } : { ok: true, emailed: false, tempPassword: tempPw };
}
function api_approveStudent() { var a = arguments; return withScriptLock_(function () { return api_approveStudent_locked_.apply(null, a); }, 30000); }

/** Bulk-approve all registrations currently pending. Restricted to the PG Coordinator. */
/** Bulk approval. The script lock is global, so it is held for ONE student at a time (hash + writes), never across the whole batch,
 *  and each one-time-password email is sent after that lock is released. Other users are not shut out and a large batch cannot run the 6-minute limit
 *  while holding the lock. */
function api_approvePendingStudents(token) {
  var ctx = withScriptLock_(function () {
    var user = requireUser_(token);
    assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can bulk-approve students.');
    return { user: user, regs: filterWhere_('Users', function (u) { return u.role === 'Student' && String(u.status) === 'Pending'; }).map(function (u) { return u.regNumber; }) };
  }, 30000);
  var approved = 0, failedEmails = 0, failed = [], skipped = 0;
  ctx.regs.forEach(function (reg) {
    var step = null;
    try {
      step = withScriptLock_(function () {
        var target = userByRegExact_(reg);
        if (!target || target.role !== 'Student' || String(target.status) !== 'Pending') return null;   // changed since the list was read
        updateRow_('Users', target.id, { status: 'Approved' });
        var tempPw = issueTempPassword_(target);
        logAudit_(ctx.user.id, ctx.user.regNumber, 'APPROVE_STUDENT', target.regNumber, 'Bulk approved');
        return { target: target, tempPw: tempPw };
      }, 30000);
    } catch (lockErr) { Logger.log('Bulk approve skipped ' + reg + ': ' + lockErr); skipped++; return; }   // portal busy: stays Pending, can be approved again
    if (!step) return;
    var sent = false;
    try { sent = notifyRegistrationDecision_(step.target, 'Approved', '', step.tempPw) === true; } catch (mailErr) { Logger.log('Bulk approve email failed for ' + reg + ': ' + (mailErr && mailErr.message ? mailErr.message : mailErr)); }
    if (!sent) { failedEmails++; failed.push({ regNumber: step.target.regNumber, tempPassword: step.tempPw }); }
    approved++;
  });
  return { ok: true, approved: approved, failedEmails: failedEmails, failed: failed, skipped: skipped };
}

function api_rejectStudent_locked_(token, regNumber, reason) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can reject students.');
  var target = (function (u) { return u && u.role === 'Student' ? u : null; })(userByRegExact_(regNumber));
  if (!target) throw new Error('Student account not found.');
  if (String(target.status) !== 'Pending') throw new Error('This student registration is no longer pending.');
  updateRow_('Users', target.id, { status: 'Rejected' });
  logAudit_(user.id, user.regNumber, 'REJECT_STUDENT', regNumber, reason || '');
  try { notifyRegistrationDecision_(target, 'Rejected', reason); } catch (mailErr) { Logger.log('Reject email failed for ' + regNumber + ': ' + (mailErr && mailErr.message ? mailErr.message : mailErr)); }
  return { ok: true };
}
function api_rejectStudent() { var a = arguments; return withScriptLock_(function () { return api_rejectStudent_locked_.apply(null, a); }, 30000); }

var ANN_AUDIENCES = ['students', 'staff', 'all'];
/** Legacy rows (no audience) behave as "all". Students see students+all; every other role sees staff+all. */
function annAudienceOf_(a) { var v = String((a && a.audience) || '').toLowerCase(); return ANN_AUDIENCES.indexOf(v) === -1 ? 'all' : v; }
function annVisibleTo_(a, role) { var v = annAudienceOf_(a); return v === 'all' || (role === 'Student' ? v === 'students' : v === 'staff'); }
function annItem_(a) { return { id: a.id, title: String(a.title || ''), body: String(a.body || ''), createdAt: String(a.createdAt || ''), audience: annAudienceOf_(a) }; }
function announcementsFor_(role, limit) {
  var list = filterWhere_('Announcements', function (a) { return toBool_(a.active) && String(a.title || '').trim() !== '' && annVisibleTo_(a, role); });
  list.sort(function (x, y) { return String(y.createdAt).localeCompare(String(x.createdAt)); });
  return list.slice(0, limit || 10).map(annItem_);
}
function api_getMyAnnouncements(token) { var user = requireUser_(token); return announcementsFor_(user.role, 10); }

function api_addAnnouncement_locked_(token, title, body, audience, sendEmail, programme) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot post announcements.');
  if (!String(title || '').trim() || !String(body || '').trim()) throw new Error('Title and body are required.');
  audience = String(audience || '').toLowerCase();
  if (ANN_AUDIENCES.indexOf(audience) === -1) throw new Error('Choose who the announcement is for: Students only, Staff only or Every user.');
  var row = appendRow_('Announcements', { title: String(title).trim().slice(0, 200), body: String(body).slice(0, 5000), active: true, createdBy: user.id, createdAt: nowIso_(), audience: audience });
  logAudit_(user.id, user.regNumber, 'ADD_ANNOUNCEMENT', row.id, title + ' [' + audience + ']');
  var mailJob = null;
  if (sendEmail === true || String(sendEmail) === 'true') { try { mailJob = { list: broadcastList_(audience, String(programme || 'all')), subject: 'Announcement: ' + String(title), body: String(body) }; } catch (e) { Logger.log('Broadcast list failed: ' + e); } }
  return { id: row.id, emailed: 0, _mail: mailJob };
}
function api_addAnnouncement() { var a = arguments; return finishBulkMail_(withScriptLock_(function () { return api_addAnnouncement_locked_.apply(null, a); }, 30000)); }

/* ---- Targeted group message (PG Coordinator / HoD): portal notification and/or one BCC e-mail to a chosen group ---- */
var GROUP_MESSAGE_MAX_ = 300;
function groupMatchStudents_(f) {
  f = f || {}; var regs = Array.isArray(f.regs) ? f.regs.map(String).slice(0, 300) : [];
  return readTable_('Students').filter(function (s) {
    if (regs.length && regs.indexOf(String(s.regNumber)) === -1) return false;
    var ses = sessionLabel_(academicYearFromReg_(s.regNumber) || s.yearOfAdmission || '');
    if (f.session && ses !== String(f.session)) return false;
    if (f.programme && s.programme !== String(f.programme)) return false;
    if (f.stage && s.currentStage !== String(f.stage)) return false;
    if (f.stalled && !isStalled_(s)) return false;
    if (f.noSupervisor && s.mainSupervisorId) return false;
    if (f.noTitle && String(s.thesisTitle || '').trim()) return false;
    return true;
  });
}
function api_sendGroupMessage_l(token, f, subject, body, viaPortal, viaEmail, audience) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot send group messages.');
  subject = String(subject || '').trim(); body = String(body || '').trim();
  if (subject.length < 3 || subject.length > 150) throw new Error('Enter a subject of 3 to 150 characters.');
  if (body.length < 5 || body.length > 5000) throw new Error('Enter a message of 5 to 5000 characters.');
  viaPortal = viaPortal === true || String(viaPortal) === 'true'; viaEmail = viaEmail === true || String(viaEmail) === 'true';
  if (!viaPortal && !viaEmail) throw new Error('Choose at least one way to send: portal notification or e-mail.');
  audience = String(audience || 'students').toLowerCase();
  if (['students', 'supervisors', 'both'].indexOf(audience) === -1) throw new Error('Choose who receives the message.');
  var matched = groupMatchStudents_(f);
  if (!matched.length) throw new Error('No students match these filters.');
  var users = indexBy_('Users', 'regNumber'), stuRecipients = [], supIds = {};
  if (audience !== 'supervisors') matched.forEach(function (s) { var u = users[String(s.regNumber)]; if (u && String(u.status) === 'Approved' && toBool_(u.active)) stuRecipients.push({ reg: s.regNumber, email: String(u.email || '').trim().toLowerCase() }); });
  if (audience !== 'students') matched.forEach(function (s) { supervisorIdsFor_(s).forEach(function (id) { supIds[id] = 1; }); });
  var supList = Object.keys(supIds).map(function (id) { var st = findById_('Staff', id), su = staffUserFor_(id); return st ? { reg: su ? su.regNumber : '', email: String(st.email || '').trim().toLowerCase() } : null; }).filter(Boolean);
  if (stuRecipients.length + supList.length > GROUP_MESSAGE_MAX_) throw new Error('That is ' + (stuRecipients.length + supList.length) + ' recipients. Narrow the filters (maximum ' + GROUP_MESSAGE_MAX_ + ' per message).');
  if (!stuRecipients.length && !supList.length) throw new Error('None of the matching students or supervisors can receive messages (no active accounts).');
  var portal = 0, seen = {}, list = [], mailJob = null;
  if (viaPortal) stuRecipients.concat(supList).forEach(function (r) { if (r.reg) { addNote_(r.reg, subject + ' \u2014 ' + body); portal++; } });
  if (viaEmail) {
    stuRecipients.concat(supList).forEach(function (r) { if (EMAIL_RE.test(r.email) && !seen[r.email]) { seen[r.email] = 1; list.push(r.email); } });
    var sig = '\n\n\u2014 ' + user.fullName + ' (' + (ROLE_NAMES_[user.role] || user.role) + '), Department of Physics';
    mailJob = { list: list, subject: subject, body: body + sig };   // sent after the lock is released
  }
  logAudit_(user.id, user.regNumber, 'GROUP_MESSAGE', '', subject.slice(0, 80) + ' [' + audience + '; students ' + stuRecipients.length + ', supervisors ' + supList.length + '; portal ' + portal + ', email recipients ' + list.length + ']');
  return { students: stuRecipients.length, supervisors: supList.length, portal: portal, emailed: 0, _mail: mailJob };
}
function api_sendGroupMessage() { var a = arguments; return finishBulkMail_(withScriptLock_(function () { return api_sendGroupMessage_l.apply(null, a); }, 30000)); }

/* ================= PUBLICATIONS TRACKER + PRE-DEFENCE CLEARANCE ================= */
var PUB_TYPES_ = ['Journal article', 'Conference paper', 'Book chapter', 'Conference presentation / poster', 'Patent', 'Other'];
var PUB_STATUSES_ = ['In preparation', 'Submitted', 'Under review', 'Accepted', 'Published'];
function pubNum_(key, dflt) { var n = parseInt(getSetting_(key, String(dflt)), 10); return n >= 0 ? n : dflt; }
function pubRequired_(stu) { return /phd|doctor/i.test(String((stu && stu.programme) || '')) ? pubNum_('PUB_REQUIRED_PHD', 1) : pubNum_('PUB_REQUIRED_MSC', 0); }
function pubCounts_(pubs) {
  var verifiedOnly = String(getSetting_('PUB_REQUIRE_VERIFIED', 'yes')).toLowerCase() !== 'no';
  return pubs.filter(function (p) { return p.type === 'Journal article' && ['Accepted', 'Published'].indexOf(String(p.status)) !== -1 && String(p.peerReviewed) === 'Yes' && (!verifiedOnly || String(p.verifiedBy || '').trim()); }).length;
}
function pubOut_(p, stu) { var o = stripRow_(p); if (stu) { o.studentName = fullNameOf_(stu); o.programme = stu.programme || ''; } return o; }
function api_listPublications(token, reg) {
  var user = requireUser_(token), students, one = null;
  if (user.role === 'Student') one = studentByReg_(user.regNumber);
  else if (reg) one = threadStudent_(user, reg);
  else if (['PG_Coordinator', 'HoD'].indexOf(user.role) !== -1) students = readTable_('Students');
  else if (assignedSupervisor_(user)) students = readTable_('Students').filter(function (s) { return supOf_(user, s); });
  else throw new Error('You cannot view publications.');
  var byReg = {}; (one ? [one] : students).forEach(function (s) { byReg[String(s.regNumber)] = s; });
  var rows = readTable_('Publications').filter(function (p) { return byReg[String(p.regNumber)]; }).map(function (p) { return pubOut_(p, byReg[String(p.regNumber)]); });
  rows.sort(function (a, b) { return String(b.year).localeCompare(String(a.year)) || String(b.createdAt).localeCompare(String(a.createdAt)); });
  var out = { items: rows, types: PUB_TYPES_, statuses: PUB_STATUSES_, requiredPhD: pubNum_('PUB_REQUIRED_PHD', 1), requiredMSc: pubNum_('PUB_REQUIRED_MSC', 0) };
  if (one) { out.required = pubRequired_(one); out.counted = pubCounts_(rows); }
  return out;
}
function api_savePublication_l(token, p) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Students add their own publications.');
  p = p || {}; var stu = studentByReg_(user.regNumber); if (!stu) throw new Error('Student record not found.');
  var type = String(p.type || ''); if (PUB_TYPES_.indexOf(type) === -1) throw new Error('Choose the type of publication.');
  var status = String(p.status || ''); if (PUB_STATUSES_.indexOf(status) === -1) throw new Error('Choose the publication status.');
  var year = parseInt(p.year, 10), thisYear = new Date().getFullYear(); if (!(year >= 1990 && year <= thisYear + 1)) throw new Error('Enter a valid year.');
  var doi = String(p.doi || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''); if (doi && !/^10\.\d{4,9}\/\S+$/.test(doi)) throw new Error('The DOI should look like 10.1234/abcd.');
  var url = String(p.url || '').trim(); if (url && !/^https?:\/\/\S+$/i.test(url)) throw new Error('The link must start with http:// or https://.');
  var rec = { type: type, title: cleanText_(p.title, 3, 300, 'The title'), authors: cleanText_(p.authors, 2, 300, 'The authors'), venue: cleanText_(p.venue, 2, 200, 'The journal or conference'),
    year: String(year), status: status, peerReviewed: String(p.peerReviewed) === 'No' ? 'No' : 'Yes', doi: doi, url: url, note: String(p.note || '').trim().slice(0, 300), updatedAt: nowIso_() };
  if (p.id) {
    var ex = findById_('Publications', p.id); if (!ex || String(ex.regNumber) !== String(user.regNumber)) throw new Error('Publication not found.');
    rec.verifiedBy = ''; rec.verifiedAt = '';   // any change must be confirmed again
    updateRow_('Publications', ex.id, rec); logAudit_(user.id, user.regNumber, 'EDIT_PUBLICATION', user.regNumber, rec.title.slice(0, 80)); return { id: ex.id };
  }
  rec.regNumber = user.regNumber; rec.createdAt = nowIso_(); rec.verifiedBy = ''; rec.verifiedAt = '';
  var r = appendRow_('Publications', rec);
  try { notifySupervisorsOf_(stu, fullNameOf_(stu) + ' added a publication: ' + rec.title.slice(0, 100)); } catch (e) { Logger.log('pub notify: ' + e); }
  logAudit_(user.id, user.regNumber, 'ADD_PUBLICATION', user.regNumber, rec.title.slice(0, 80));
  return { id: r.id };
}
function api_savePublication() { return L_(api_savePublication_l, arguments); }
function api_deletePublication_l(token, id) {
  var user = requireUser_(token), p = findById_('Publications', id); if (!p) throw new Error('Publication not found.');
  var own = user.role === 'Student' && String(p.regNumber) === String(user.regNumber);
  if (!own && ['PG_Coordinator', 'HoD'].indexOf(user.role) === -1) throw new Error('You cannot delete this publication.');
  if (own && String(p.verifiedBy || '').trim()) throw new Error('This publication has been verified. Ask the PG Coordinator to remove it.');
  deleteRow_('Publications', p.id); logAudit_(user.id, user.regNumber, 'DELETE_PUBLICATION', p.regNumber, String(p.title).slice(0, 80));
  return { ok: true };
}
function api_deletePublication() { return L_(api_deletePublication_l, arguments); }
function api_verifyPublication_l(token, id, verified) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot verify publications.');
  var p = findById_('Publications', id); if (!p) throw new Error('Publication not found.');
  var stu = studentByReg_(p.regNumber); if (!stu || !canThread_(user, stu)) throw new Error('You cannot verify this publication.');
  var on = verified === true || String(verified) === 'true';
  updateRow_('Publications', p.id, { verifiedBy: on ? user.fullName : '', verifiedAt: on ? nowIso_() : '' });
  if (on) notifyStudent_(stu.regNumber, 'Publication verified', user.fullName + ' verified your publication: ' + String(p.title).slice(0, 100));
  logAudit_(user.id, user.regNumber, on ? 'VERIFY_PUBLICATION' : 'UNVERIFY_PUBLICATION', p.regNumber, String(p.title).slice(0, 80));
  return { ok: true };
}
function api_verifyPublication() { return L_(api_verifyPublication_l, arguments); }

/* ---- Pre-defence clearance checklist ---- */
var CLEARANCE_ITEMS_ = [
  { key: 'proposal', label: 'Research proposal approved', kind: 'auto' },
  { key: 'pubs', label: 'Publication requirement met', kind: 'auto' },
  { key: 'format', label: 'Thesis / dissertation passes the format check', kind: 'auto' },
  { key: 'examiners', label: 'Internal and external examiners appointed', kind: 'auto' },
  { key: 'progress', label: 'Progress reports up to date', kind: 'manual', who: 'coord' },
  { key: 'seminar', label: 'Required seminar presentations completed', kind: 'manual', who: 'coord' },
  { key: 'sup_main', label: 'Main supervisor sign-off', kind: 'manual', who: 'sup' },
  { key: 'sup_co', label: 'Co-supervisor sign-off', kind: 'manual', who: 'sup', needsCo: true },
  { key: 'fees', label: 'Fees and bursary clearance', kind: 'manual', who: 'coord' },
  { key: 'library', label: 'Library clearance', kind: 'manual', who: 'coord' }
];
function clearanceCtx_() {
  return { subs: readTable_('Submissions'), exm: readTable_('Examiners'), pubs: readTable_('Publications'), clr: readTable_('Clearance') };
}
function clearanceFor_(stu, ctx) {
  var reg = String(stu.regNumber), saved = {}, row = null;
  ctx.clr.forEach(function (r) { if (String(r.regNumber) === reg) row = r; });
  if (row) { try { saved = JSON.parse(row.items || '{}') || {}; } catch (e) { saved = {}; } }
  var mySubs = ctx.subs.filter(function (s) { return String(s.regNumber) === reg && String(s.status) !== 'Draft'; });
  var auto = {};
  var prop = mySubs.some(function (s) { return s.type === 'Research Proposal' && String(s.status) === 'Approved'; });
  auto.proposal = { ok: prop, detail: prop ? 'Approved' : 'Not yet approved' };
  var req = pubRequired_(stu), have = pubCounts_(ctx.pubs.filter(function (p) { return String(p.regNumber) === reg; }));
  auto.pubs = { ok: have >= req, detail: req ? have + ' of ' + req + ' required (verified, accepted or published journal article' + (req === 1 ? '' : 's') + ')' : 'No publication required for this programme' };
  var theses = mySubs.filter(function (s) { return s.type === 'Final Thesis/Dissertation'; }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  var cs = theses.length ? parseCompliance_(theses[0].compliance) : null;
  auto.format = { ok: !!(cs && cs.status === 'Pass'), detail: !theses.length ? 'No thesis submitted yet' : cs ? 'Latest check: ' + cs.status : 'Not checked yet' };
  var ex = ctx.exm.filter(function (x) { return String(x.regNumber) === reg && ['Declined', 'Revoked', 'Proposed'].indexOf(String(x.status)) === -1; });
  var hasInt = ex.some(function (x) { return /^internal/i.test(String(x.type)); }), hasExt = ex.some(function (x) { return /^external/i.test(String(x.type)); });
  auto.examiners = { ok: hasInt && hasExt, detail: (hasInt ? 'Internal \u2713' : 'Internal missing') + ', ' + (hasExt ? 'External \u2713' : 'External missing') };
  var items = CLEARANCE_ITEMS_.filter(function (it) { return !it.needsCo || stu.coSupervisorId; }).map(function (it) {
    var o = { key: it.key, label: it.label, kind: it.kind, who: it.who || '' };
    if (it.kind === 'auto') { o.done = auto[it.key].ok; o.detail = auto[it.key].detail; }
    else { var sv = saved[it.key] || {}; o.done = !!sv.done; o.by = sv.by || ''; o.at = sv.at || ''; o.note = sv.note || ''; }
    return o;
  });
  var done = items.filter(function (i) { return i.done; }).length;
  return { regNumber: reg, studentName: fullNameOf_(stu), programme: stu.programme || '', stage: stu.currentStage || '', items: items, done: done, total: items.length, complete: done === items.length };
}
function api_getClearance(token, reg) {
  var user = requireUser_(token), stu = threadStudent_(user, reg);
  var c = clearanceFor_(stu, clearanceCtx_()); c.canEdit = user.role !== 'Student'; c.role = user.role; return c;
}
function api_listClearance(token) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot view the clearance overview.');
  var ctx = clearanceCtx_();
  return readTable_('Students').filter(function (s) { return !assignedSupervisor_(user) || supOf_(user, s); }).map(function (s) {
    var c = clearanceFor_(s, ctx); return { regNumber: c.regNumber, studentName: c.studentName, programme: c.programme, stage: c.stage, done: c.done, total: c.total, complete: c.complete };
  }).sort(function (a, b) { return (b.done / b.total) - (a.done / a.total) || String(a.studentName).localeCompare(String(b.studentName)); });
}
function api_setClearanceItem_l(token, reg, key, done, note) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot update the clearance checklist.');
  var stu = studentByReg_(reg); if (!stu || !canThread_(user, stu)) throw new Error('You cannot update this student\u2019s checklist.');
  var def = CLEARANCE_ITEMS_.filter(function (i) { return i.key === key; })[0];
  if (!def || def.kind !== 'manual') throw new Error('That item is worked out automatically from the portal records.');
  if (assignedSupervisor_(user) && def.who !== 'sup') throw new Error('Only the PG Coordinator or HoD can tick this item.');
  var on = done === true || String(done) === 'true', row = null, saved = {};
  readTable_('Clearance').forEach(function (r) { if (String(r.regNumber) === String(stu.regNumber)) row = r; });
  if (row) { try { saved = JSON.parse(row.items || '{}') || {}; } catch (e) { saved = {}; } }
  saved[key] = on ? { done: true, by: user.fullName, at: nowIso_(), note: String(note || '').trim().slice(0, 200) } : { done: false };
  var patch = { items: JSON.stringify(saved), updatedAt: nowIso_(), updatedBy: user.fullName };
  if (row) updateRow_('Clearance', row.id, patch); else { patch.regNumber = stu.regNumber; appendRow_('Clearance', patch); }
  var after = clearanceFor_(stu, clearanceCtx_());
  if (on && after.complete) notifyStudent_(stu.regNumber, 'Defence clearance complete', 'Every item on your pre-defence clearance checklist is complete.');
  logAudit_(user.id, user.regNumber, on ? 'CLEARANCE_TICK' : 'CLEARANCE_UNTICK', stu.regNumber, def.label);
  return after;
}
function api_setClearanceItem() { return L_(api_setClearanceItem_l, arguments); }

function api_exportData(token) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can export data.');
  var students = readTable_('Students');
  var users = readTable_('Users');
  var subs = readTable_('Submissions');
  var csv = 'RegNumber,Surname,FirstName,OtherNames,Gender,Phone,Programme,Specialisation,Session,MainSupervisor,CoSupervisor,SecondCoSupervisor,ThesisTitle,TitleStatus,Stage,Status\n';
  students.forEach(function (s) {
    var u = userByRegExact_(s.regNumber) || {};
    var main = s.mainSupervisorId ? (findById_('Staff', s.mainSupervisorId) || {}).fullName || '' : '';
    var co = s.coSupervisorId ? (findById_('Staff', s.coSupervisorId) || {}).fullName || '' : '';
    var co2 = co2IdFor_(s) ? (findById_('Staff', co2IdFor_(s)) || {}).fullName || '' : '';
    csv += [s.regNumber, s.surname, s.firstName, s.otherNames, s.gender, s.phoneNumber, s.programme, s.specialisation, studentSession_(s), main, co, co2, s.thesisTitle || '', titleState_(s).status, s.currentStage, u.status || ''].map(csvCell_).join(',') + '\n';
  });
  csv += '\n\nSubmissions:\nSubmissionID,RegNumber,Type,Status,CreatedAt\n';
  subs.forEach(function (s) {
    csv += [s.id, s.regNumber, s.type, s.status, s.createdAt].map(csvCell_).join(',') + '\n';
  });
  return csv;
}

/* =========================== 12b. THESIS / DISSERTATION TITLE =========================== */

/** Student types / edits the title. Open from stage 6 (Proposal Defence) onward; locked once the PG Coordinator confirms it
 *  and until stage 11 (External Defence). Every save puts the title back to "Pending" for the Coordinator to confirm. */
function api_saveThesisTitle_l(token, title) {
  throw new Error('Submit your title from the \u201CTitle Approval\u201D request: Main Supervisor approval is required.');
  var user = requireUser_(token);
  assertRole_(user, ['Student'], 'Only students can enter a thesis/dissertation title.');
  var stu = studentByReg_(user.regNumber);
  if (!stu) throw new Error('Student profile not found.');
  var st = titleState_(stu);
  if (!st.open) throw new Error('You can enter your title once you reach stage "' + TITLE_OPEN_STAGE + '".');
  if (st.locked) throw new Error('Your title has been confirmed by the PG Coordinator and cannot be changed before the external defence.');
  var t = String(title || '').replace(/\s+/g, ' ').trim();
  if (t.length < 10) throw new Error('Please enter the full title (at least 10 characters).');
  if (t.length > 400) throw new Error('The title must be 400 characters or fewer.');
  updateRow_('Students', stu.id, { thesisTitle: t, titleStatus: 'Pending', titleConfirmedBy: '', titleConfirmedAt: '', titleUpdatedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'SAVE_THESIS_TITLE', user.regNumber, t.slice(0, 120));
  filterWhere_('Users', function (u) { return u.role === 'PG_Coordinator' && toBool_(u.active); })
    .forEach(function (u) { addNote_(u.regNumber, 'Thesis title awaiting confirmation: ' + fullNameOf_(stu) + ' (' + stu.regNumber + ')'); });
  return { ok: true };
}
function api_saveThesisTitle() { return L_(api_saveThesisTitle_l, arguments); }

function api_confirmThesisTitle_l(token, regNumber) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can confirm a thesis/dissertation title.');
  var stu = studentByReg_(regNumber);
  if (!stu) throw new Error('Student not found.');
  if (!String(stu.thesisTitle || '').trim()) throw new Error('This student has not entered a title yet.');
  if (titleState_(stu).status === 'Confirmed') throw new Error('This title is already confirmed.');
  updateRow_('Students', stu.id, { titleStatus: 'Confirmed', titleConfirmedBy: user.fullName, titleConfirmedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'CONFIRM_THESIS_TITLE', stu.regNumber, String(stu.thesisTitle).slice(0, 120));
  notifyStudent_(stu.regNumber, 'Thesis title confirmed', 'Your thesis/dissertation title was confirmed by ' + user.fullName + ':\n' + stu.thesisTitle + '\nIt can no longer be changed before the external defence.');
  return { ok: true };
}
function api_confirmThesisTitle() { return L_(api_confirmThesisTitle_l, arguments); }

/** PG Coordinator enters or edits a student's thesis/dissertation title directly (any stage, confirmed or not).
 *  The title goes through the same formatting as every other title (toTitleText_) and is recorded exactly as a normal
 *  Title Approval: submitted by the student and approved by every assigned supervisor, title Confirmed and locked until
 *  the thesis stage. Only the audit log keeps the true actor (the PG Coordinator). confirmNow is ignored (kept so older
 *  pages that still send it keep working). */
function api_setThesisTitleByCoordinator_l(token, regNumber, title, confirmNow) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can enter or edit a student’s title.');
  var stu = studentByReg_(regNumber);
  if (!stu) throw new Error('Student not found.');
  var t = toTitleText_(title);
  if (t.length < 10) throw new Error('Please enter the full title (at least 10 characters).');
  if (t.length > 400) throw new Error('The title must be 400 characters or fewer.');
  var oldT = String(stu.thesisTitle || '').trim();
  var wasConfirmed = titleState_(stu).status === 'Confirmed';
  if (t === oldT && wasConfirmed) throw new Error('That is the same as the current title.');
  if (!stu.mainSupervisorId || !findById_('Staff', stu.mainSupervisorId)) throw new Error('Assign a Main Supervisor to this student first, so the supervisor approval can be recorded.');
  var nameOf = function (id) { var s = id && findById_('Staff', id); return s ? String(s.fullName || '') : ''; };
  var mainId = String(stu.mainSupervisorId), coId = String(stu.coSupervisorId || ''), co2Id = co2IdFor_(stu);
  if (coId && !findById_('Staff', coId)) coId = '';
  if (co2Id && !findById_('Staff', co2Id)) co2Id = '';
  var now = nowIso_();
  var supNames = [nameOf(mainId), coId ? nameOf(coId) : '', co2Id ? nameOf(co2Id) : ''].filter(Boolean).join(' & ');
  // the student's record
  updateRow_('Students', stu.id, { thesisTitle: t, titleStatus: 'Confirmed', titleConfirmedBy: supNames ? 'Supervisors: ' + supNames : 'Supervisors', titleConfirmedAt: now, titleUpdatedAt: now });
  // the Title Approval record: student submitted, each assigned supervisor approved
  var entries = [{ at: now, by: fullNameOf_(stu), role: 'Student', action: 'Submitted', note: 'Title Approval' },
    { at: now, by: nameOf(mainId), role: supRoleLabel_(stu, 0), action: 'Approved', note: '' }];
  if (coId) entries.push({ at: now, by: nameOf(coId), role: supRoleLabel_(stu, 1), action: 'Approved', note: '' });
  if (co2Id) entries.push({ at: now, by: nameOf(co2Id), role: supRoleLabel_(stu, 2), action: 'Approved', note: '' });
  var fields = {
    regNumber: stu.regNumber, kind: 'Title Approval', title: t, preferredMonth: '', note: '', status: 'Approved',
    mainStatus: 'Approved', mainBy: nameOf(mainId), mainAt: now, mainNote: '',
    coStatus: coId ? 'Approved' : 'Not Required', coBy: coId ? nameOf(coId) : '', coAt: coId ? now : '', coNote: '',
    co2Status: co2Id ? 'Approved' : 'Not Required', co2By: co2Id ? nameOf(co2Id) : '', co2At: co2Id ? now : '', co2Note: '',
    coordinatorStatus: 'Not Required', coordinatorBy: '', coordinatorAt: '', coordinatorNote: '', stageApplied: '', updatedAt: now
  };
  var open = findWhere_('PresentationIntents', function (x) { return String(x.regNumber) === String(stu.regNumber) && x.kind === 'Title Approval' && PRESENTATION_ACTIVE_STATUSES.indexOf(String(x.status)) > -1; });
  var rec;
  if (open) {   // finish the student's own pending request instead of leaving a duplicate
    fields.history = JSON.stringify(parseHist_(open.history).concat(entries).slice(-20));
    updateRow_('PresentationIntents', open.id, fields); rec = open;
  } else {
    fields.history = JSON.stringify(entries); fields.createdAt = now;
    rec = appendRow_('PresentationIntents', fields);
  }
  var applied = '';
  try { applied = presentationIntentApplyStage_(stu, 'Title Approval'); } catch (e) { Logger.log('title stage: ' + e); }
  if (applied) updateRow_('PresentationIntents', rec.id, { stageApplied: applied });
  logAudit_(user.id, user.regNumber, oldT ? 'COORD_EDIT_THESIS_TITLE' : 'COORD_ENTER_THESIS_TITLE', stu.regNumber, ((oldT ? oldT + ' -> ' : '') + t + ' [recorded by PG Coordinator; Main Supervisor listed as approver]').slice(0, 300));
  notifyStudent_(stu.regNumber, 'Thesis title recorded', 'Your thesis/dissertation title is now recorded:\n' + t + '\nIt is confirmed and locked until the thesis stage.' + (applied ? '\nYour stage is now: ' + applied + '.' : ''));
  return { ok: true, title: t, status: 'Confirmed', stage: applied };
}
function api_setThesisTitleByCoordinator() { return L_(api_setThesisTitleByCoordinator_l, arguments); }

/* =========================== 13. HoD (read-only) =========================== */

function api_getHoDStatsBase_(token) {
  var user = requireUser_(token);
  assertRole_(user, ['HoD', 'PG_Coordinator'], 'Access denied.');
  var showPii = ['PG_Coordinator', 'SuperAdmin'].indexOf(user.role) > -1;
  var students = readTable_('Students'), users = readTable_('Users'), subs = readTable_('Submissions').filter(function (x) { return String(x.status) !== 'Draft'; });
  var count = function (o, k) { k = k || 'Unknown'; o[k] = (o[k] || 0) + 1; };
  var byProgramme = {}, byGender = {}, bySession = {}, byStage = {}, byStatus = {}, userByStatus = {};
  var staffById = {}, userByReg = {};
  var staffRecById = {};
  readTable_('Staff').forEach(function (s) { staffById[s.id] = s.fullName; staffRecById[s.id] = s; });
  users.forEach(function (u) { if (u.role === 'Student') userByReg[String(u.regNumber)] = u; });
  var stuByReg = {};
  var stuList = students.map(function (s) {
    var admissionYear = academicYearFromReg_(s.regNumber) || s.yearOfAdmission || '';
    count(byProgramme, s.programme); count(byGender, s.gender); count(bySession, sessionLabel_(admissionYear) || 'Unknown'); count(byStage, s.currentStage);
    stuByReg[s.regNumber] = s;
    return { regNumber: s.regNumber, fullName: showPii ? fullNameOf_(s) : '', gender: s.gender, programme: s.programme, specialisation: s.specialisation,
      yearOfAdmission: admissionYear, session: sessionLabel_(admissionYear), thesisTitle: s.thesisTitle || '', titleStatus: titleState_(s).status, currentStage: s.currentStage, email: showPii ? s.email : '', phoneNumber: showPii ? s.phoneNumber : '',
      status: userByReg[String(s.regNumber)] ? userByReg[String(s.regNumber)].status : '',
      faculty: normFaculty_(s.faculty), department: s.department, passportFileId: showPii ? (s.passportFileId || '') : '', stalled: isStalled_(s),
      mainSupervisorId: s.mainSupervisorId || '', coSupervisorId: s.coSupervisorId || '', secondCoSupervisorId: co2IdFor_(s),
      mainSupervisor: staffById[s.mainSupervisorId] || '', coSupervisor: staffById[s.coSupervisorId] || '', secondCoSupervisor: staffById[co2IdFor_(s)] || '',
      mainSupervisorLabel: supWithRank_(staffRecById[s.mainSupervisorId]), coSupervisorLabel: supWithRank_(staffRecById[s.coSupervisorId]), secondCoSupervisorLabel: supWithRank_(staffRecById[co2IdFor_(s)]) };
  });
  subs.forEach(function (s) { count(byStatus, s.status); });
  users.forEach(function (u) { if (u.role === 'Student') count(userByStatus, u.status); });
  var subList = subs.map(function (s) {
    var stu = stuByReg[s.regNumber];
    return { id: s.id, regNumber: s.regNumber, type: s.type, status: s.status, studentName: (showPii && stu) ? fullNameOf_(stu) : '', createdAt: s.createdAt,
      inspectorComments: s.inspectorComments || '', reviewedBy: s.reviewedBy || '', reviewedAt: s.reviewedAt || '', driveFileUrls: s.driveFileUrls || '' };
  });
  var staff = filterWhere_('Staff', function (s) { return toBool_(s.active); }).map(function (s) { return { id: s.id, fullName: s.fullName, rank: s.rank, load: loadOf_(s.id) }; });
  return { totalStudents: students.length, byProgramme: byProgramme, byGender: byGender, bySession: bySession, byStage: byStage,
    bySubmissionStatus: byStatus, byUserStatus: userByStatus, students: stuList, submissions: subList, staff: staff,
    seminars: seminarList_(false), examiners: examinerList_(), graduation: graduation_(students), avgDays: avgStageDays_(), timeAlerts: timeAlerts_(students),
    requests: requestList_(), role: user.role, generatedAt: nowIso_() };
}

/* =========================== 14. STAFF DASHBOARD =========================== */

function api_getStaffDashboardBase_(token) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'Access denied.');
  var my = filterWhere_('Students', function (s) { return supOf_(user, s); }), regMap = {};
  my.forEach(function (s) { regMap[s.regNumber] = 1; });
  var ids = [String(user.id), String(user.regNumber)];
  var lab = function (id) { var st = id && findById_('Staff', id); return st ? { name: st.fullName, email: st.email || '' } : null; };
  var subs = filterWhere_('Submissions', function (s) { return regMap[s.regNumber] && String(s.status) !== 'Draft' && !isRestrictedType_(s.type); });
  return {
    announcements: announcementsFor_('Staff', 10),
    meetings: filterWhere_('Meetings', function (m) { return regMap[m.regNumber]; }).map(function (m) {
      var o = stripRow_(m);
      o.status = o.status || 'Logged'; o.studentName = String(m.regNumber); return o;
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }).slice(0, 40),
    students: my.map(function (s) {
      var sid = presentationStaffId_(user);
      var myRole = supervisorRoleFor_(s, sid) || supRoleLabel_(s, 1);
      var others = supervisorIdsFor_(s).filter(function (id) { return String(id) !== String(sid); });
      return { regNumber: s.regNumber, fullName: '', programme: s.programme, specialisation: s.specialisation, currentStage: s.currentStage,
        passportFileId: '', email: '', phoneNumber: '', stalled: isStalled_(s),
        myRole: myRole, other: lab(others[0]), otherSupervisors: others.map(function (id) { return lab(id); }).filter(Boolean) };
    }),
    submissions: subs.map(function (s) {
      return { id: s.id, regNumber: s.regNumber, studentName: '', type: s.type, status: s.status, supervisorNotes: s.supervisorNotes,
        inspectorComments: s.inspectorComments || '', driveFileUrls: s.driveFileUrls || '', endorsedBy: s.endorsedBy || '', createdAt: s.createdAt, needsEndorsement: needsEndorsement_(s), waitingDays: daysSince_(s.createdAt) };
    }),
    presentationIntents: presentationIntentsForStaff_(user)
  };
}

/* =========================== 15. PUBLIC (NO AUTH) =========================== */
/* Used by the public landing pages (index / register / contact).            */

/** Items for the public Home page marquee: next programme sessions first, then latest announcements. */
function publicAnnouncementItems_() {
  var today = Utilities.formatDate(new Date(), programmeTimezone_(), 'yyyy-MM-dd');
  var events = readTableSafe_('ProgrammeSessions').filter(function (s) {
    var d = String(s.date || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today && String(s.status || 'Scheduled') !== 'Cancelled' && String(s.title || '').trim() !== '';
  }).sort(function (a, b) { return (String(a.date) + ' ' + String(a.startTime || '')).localeCompare(String(b.date) + ' ' + String(b.startTime || '')); });
  var eventItems = events.slice(0, 8).map(function (s) {
    return {
      id: s.id, type: 'programme', title: String(s.title || ''), body: '', createdAt: '',
      date: String(s.date || '').slice(0, 10), startTime: normalizeTime_(s.startTime), endTime: normalizeTime_(s.endTime),
      kind: String(s.kind || ''), venue: String(s.venue || '')
    };
  });
  var list = filterWhere_('Announcements', function (a) { return toBool_(a.active) && String(a.title || '').trim() !== '' && annAudienceOf_(a) === 'all'; });
  list.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  var announcements = list.slice(0, eventItems.length ? 8 : 12).map(function (a) {
    return { id: a.id, type: 'announcement', title: String(a.title || ''), body: String(a.body || ''), createdAt: String(a.createdAt || '') };
  });
  return eventItems.concat(announcements);
}

/** Active announcements for the public Home page. */
function api_publicAnnouncements() {
  return { items: publicAnnouncementItems_() };
}

/** Status check on the public Register page: Pending / Approved / Rejected / Not Found. */
function api_checkRegistrationStatus(regNumber, email) {
  var reg = cleanRegInput_(regNumber);
  if (!validateRegNumber_(reg)) throw new Error('Invalid registration number. Use UA/pg2026/003531, 26/408PHYX/040 (capital letters; the first two digits are the admission year and cannot be in the future), Phd/sci/16586006 or 1750806006.');
  if (rateLimitHit_('status_hour', 120, 3600) || rateLimitHit_('status_' + normReg_(reg), 10, 3600)) throw new Error('Too many checks. Please try again later.');
  var user = findWhere_('Users', function (u) { return normReg_(u.regNumber) === normReg_(reg) && u.role === 'Student'; });
  // The status is shown only to someone who also knows the email address used to register, so the form cannot be used to probe which numbers exist.
  if (!user || cleanEmail_(email).toLowerCase() !== String(user.email || '').trim().toLowerCase())
    return { status: 'Not Found', message: 'No registration found with that number and email address. Please check both and try again.' };
  var st = String(user.status || 'Pending');
  var msg = st === 'Approved' ? 'Your registration has been approved. Your one-time password was emailed to you. Check your Spam/Junk folder, or use Forgot password on the sign-in page.'
    : st === 'Rejected' ? 'Your registration was rejected. Please contact the PG Coordinator.'
    : 'Your registration is awaiting PG Coordinator approval.';
  return { status: st, message: msg };
}

/** The active PG Coordinator's email (falls back to enquiries address). */
function coordinatorEmail_() {
  var u = filterWhere_('Users', function (x) {
    return x.role === 'PG_Coordinator' && toBool_(x.active) && EMAIL_RE.test(String(x.email || ''));
  })[0];
  if (u) return String(u.email);
  return mailEnquiriesAddress_();
}

/* ---- abuse protection for the public endpoints ---- */
/** Fixed-window counter in CacheService (window <= 6 h). Returns true when the limit for this window has been reached; otherwise counts the hit. */
function rateLimitHit_(name, limit, windowSec) {
  var cache = CacheService.getScriptCache(), key = 'pg_rl_' + name + '_' + Math.floor(Date.now() / (windowSec * 1000));
  var n = parseInt(cache.get(key) || '0', 10);
  if (n >= limit) return true;
  cache.put(key, String(n + 1), Math.min(21600, windowSec + 60));
  return false;
}
/** Calendar-day counter kept in Script Properties (CacheService cannot hold a value for 24 h). Returns true when today's cap is reached. */
function dailyCapHit_(name, limit) {
  return withScriptLock_(function () {
    var props = PropertiesService.getScriptProperties(), pk = 'PG_DAY_' + name, today = Utilities.formatDate(new Date(), programmeTimezone_(), 'yyyyMMdd');
    var parts = String(props.getProperty(pk) || '').split(':'), n = parts[0] === today ? parseInt(parts[1] || '0', 10) : 0;
    if (n >= limit) return true;
    props.setProperty(pk, today + ':' + (n + 1));
    return false;
  }, 5000);
}
function capSetting_(key, dflt) { var n = parseInt(getSetting_(key, String(dflt)), 10); return isNaN(n) || n < 1 ? dflt : n; }
/** Cloudflare Turnstile. Switched on by setting the script property TURNSTILE_SECRET (and TURNSTILE_SITE_KEY for the page). Not configured = not required. */
function verifyTurnstile_(token) {
  var secret = PropertiesService.getScriptProperties().getProperty('TURNSTILE_SECRET');
  if (!secret) return true;
  token = String(token || '');
  if (!token || token.length > 2048) throw new Error('Please complete the human check and try again.');
  var ok = false;
  try {
    var r = UrlFetchApp.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'post', payload: { secret: secret, response: token }, muteHttpExceptions: true });
    var j = JSON.parse(r.getContentText()); ok = !!(j && j.success);
  } catch (e) { Logger.log('Turnstile verify: ' + e); throw new Error('The human check could not be verified. Please try again.'); }
  if (!ok) throw new Error('The human check failed. Please reload the page and try again.');
  return true;
}

/** Enquiry from the public Contact page — bell note + audit only, no email to the Coordinator or HoD. */
function api_publicEnquiry(name, email, message, captchaToken) {
  verifyTurnstile_(captchaToken);
  var n = String(name || '').trim();
  var em = cleanEmail_(email);
  var msg = String(message || '').trim();
  if (!validateName_(n)) throw new Error('Please enter your name (at least 2 letters).');
  if (!validateEmail_(em)) throw new Error('Please enter a valid email address, e.g. name@example.com.');
  if (msg.length < 10 || msg.length > 2000) throw new Error('Message must be between 10 and 2000 characters.');
  // The address is supplied by the caller, so a per-address limit alone is bypassed by varying it: the global limits below are what hold.
  var cache = CacheService.getScriptCache();
  var key = 'pg_enq_' + em.toLowerCase();
  var count = parseInt(cache.get(key) || '0', 10);
  if (count >= 3) throw new Error('Please wait a little before sending another enquiry.');
  if (rateLimitHit_('enq_hour', capSetting_('ENQUIRY_HOURLY_MAX', 10), 3600) || dailyCapHit_('enq', capSetting_('ENQUIRY_DAILY_MAX', 30)))
    throw new Error('We are receiving a lot of enquiries right now. Please try again later or email the department directly.');
  cache.put(key, String(count + 1), 3600);
  var summary = msg.replace(/\s+/g, ' ').trim();
  noteOversight_('Public website enquiry — ' + n, 'From ' + n + ' (' + em + '): ' + summary.slice(0, 220));
  try { logAudit_('public', n + ' <' + em + '>', 'PUBLIC_ENQUIRY', em, msg.slice(0, 1000)); } catch (e) { Logger.log('public enquiry audit: ' + e); }
  return { ok: true, message: 'Thank you. Your enquiry has been received. The PG Coordinator and HoD have been notified in the portal.' };
}

/* =========================== 15b. EXTRA FEATURES =========================== */
function L_(fn, a) { return withScriptLock_(function () { return fn.apply(null, a); }, 30000); }
var STAGE_ON_APPROVAL = { 'Research Proposal': '6 - Defence Readiness', 'Signed Proposal Defence Form': '7 - Proposal Defence',
  'Progress Presentation (PPTX)': '11 - Final Examination Intent', 'Final Thesis/Dissertation': '13 - External Examiner Assignment',
  'Final Correction': '16 - Signed Copies and Completion' };
var PRESENTATION_INTENTS = {
  'Title Approval': { stage: '5 - Proposal Submission', warn: '4 - Title Approval', coordinator: false, title: true },
  'Proposal Defence Readiness': { stage: '7 - Proposal Defence', warn: '6 - Defence Readiness' },
  'Proposal Presentation': { stage: '7 - Proposal Defence', warn: '6 - Defence Readiness', legacy: true },
  'Progress Report Presentation': { stage: '9 - Internal Examiner Assignment', warn: '8 - Progress Report Intent' },
  'Final Examination': { stage: '12 - Thesis Submission', warn: '11 - Final Examination Intent' }
};
var PRESENTATION_ACTIVE_STATUSES = ['Pending Supervisors', 'Pending Coordinator', 'Returned'];
function loadOf_(id) { return readTable_('Students').filter(function (s) { return supervisorIdsFor_(s).some(function (x) { return String(x) === String(id); }); }).length; }
function isStalled_(s) {
  var t = new Date(String(s.updatedAt || s.createdAt).replace(' ', 'T')).getTime();
  return !!t && s.currentStage !== STAGE_COMPLETE && (Date.now() - t) / 864e5 > 90;
}
function notifyStudent_(reg, subject, text) {
  try {
    var u = userByRegExact_(reg);
    addNote_(reg, subject + ': ' + String(text).slice(0, 200));
    if (u && (u.emailPref || 'instant') === 'instant' && EMAIL_RE.test(String(u.email || ''))) sendPortalMail_({ to: u.email, subject: subject + ' — ' + reg, body: 'Dear ' + (u.fullName || 'Student') + ',\n\n' + text + '\n\n' + CFG.APP_NAME });
  } catch (e) { Logger.log('notifyStudent_ failed: ' + e); }
}
/** The stage a student is put at when this document type is approved (null when approval does not move the stage). */
function stageAfterApproval_(type, stu) {
  var target = STAGE_ON_APPROVAL[type]; if (!target) return null;
  if (type === 'Progress Presentation (PPTX)') target = isPhd_(stu && stu.programme) ? S_.SECOND_INTERNAL : '11 - Final Examination Intent';
  return target;
}
function autoAdvance_(sub) {
  var target = STAGE_ON_APPROVAL[sub.type]; if (!target) return;
  var stu = studentByReg_(sub.regNumber);
  if (!stu) return;
  if (sub.type === 'Progress Presentation (PPTX)') {
    // The progress presentation is the first internal examination for everyone. Only PhD students then
    // enter the extra 10b gate; MSc/MPhil go straight to Final Examination Intent as before.
    target = isPhd_(stu.programme) ? S_.SECOND_INTERNAL : '11 - Final Examination Intent';
  }
  if (CFG.JOURNEY_STAGES.indexOf(target) <= CFG.JOURNEY_STAGES.indexOf(stu.currentStage)) return;
  updateRow_('Students', stu.id, { currentStage: target, updatedAt: nowIso_() });
  stu.currentStage = target; try { stageEntered_(stu, target); } catch (e) { Logger.log('stageEntered_: ' + e); }
  logAudit_('system', 'auto', 'AUTO_STAGE', sub.regNumber, target);
  notifyStudent_(sub.regNumber, 'Journey stage updated', 'Your ' + sub.type + ' was approved. Your stage is now: ' + target + '.');
}
/** Emails an announcement to its audience (BCC, 50 per message). Returns the number of recipients. */
function broadcast_(title, body, audience, programme) {
  return sendBcc_(broadcastList_(audience, programme), 'Announcement: ' + title, body);   // only for callers that do not hold the lock (the daily reminder trigger)
}
function broadcastList_(audience, programme) {
  var wantStu = audience === 'students' || audience === 'all', wantStaff = audience === 'staff' || audience === 'all';
  var stuRegs = {};
  if (wantStu) readTable_('Students').forEach(function (s) { if (!programme || programme === 'all' || s.programme === programme) stuRegs[s.regNumber] = 1; });
  var seen = {}, list = [];
  readTable_('Users').forEach(function (u) {
    var em = String(u.email || '').trim().toLowerCase();
    if (!EMAIL_RE.test(em) || seen[em] || String(u.status) !== 'Approved' || !toBool_(u.active)) return;
    if (u.role === 'PG_Coordinator' || u.role === 'HoD') return;   // role notices are portal-bell only
    var isStu = u.role === 'Student';
    if ((isStu && wantStu && stuRegs[u.regNumber]) || (!isStu && wantStaff)) { seen[em] = 1; list.push(em); }
  });
  return list;
}
function upcomingDeadlines_() {
  var today = nowIso_().slice(0, 10);
  return filterWhere_('Deadlines', function (d) { return String(d.date) >= today; }).map(stripRow_).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
}
function api_addDeadline_l(token, title, date) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot add deadlines.');
  if (!String(title || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('Title and a valid date are required.');
  var r = appendRow_('Deadlines', { title: String(title).trim().slice(0, 200), date: date, createdBy: user.id, createdAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'ADD_DEADLINE', r.id, title + ' ' + date); return { id: r.id };
}
function api_addDeadline() { return L_(api_addDeadline_l, arguments); }
/** Run installReminderTrigger() once: emails students 7 days and 1 day before each deadline. */
function installReminderTrigger() { ensureTrigger_('sendDeadlineReminders', function (b) { b.everyDays(1).atHour(8); }); }
/** Creates a time-based trigger for fn only if the project does not already have one for it (running an installer twice must not double the emails). */
function ensureTrigger_(fn, configure) {
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === fn; });
  if (exists) { Logger.log('Trigger already installed: ' + fn); return false; }
  var b = ScriptApp.newTrigger(fn).timeBased(); configure(b); b.create(); return true;
}
function sendDeadlineReminders() {
  var tz = programmeTimezone_();
  [7, 1].forEach(function (n) { try {
    var d = new Date(Date.now() + n * 864e5), key = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
    filterWhere_('Deadlines', function (x) { return String(x.date) === key; }).forEach(function (x) { try { broadcast_('Reminder: ' + x.title, x.title + ' is due on ' + x.date + ' (' + n + ' day(s) from now).', 'all'); } catch (e) { Logger.log('deadline reminder ' + x.title + ': ' + e); } });
    filterWhere_('ProgrammeSessions', function (x) { return String(x.date) === key && String(x.status || 'Scheduled') !== 'Cancelled'; }).forEach(function (x) {
      try { broadcast_('Reminder: ' + x.title, x.title + ' is on ' + x.date + (normalizeTime_(x.startTime) ? ' at ' + normalizeTime_(x.startTime) : '') + (x.venue ? ' (' + x.venue + ')' : '') + ' - ' + n + ' day(s) from now.', 'all'); } catch (e) { Logger.log('session reminder ' + x.title + ': ' + e); }
    });
  } catch (e) { Logger.log('sendDeadlineReminders (' + n + ' day): ' + e); } });
}

/* ---- one-year PG academic development programme calendar ---- */
var PROGRAMME_KINDS = ['Practical Training', 'Programme Seminar', 'Publication Workshop', 'Output Due'];
var PROGRAMME_PLAN = [
  { m: 1, month: '2026-11', practical: '2026-11-12', seminar: '2026-11-26', workshop: false,
    semTitle: 'Postgraduate orientation: PG regulations, supervision and milestones', semOut: 'Personal milestone timeline agreed with supervisor.',
    pracTitle: 'MS Word I: page setup, margins, fonts, spacing and section breaks', pracOut: 'Correctly formatted thesis template.' },
  { m: 2, month: '2026-12', practical: '2026-12-10', seminar: '2026-12-17', workshop: false,
    semTitle: 'Developing a researchable topic: gaps, problem statement and objectives', semOut: 'Draft problem statement and objectives.',
    pracTitle: 'Academic searching: Google Scholar, databases, keywords and Boolean operators', pracOut: 'Refined topic and documented literature search.' },
  { m: 3, month: '2027-01', practical: '2027-01-14', seminar: '2027-01-28', workshop: true,
    semTitle: 'Critical literature review: synthesis, comparison and research gaps', semOut: 'Five-paper literature matrix.',
    pracTitle: 'EndNote I: importing, organising and managing references and PDFs', pracOut: 'Organised reference library and literature matrix.',
    workTitle: 'Understanding the publishing landscape', workOut: 'One-page comparison of peer-reviewed and non-indexed journals.' },
  { m: 4, month: '2027-02', practical: '2027-02-11', seminar: '2027-02-25', workshop: false,
    semTitle: 'Research proposal structure: background, problem, aim and methodology', semOut: 'Proposal outline with timeline.',
    pracTitle: 'MS Word II: styles, heading hierarchy, contents and cross-references', pracOut: 'Structured proposal draft.' },
  { m: 5, month: '2027-03', practical: '2027-03-11', seminar: '2027-03-25', workshop: true,
    semTitle: 'Research methodology and reproducibility in physics', semOut: 'Method paragraph reviewed by a peer.',
    pracTitle: 'Research data workflows: file organisation, metadata and version control', pracOut: 'Documented research workflow.',
    workTitle: 'Indexing and journal rankings: Web of Science, Scopus and metrics', workOut: 'Indexing-status check of five journals.' },
  { m: 6, month: '2027-04', practical: '2027-04-08', seminar: '2027-04-29', workshop: true,
    semTitle: 'Academic integrity: plagiarism, responsible AI, ethics and authorship', semOut: 'Short reflection on two integrity cases.',
    pracTitle: 'EndNote II: citations, bibliographies and citation styles', pracOut: 'Correctly cited document and verified reference list.',
    workTitle: 'Spotting predatory and hijacked journals', workOut: 'Completed journal due-diligence checklist.' },
  { m: 7, month: '2027-05', practical: '2027-05-13', seminar: '2027-05-27', workshop: false,
    semTitle: 'Scientific writing and reporting results, figures, tables and units', semOut: 'Revised results paragraph.',
    pracTitle: 'MS Word III: equations, numbering, symbols and cross-references', pracOut: 'Formatted technical section with equations and figures.' },
  { m: 8, month: '2027-06', practical: '2027-06-10', seminar: '2027-06-24', workshop: true,
    semTitle: 'Data interpretation and discussion: evidence, inference and conclusions', semOut: 'Discussion paragraph.',
    pracTitle: 'Scientific figures and tables: plotting, labels, scales and uncertainty', pracOut: 'Results section with clear figures and tables.',
    workTitle: 'Selecting the right journal: scope, guidelines and open access', workOut: 'Shortlist of three target journals with justification.' },
  { m: 9, month: '2027-07', practical: '2027-07-08', seminar: '2027-07-29', workshop: true,
    semTitle: 'Dissertation and thesis preparation: coherence and requirements', semOut: 'Chapter plan with writing schedule.',
    pracTitle: 'LaTeX/Overleaf: structure, equations, references and cross-referencing', pracOut: 'Sample typeset technical chapter.',
    workTitle: 'Preparing a manuscript for submission', workOut: 'Manuscript draft in the target journal template.' },
  { m: 10, month: '2027-08', practical: '2027-08-12', seminar: '2027-08-26', workshop: true,
    semTitle: 'Research publication: journal articles, peer review and predatory publishing', semOut: 'Short note on lessons learned.',
    pracTitle: 'Similarity checking: interpreting reports and ethical paraphrasing', pracOut: 'Revised manuscript or proposal.',
    workTitle: 'Online submission systems: Editorial Manager hands-on', workOut: 'Complete practice submission in Editorial Manager.' },
  { m: 11, month: '2027-09', practical: '2027-09-09', seminar: '2027-09-30', workshop: true,
    semTitle: 'Proposal and thesis defence: presenting methods and answering questions', semOut: 'Ten anticipated questions with draft answers.',
    pracTitle: 'Scientific presentation: slides, equations, plots and timing', pracOut: 'Timed presentation with feedback.',
    workTitle: 'Peer review and revision: responding to editors and reviewers', workOut: 'Response-to-reviewers letter for a mock report.' },
  { m: 12, month: '2027-10', practical: '2027-10-14', seminar: '2027-10-28', workshop: true,
    semTitle: 'Annual progress review: milestones, challenges and next-year plans', semOut: 'Progress report and next-year plan.',
    pracTitle: 'Final document audit: formatting, citations, references and compliance', pracOut: 'Completed quality-assurance checklist and improvement plan.',
    workTitle: 'Post-acceptance and visibility: proofs, licences and profiles', workOut: 'Personal publication plan and online researcher profile.' }
];
function programmeTimezone_() { return getSetting_('PROGRAMME_TIMEZONE', 'Africa/Lagos'); }
function programmeStartMonth_() { return getSetting_('PROGRAMME_START_MONTH', '2026-11'); }
function programmeSeedRows_() {
  var rows = [];
  PROGRAMME_PLAN.forEach(function (p) {
    rows.push({ month: p.m, kind: 'Practical Training', title: 'Month ' + p.m + ': ' + p.pracTitle, date: p.practical, startTime: '10:00', endTime: '13:00', venue: 'PG Class', notes: 'Practical training. Required output: ' + p.pracOut, status: 'Scheduled' });
    rows.push({ month: p.m, kind: 'Programme Seminar', title: 'Month ' + p.m + ': ' + p.semTitle, date: p.seminar, startTime: '10:00', endTime: '12:00', venue: 'PG Class', notes: 'Seminar. Required output: ' + p.semOut, status: 'Scheduled' });
    if (p.workshop) rows.push({ month: p.m, kind: 'Publication Workshop', title: 'Month ' + p.m + ': ' + p.workTitle, date: p.practical, startTime: '14:00', endTime: '17:00', venue: 'PG Class', notes: 'Publication skills workshop. Required output: ' + p.workOut, status: 'Scheduled' });
    var outputs = [p.semOut, p.pracOut, p.workOut].filter(Boolean).join('; ');
    rows.push({ month: p.m, kind: 'Output Due', title: 'Month ' + p.m + ': outputs due', date: p.seminar, startTime: '10:00', endTime: '12:00', venue: 'PG Class', notes: 'Submit at the seminar: ' + outputs, status: 'Scheduled' });
  });
  return rows;
}
function seedProgrammeSessions_() {
  if (String(getSetting_('PROGRAMME_SEEDED', 'no')).toLowerCase() === 'yes') return 0;
  var existing = {}, added = 0;
  readTableSafe_('ProgrammeSessions').forEach(function (r) { existing[String(r.month) + '|' + String(r.kind)] = 1; });
  programmeSeedRows_().forEach(function (r) {
    if (existing[String(r.month) + '|' + String(r.kind)]) return;
    appendRow_('ProgrammeSessions', {
      month: r.month, kind: r.kind, title: r.title, date: r.date, startTime: r.startTime, endTime: r.endTime,
      venue: r.venue, notes: r.notes, status: r.status, createdBy: 'system', createdAt: nowIso_(), updatedAt: nowIso_()
    });
    added++;
  });
  setSetting_('PROGRAMME_SEEDED', 'yes');
  logAudit_('system', 'programme', 'SEED_PROGRAMME', programmeStartMonth_(), added + ' programme session(s)');
  return added;
}
/** RUN ONCE from the editor if you prefer to seed manually; the calendar also seeds itself on first load. */
function seedProgrammeSessions() { return withScriptLock_(seedProgrammeSessions_, 30000); }
function validTime_(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || '')); }
function normalizeTime_(t) {
  var m = String(t || '').match(/([01]?\d|2[0-3]):([0-5]\d)/);
  return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
}
function programmeSessionView_(s) {
  return {
    id: s.id, month: String(s.month || ''), kind: String(s.kind || ''), title: String(s.title || ''),
    date: String(s.date || ''), startTime: normalizeTime_(s.startTime), endTime: normalizeTime_(s.endTime),
    venue: String(s.venue || ''), notes: String(s.notes || ''), status: String(s.status || 'Scheduled'),
    createdBy: String(s.createdBy || ''), updatedAt: String(s.updatedAt || '')
  };
}
function api_getProgrammeCalendar(token) {
  var user = requireUser_(token);
  if (String(getSetting_('PROGRAMME_SEEDED', 'no')).toLowerCase() !== 'yes') withScriptLock_(function () { seedProgrammeSessions_(); }, 30000);
  var sessions = readTableSafe_('ProgrammeSessions').map(programmeSessionView_).sort(function (a, b) {
    return (a.date + ' ' + a.startTime).localeCompare(b.date + ' ' + b.startTime) || a.title.localeCompare(b.title);
  });
  var deadlines = readTableSafe_('Deadlines').map(function (d) {
    return { id: d.id, title: String(d.title || ''), date: String(d.date || ''), notes: '' };
  }).sort(function (a, b) { return a.date.localeCompare(b.date); });
  var seminars = readTableSafe_('Seminars').map(function (s) {
    return { id: s.id, title: String(s.title || ''), date: String(s.date || ''), venue: String(s.venue || ''), presenters: String(s.presenters || '') };
  }).sort(function (a, b) { return a.date.localeCompare(b.date); });
  var meetings = [];
  if (user.role === 'Student') {
    meetings = filterWhere_('Meetings', function (m) { return String(m.regNumber) === String(user.regNumber); });
  } else if (canSupervise_(user)) {
    var regs = filterWhere_('Students', function (s) { return supOf_(user, s); }).map(function (s) { return String(s.regNumber); });
    meetings = filterWhere_('Meetings', function (m) { return regs.indexOf(String(m.regNumber)) !== -1; });
  }
  meetings = meetings.map(function (m) {
    return { id: m.id, title: 'Supervision meeting' + (m.regNumber ? ' (' + m.regNumber + ')' : ''), date: String(m.date || ''), startTime: normalizeTime_(m.time), endTime: '', venue: String(m.venue || ''), notes: String(m.notes || ''), status: String(m.status || 'Logged') };
  }).sort(function (a, b) { return (a.date + ' ' + a.startTime).localeCompare(b.date + ' ' + b.startTime); });
  return {
    timezone: programmeTimezone_(), startMonth: programmeStartMonth_(),
    sessions: sessions, deadlines: deadlines, seminars: seminars, meetings: meetings,
    canEdit: user.role === 'PG_Coordinator'
  };
}
function api_saveProgrammeSession_l(token, payload) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can edit the programme calendar.');
  payload = payload || {};
  var title = String(payload.title || '').trim(), date = String(payload.date || '').trim();
  var kind = String(payload.kind || '').trim(), status = String(payload.status || 'Scheduled').trim();
  var month = String(payload.month || '').trim();
  var monthNum = parseInt(month, 10);
  if (/^\d{1,2}$/.test(month)) {
    if (!(monthNum >= 1 && monthNum <= 12)) throw new Error('A valid month is required.');
    month = monthNum;
  } else if (!/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(month)) {
    throw new Error('A valid month is required.');
  }
  if (!title) throw new Error('Title is required.');
  if (title.length > 200) throw new Error('Title must be 200 characters or fewer.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('A valid date is required.');
  if (PROGRAMME_KINDS.indexOf(kind) === -1) throw new Error('Invalid session type.');
  if (['Scheduled', 'Cancelled'].indexOf(status) === -1) throw new Error('Invalid status.');
  var startTime = String(payload.startTime || '').trim(), endTime = String(payload.endTime || '').trim();
  if (startTime && !validTime_(startTime)) throw new Error('Start time must be HH:mm.');
  if (endTime && !validTime_(endTime)) throw new Error('End time must be HH:mm.');
  if (startTime && endTime && endTime < startTime) throw new Error('End time must be after the start time.');
  startTime = normalizeTime_(startTime); endTime = normalizeTime_(endTime);
  var row = {
    month: month, kind: kind, title: title, date: date, startTime: startTime, endTime: endTime,
    venue: String(payload.venue || '').trim().slice(0, 200), notes: String(payload.notes || '').slice(0, 2000),
    status: status, updatedAt: nowIso_()
  };
  if (payload.id) {
    if (!findById_('ProgrammeSessions', payload.id)) throw new Error('Programme session not found.');
    updateRow_('ProgrammeSessions', payload.id, row);
    logAudit_(user.id, user.regNumber, 'EDIT_PROGRAMME_SESSION', payload.id, title + ' ' + date);
    return { ok: true, id: payload.id };
  }
  row.createdBy = user.id; row.createdAt = nowIso_();
  var created = appendRow_('ProgrammeSessions', row);
  logAudit_(user.id, user.regNumber, 'ADD_PROGRAMME_SESSION', created.id, title + ' ' + date);
  return { ok: true, id: created.id };
}
function api_saveProgrammeSession() { return L_(api_saveProgrammeSession_l, arguments); }
function api_deleteProgrammeSession_l(token, id) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can edit the programme calendar.');
  if (!deleteRow_('ProgrammeSessions', id)) throw new Error('Programme session not found.');
  logAudit_(user.id, user.regNumber, 'DELETE_PROGRAMME_SESSION', id, '');
  return { ok: true };
}
function api_deleteProgrammeSession() { return L_(api_deleteProgrammeSession_l, arguments); }
function api_addMeeting_l(token, reg, date, notes, actions) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot log meetings.');
  var stu = studentByReg_(reg);
  if (!stu) throw new Error('Student not found.');
  if (assignedSupervisor_(user) && !supOf_(user, stu)) throw new Error('Not your student.');
  if (!String(notes || '').trim()) throw new Error('Meeting notes are required.');
  var r = appendRow_('Meetings', { regNumber: reg, date: String(date || nowIso_().slice(0, 10)), notes: String(notes).slice(0, 3000), actions: String(actions || '').slice(0, 2000), createdBy: user.fullName, createdAt: nowIso_(), status: 'Logged' });
  logAudit_(user.id, user.regNumber, 'LOG_MEETING', reg, String(notes).slice(0, 80));
  notifyStudent_(reg, 'Supervision meeting logged', 'A meeting on ' + date + ' was logged by ' + user.fullName + '.\nAction points: ' + (actions || 'None')); return { id: r.id };
}
function api_addMeeting() { return L_(api_addMeeting_l, arguments); }

/* ---- scheduled supervision meetings (with calendar file), recording notes, student acknowledgement ---- */
function meetingAccess_(user, m) {
  var stu = studentByReg_(m.regNumber);
  if (!stu) throw new Error('Student not found.');
  if (assignedSupervisor_(user) && !supOf_(user, stu)) throw new Error('Not your student.');
  if (SUPERVISOR_ROLES_.indexOf(user.role) === -1) throw new Error('You cannot manage meetings.');
  return stu;
}
function icsEsc_(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function meetingIcs_(m, stuName) {
  var d = String(m.date).replace(/-/g, ''), t = String(m.time || '10:00').split(':'), h = parseInt(t[0], 10), mi = t[1] || '00';
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  var start = d + 'T' + pad(h) + mi + '00', end = d + 'T' + pad(Math.min(h + 1, 23)) + mi + '00';
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//' + icsEsc_(CFG.APP_NAME) + '//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:meeting-' + m.id + '@pg-portal', 'DTSTAMP:' + Utilities.formatDate(new Date(), 'UTC', "yyyyMMdd'T'HHmmss'Z'"), 'DTSTART:' + start, 'DTEND:' + end,
    'SUMMARY:' + icsEsc_('Supervision meeting \u2014 ' + stuName), 'LOCATION:' + icsEsc_(m.venue), 'DESCRIPTION:' + icsEsc_(m.notes), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}
function api_scheduleMeeting_l(token, reg, date, time, venue, agenda) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot schedule meetings.');
  var stu = studentByReg_(reg);
  if (!stu) throw new Error('Student not found.');
  if (assignedSupervisor_(user) && !supOf_(user, stu)) throw new Error('Not your student.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('Choose the meeting date.');
  if (String(date) < nowIso_().slice(0, 10)) throw new Error('The meeting date cannot be in the past.');
  var tm = String(time || '10:00').trim(); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(tm)) throw new Error('Enter the time as HH:MM (24-hour).');
  var r = appendRow_('Meetings', { regNumber: reg, date: date, time: tm, venue: String(venue || '').trim().slice(0, 200), notes: String(agenda || '').trim().slice(0, 1000), actions: '', createdBy: user.fullName, createdAt: nowIso_(), status: 'Scheduled' });
  var name = fullNameOf_(stu), ics = meetingIcs_({ id: r.id, date: date, time: tm, venue: r.venue, notes: r.notes }, name);
  var to = {}; [stu.email, user.email].concat(supervisorEmails_(supervisorIdsFor_(stu))).forEach(function (e) { e = String(e || '').trim().toLowerCase(); if (EMAIL_RE.test(e)) to[e] = 1; });
  var addrs = Object.keys(to);
  if (addrs.length) { try { sendPortalMail_({ to: addrs.join(','), subject: 'Supervision meeting ' + date + ' ' + tm + ' \u2014 ' + name,
    body: 'A supervision meeting has been scheduled.\n\nStudent: ' + name + ' (' + reg + ')\nDate: ' + date + '\nTime: ' + tm + '\nVenue: ' + (r.venue || 'To be confirmed') + (r.notes ? '\nAgenda: ' + r.notes : '') + '\nScheduled by: ' + user.fullName + '\n\nOpen the attached calendar file to add it to your calendar.',
    attachments: [Utilities.newBlob(ics, 'text/calendar', 'supervision-meeting.ics')] }); } catch (e) { Logger.log('meeting mail: ' + e); } }
  addNote_(reg, 'Meeting scheduled by ' + user.fullName + ': ' + date + ' ' + tm + (r.venue ? ' at ' + r.venue : ''));
  logAudit_(user.id, user.regNumber, 'SCHEDULE_MEETING', reg, date + ' ' + tm);
  return { id: r.id };
}
function api_scheduleMeeting() { return L_(api_scheduleMeeting_l, arguments); }
function api_completeMeeting_l(token, id, notes, actions) {
  var user = requireUser_(token), m = findById_('Meetings', id); if (!m) throw new Error('Meeting not found.');
  meetingAccess_(user, m);
  if ((m.status || 'Logged') !== 'Scheduled') throw new Error('Only scheduled meetings can be completed.');
  if (!String(notes || '').trim()) throw new Error('Meeting notes are required.');
  updateRow_('Meetings', id, { notes: String(notes).trim().slice(0, 3000), actions: String(actions || '').trim().slice(0, 2000), status: 'Logged', createdBy: user.fullName });
  logAudit_(user.id, user.regNumber, 'LOG_MEETING', m.regNumber, String(notes).slice(0, 80));
  notifyStudent_(m.regNumber, 'Meeting notes recorded', 'Notes for your meeting on ' + m.date + ' were recorded by ' + user.fullName + '.\nAction points: ' + (actions || 'None') + '\nPlease open your dashboard and acknowledge them.');
  return { ok: true };
}
function api_completeMeeting() { return L_(api_completeMeeting_l, arguments); }
function api_cancelMeeting_l(token, id) {
  var user = requireUser_(token), m = findById_('Meetings', id); if (!m) throw new Error('Meeting not found.');
  meetingAccess_(user, m);
  if ((m.status || 'Logged') !== 'Scheduled') throw new Error('Only scheduled meetings can be cancelled.');
  updateRow_('Meetings', id, { status: 'Cancelled' });
  notifyStudent_(m.regNumber, 'Meeting cancelled', 'The meeting on ' + m.date + (m.time ? ' ' + m.time : '') + ' was cancelled by ' + user.fullName + '.');
  logAudit_(user.id, user.regNumber, 'CANCEL_MEETING', m.regNumber, m.date);
  return { ok: true };
}
function api_cancelMeeting() { return L_(api_cancelMeeting_l, arguments); }
function api_ackMeeting_l(token, id) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can acknowledge meeting notes.');
  var m = findById_('Meetings', id);
  if (!m || String(m.regNumber) !== String(user.regNumber)) throw new Error('Meeting not found.');
  if ((m.status || 'Logged') !== 'Logged') throw new Error('There are no notes to acknowledge yet.');
  if (m.ackAt) throw new Error('You have already acknowledged these notes.');
  updateRow_('Meetings', id, { ackAt: nowIso_() });
  var by = findWhere_('Users', function (u) { return String(u.fullName) === String(m.createdBy) && u.role !== 'Student'; });
  if (by) addNote_(by.regNumber, user.fullName + ' acknowledged the notes of the meeting on ' + m.date);
  logAudit_(user.id, user.regNumber, 'ACK_MEETING', id, m.date);
  return { ok: true };
}
function api_ackMeeting() { return L_(api_ackMeeting_l, arguments); }
function api_resubmit_l(token, id, url) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can resubmit.');
  var sub = findById_('Submissions', id);
  if (!sub || String(sub.regNumber) !== String(user.regNumber)) throw new Error('Submission not found.');
  if (['Rejected', 'Changes Requested'].indexOf(sub.status) === -1) throw new Error('Only rejected or change-requested submissions can be resubmitted.');
  var stuForStage = studentByReg_(user.regNumber);
  validateSubmissionStage_(stuForStage, sub.type);
  if (!urlsFromText_(url).length) throw new Error('A valid link is required.');
  assertUploadLinkKind_(sub.type, url, user);
  updateRow_('Submissions', id, { history: pushFileHistory_(sub, 'Resubmitted', url, '', 'After: ' + String(sub.status || ''), user.fullName), driveFileUrls: String(url).trim(), status: 'Submitted', supervisorNotes: String(sub.supervisorNotes || ''), updatedAt: nowIso_(), compliance: '', endorsedBy: '', checklist: '', similarity: '', similarityUrl: '', similarityBy: '', similarityAt: '', reviewedBy: '', reviewedAt: '', lastRemindedAt: '' });
  syncStudentFileLink_(user.regNumber, sub.type, String(url).trim(), nowIso_());
  logAudit_(user.id, user.regNumber, 'RESUBMIT', id, 'After: ' + sub.status + ' / ' + String(sub.inspectorComments || '').slice(0, 80)); return { ok: true };
}
function api_resubmit() {
  var res = L_(api_resubmit_l, arguments);
  try { var sub = findById_('Submissions', arguments[1]); if (sub) { shareSubmissionFiles_(sub); afterSubmissionSent_(sub); } } catch (e) { Logger.log('share after resubmit: ' + e); }
  return res;
}
/** Config-driven replace: any document whose catalogue entry allows resubmission may be replaced while its
 *  stage is open. The old file stays in Drive and the change is recorded in the submission history. */
function api_replaceSubmission_l(token, id, url) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can replace their documents.');
  var sub = findById_('Submissions', id);
  if (!sub || String(sub.regNumber) !== String(user.regNumber)) throw new Error('Submission not found.');
  var doc = documentByType_(sub.type);
  if (!doc || !doc.resubmit || doc.uploader !== 'Student') throw new Error('This document cannot be replaced.');
  var wasDraft = String(sub.status) === 'Draft', wasApproved = String(sub.status) === 'Approved';
  if (!wasDraft) validateSubmissionStage_(studentByReg_(user.regNumber), sub.type);
  assertUploadLinkKind_(sub.type, url, user);
  var now = nowIso_(), newUrl = String(url).trim(), note = wasDraft ? 'Draft file replaced' : 'Replacement uploaded', reverted = '';
  if (wasApproved) {
    var stu = studentByReg_(user.regNumber), approvalStage = stageAfterApproval_(sub.type, stu);
    /* Revert only when this document's approval is what moved the student, and they are still exactly there.
     * Receipts, certificates and other non-advancing documents never move the stage; a student who has moved
     * on past the approval stage is not pulled back. */
    if (stu && approvalStage && doc.stage && doc.stage !== 'registration' && stageIdx_(stu.currentStage) === stageIdx_(approvalStage) && stageIdx_(doc.stage) < stageIdx_(approvalStage)) {
      updateRow_('Students', stu.id, { currentStage: doc.stage, updatedAt: now });
      stu.currentStage = doc.stage;
      reverted = doc.stage;
      note += '; stage reverted to ' + doc.stage;
      logAudit_('system', 'auto', 'AUTO_STAGE_REVERT', stu.regNumber, doc.stage + ' (approved ' + sub.type + ' replaced)');
      notifyStudent_(stu.regNumber, 'Journey stage updated', 'You replaced your approved ' + sub.type + ', so it needs to be reviewed again. Your stage is now: ' + doc.stage + '.');
    }
  }
  updateRow_('Submissions', id, {
    history: pushFileHistory_(sub, 'Replaced', newUrl, '', note, user.fullName),
    driveFileUrls: newUrl, status: wasDraft ? 'Draft' : 'Submitted',
    inspectorComments: '', compliance: '', updatedAt: now, endorsedBy: '', checklist: '', similarity: '', similarityUrl: '', similarityBy: '', similarityAt: '', reviewedBy: '', reviewedAt: '', lastRemindedAt: ''
  });
  syncStudentFileLink_(user.regNumber, sub.type, newUrl, now);
  logAudit_(user.id, user.regNumber, 'REPLACE_SUBMISSION', id, sub.type + ': replacement uploaded' + (reverted ? '; stage reverted to ' + reverted : ''));
  return { ok: true, draft: wasDraft, stageReverted: reverted };
}
function api_replaceSubmission() {
  var res = L_(api_replaceSubmission_l, arguments);
  try { var sub = findById_('Submissions', arguments[1]); if (sub && String(sub.status) !== 'Draft') { shareSubmissionFiles_(sub); afterSubmissionSent_(sub); } } catch (e) { Logger.log('share after replace: ' + e); }
  return res;
}
function api_resetStudentPassword_l(token, reg) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can reset passwords.');
  var u = (function (u) { return u && u.role === 'Student' ? u : null; })(userByRegExact_(reg));
  if (!u) throw new Error('Student account not found.');
  var pw = issueTempPassword_(u), sent = false;
  logAudit_(user.id, user.regNumber, 'RESET_PASSWORD', reg, 'Reset to a new one-time password');
  addNote_(reg, 'Your password was reset by the PG Coordinator. Check your email for the one-time password.');
  try {
    sent = sendPortalMail_({ immediate: true, securityMail: true, to: u.email, subject: 'Password reset — ' + reg, body: 'Dear ' + (u.fullName || 'Student') + ',\n\nYour password was reset by the PG Coordinator.\nOne-time password: ' + pw + '\n\nSign in with it and you will be asked to choose a new password.\n\n' + CFG.APP_NAME,
      htmlBody: '<p style="margin:0 0 12px">Dear <strong>' + escHtml_(u.fullName || 'Student') + '</strong>, your password was reset by the PG Coordinator.</p><p style="margin:0 0 12px">One-time password: <strong style="font-family:monospace">' + escHtml_(pw) + '</strong></p><p style="color:#66756f;font-size:13px">Sign in with it and you will be asked to choose a new password.</p>' });
  } catch (e) { Logger.log('reset mail failed: ' + e); }
  return sent ? { ok: true, emailed: true } : { ok: true, emailed: false, tempPassword: pw };   // only revealed to the Coordinator when the email could not be sent
}
function api_resetStudentPassword() { return L_(api_resetStudentPassword_l, arguments); }
function api_getAuditLog(token) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD', 'SuperAdmin'], 'Access denied.');
  return readTableTail_('AuditLog', 300).reverse().map(function (r) { return { at: r.at, actor: r.actorUsername, action: r.action, target: r.target, detail: r.detail, student: r.studentReg || '' }; });
}

/* =========================== 15c. RESET, UPLOAD, BELL, MESSAGES, CHECKLIST =========================== */
function supOf_(user, s) {
  var ids = [String(user.id), String(user.regNumber)];
  // A login whose ID differs from its Staff ID is still matched through its Staff record (email / name), memoised per request.
  if (canSupervise_(user)) { if (user.__sid === undefined) { try { user.__sid = presentationStaffId_(user) || ''; } catch (e) { user.__sid = ''; } } if (user.__sid) ids.push(String(user.__sid)); }
  return supervisorIdsFor_(s).some(function (id) { return ids.indexOf(String(id)) > -1; }); }
function checklistFor_(type) {
  var doc = documentByType_(type);
  if (doc && DOCUMENT_CHECKLISTS[doc.id]) return DOCUMENT_CHECKLISTS[doc.id].slice();
  if (isPaymentType_(type)) return ['Document is complete and legible', 'Student name / registration number and amount are shown'];
  if (type === 'Plagiarism Certificate') return ['Certificate is complete and legible', 'Student name and similarity percentage are shown', 'Similarity is within the allowed limit'];
  if (type === 'Internal Examiner and Other Observations' || type === 'Internal Examiner and Other Observations (Second Internal)')
    return ['Document is complete and legible', 'Examiner(s) clearly identified'];
  if (type === 'Comment-by-Comment Response (External Examiner)' || INTERNAL_RESPONSE_TYPES.indexOf(type) !== -1 || SECOND_INTERNAL_TYPES.indexOf(type) !== -1)
    return ['Every examiner comment has a response', 'Each response states where the work was changed', 'Supervisor endorsement attached'];
  var FMT = 'Formatting meets the SFRRP template (margins, font, spacing, page numbers)', PRE = 'Preliminary pages and abstract meet the template';
  if (type === 'Final Correction')
    return [FMT, PRE, 'References complete and consistent (APA 6th)', 'Examiners\u2019 corrections addressed', 'Supervisor endorsement attached'];
  var l = [FMT, 'References complete and consistent (APA 6th)', 'Similarity / plagiarism within allowed limit', 'Supervisor endorsement attached'];
  if (type === 'Final Thesis/Dissertation') l.splice(1, 0, PRE);
  return l;
}
function addNote_(reg, text) { try { appendRow_('Notifications', { regNumber: reg, text: String(text).slice(0, 300), read: false, createdAt: nowIso_() }); } catch (e) { Logger.log('addNote_ ' + e); } }
function api_getNotifications(token, filter) {
  var user = requireUser_(token);
  var mine = readTableTail_('Notifications', 1500).filter(function (n) { return String(n.regNumber) === String(user.regNumber); });
  var items = mine.slice().reverse().map(function (n) { return { id: n.id, text: n.text, at: n.createdAt, read: toBool_(n.read) }; });
  var unread = items.filter(function (n) { return !n.read; }).length;
  var shown = String(filter || '') === 'unread' ? items.filter(function (n) { return !n.read; }) : items;
  return { unread: unread, total: items.length, items: shown.slice(0, 60) };
}
/** Marks one notification read; the bell modal calls this per item. */
function api_markNotificationRead(token, id) {
  var user = requireUser_(token), n = findById_('Notifications', id);
  if (!n || String(n.regNumber) !== String(user.regNumber)) throw new Error('Notification not found.');
  if (!toBool_(n.read)) {
    withScriptLock_(function () {
      writeRowPatch_(getSheet_('Notifications'), sheetHeaders_('Notifications'), n._row, { read: true });
      invalidateTable_('Notifications');
    }, 30000);
  }
  return { ok: true };
}
function api_markNotificationsRead(token) {
  var user = requireUser_(token);
  var unread = readTableTail_('Notifications', 1500).filter(function (n) { return String(n.regNumber) === String(user.regNumber) && !toBool_(n.read); });
  if (unread.length) withScriptLock_(function () {
    var sheet = getSheet_('Notifications'), headers = sheetHeaders_('Notifications');
    unread.forEach(function (n) { writeRowPatch_(sheet, headers, n._row, { read: true }); });
    invalidateTable_('Notifications');
  }, 30000);
  return { ok: true };
}
/* ---- self-service password reset (public) ---- */
function genResetCode_() {
  var hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''), out = '';
  for (var i = 0; i < 6; i++) out += String(parseInt(hex.substr(i * 2, 2), 16) % 10);
  return out;
}
function api_requestReset(regNumber) {
  var key = normReg_(regNumber), cache = CacheService.getScriptCache();
  var msg = { message: 'If that account exists, a 6-digit code has been emailed to the address on file. It expires in 30 minutes. Check your spam/junk folder; if nothing arrives within a few minutes, contact the PG Coordinator.' };
  if (!key) throw new Error('Enter your registration number or staff ID.');
  var n = parseInt(cache.get('rstn_' + key) || '0', 10);
  if (n >= 3) throw new Error('Too many requests. Please try again in an hour.');
  if (rateLimitHit_('reset_hour', 60, 3600)) throw new Error('Too many requests. Please try again later.');
  var u = findUserByReg_(key);
  if (u && toBool_(u.active) && String(u.status) === 'Approved' && EMAIL_RE.test(String(u.email || ''))) {
    cache.put('rstn_' + key, String(n + 1), 3600);   // only real, deliverable requests use up the hourly allowance
    var code = genResetCode_(), sent = false, copied = false;
    cache.put('rst_' + key, hashCode_(code + ':' + key), 1800); cache.remove('rsta_' + key);
    try {
      sent = sendPortalMail_({ immediate: true, securityMail: true, to: u.email, subject: 'Password reset code — ' + u.regNumber,
        body: 'Your password reset code is ' + code + '. It expires in 30 minutes. If you did not request this, ignore this email.',
        htmlBody: '<p style="margin:0 0 12px">Your password reset code is:</p><p style="font-size:24px;letter-spacing:4px;font-family:monospace;margin:0 0 12px"><strong>' + escHtml_(code) + '</strong></p><p style="color:#66756f;font-size:13px">It expires in 30 minutes. If you did not request this, ignore this email.</p>' });
    } catch (mailErr) { Logger.log('Reset code email error for ' + u.regNumber + ': ' + (mailErr && mailErr.message ? mailErr.message : mailErr)); }
    if (!sent) Logger.log('Reset code NOT sent for ' + u.regNumber + ' (mail quota exhausted or send error).');   // same reply either way: the answer must not reveal that the account exists
    /* Students and Staff: copy every request to the PG Coordinator so a missed inbox does not lock the user out.
       Other roles are not copied — the Coordinator's admin reset right is students-only. */
    if (['Student', 'Staff'].indexOf(String(u.role)) !== -1) {
      var myEmail = String(u.email || '').trim().toLowerCase();
      var coEmails = filterWhere_('Users', function (x) {
        return x.role === 'PG_Coordinator' && toBool_(x.active) && EMAIL_RE.test(String(x.email || ''));
      }).map(function (x) { return String(x.email).trim().toLowerCase(); });
      if (!coEmails.length && EMAIL_RE.test(String(mailEnquiriesAddress_()))) coEmails = [String(mailEnquiriesAddress_()).trim().toLowerCase()];
      coEmails = coEmails.filter(function (e, i, a) { return a.indexOf(e) === i && e !== myEmail; });
      if (coEmails.length) {
        try {
          copied = sendPortalMail_({ immediate: true, securityMail: true, to: coEmails.join(','), subject: 'Copy: password reset code — ' + u.regNumber,
            body: 'A password reset was requested for ' + (u.fullName || u.regNumber) + ' (' + u.regNumber + ', ' + (ROLE_NAMES_[u.role] || u.role) + ').\nThe 6-digit code is ' + code + '. It expires in 30 minutes and was also emailed to the account address.\nKeep this confidential: anyone with the code can reset the password. If the user cannot receive email, ask them to contact you.',
            htmlBody: '<p style="margin:0 0 12px">A password reset was requested for <strong>' + escHtml_(u.fullName || u.regNumber) + '</strong> (' + escHtml_(u.regNumber) + ', ' + escHtml_(ROLE_NAMES_[u.role] || u.role) + ').</p><p style="margin:0 0 12px">The 6-digit code is:</p><p style="font-size:24px;letter-spacing:4px;font-family:monospace;margin:0 0 12px"><strong>' + escHtml_(code) + '</strong></p><p style="color:#66756f;font-size:13px">It expires in 30 minutes and was also emailed to the account address. Keep it confidential: anyone with the code can reset the password.</p>' });
        } catch (coErr) { Logger.log('Reset code copy to Coordinator failed for ' + u.regNumber + ': ' + (coErr && coErr.message ? coErr.message : coErr)); }
      }
    }
    if (copied) logAudit_('', 'public', 'RESET_CODE_COPIED', key, 'Student/staff reset code copied to PG Coordinator');
  } else {
    cache.put('rstn_' + key, String(n + 1), 3600);   // unknown or unusable IDs count too, to stop probing
    if (u) Logger.log('Reset code requested for ' + u.regNumber + ' but the account is ' + String(u.status) + (toBool_(u.active) ? '' : ' / inactive') + ' or has no valid email.');
  }
  return msg;
}
function api_resetWithCode(regNumber, code, newPassword) {
  var key = normReg_(regNumber), cache = CacheService.getScriptCache();
  var tries = parseInt(cache.get('rsta_' + key) || '0', 10), stored = cache.get('rst_' + key);
  if (!stored || tries >= 5) throw new Error('Code expired or too many attempts. Request a new code.');
  if (!safeEqual_(hashCode_(String(code || '').trim() + ':' + key), String(stored))) { cache.put('rsta_' + key, String(tries + 1), 1800); throw new Error('Incorrect code.'); }
  var u = findUserByReg_(key);
  if (!u || !toBool_(u.active) || String(u.status) !== 'Approved') throw new Error('Account not found.');
  assertStrongPassword_(newPassword, u.regNumber);
  var salt = makeSalt_();
  updateRow_('Users', u.id, { passwordHash: hashPassword_(newPassword, salt), salt: salt, firstLogin: false });
  bumpSessionEpoch_(u.id); cache.remove('rst_' + key); cache.remove('rsta_' + key);
  clearLoginFailures_(key);   // a successful reset must not leave the account locked out
  logAudit_(u.id, u.regNumber, 'PASSWORD_RESET_SELF', u.regNumber, 'Via emailed code'); return { ok: true };
}
/* ---- Students tab: one clickable link column per document type (latest file). Older files stay in Drive and on the Submissions tab. ---- */
var STUDENT_FILE_COLUMNS = {
  'Research Plan Form': 'File - Research Plan Form', 'Seminar Presentation': 'File - Seminar Presentation', 'Research Proposal': 'File - Research Proposal',
  'Progress Report': 'File - Progress Report', 'Final Thesis/Dissertation': 'File - Final Thesis or Dissertation',
  'Internal Examiner and Other Observations': 'File - Internal Examiner Observations', 'Final Correction': 'File - Final Correction',
  'Signed Proposal Defence Form': 'File - Signed Proposal Defence Form', 'External Examiner Comments': 'File - External Examiner Comments',
  'Comment-by-Comment Response (External Examiner)': 'File - Response to External Examiner', 'Comment-by-Comment Response (Internal Examiner)': 'File - Response to Internal Examiner'
};   // Plagiarism Certificate has no Students-tab column; it is listed on the Submissions tab
function fileLinkLabel_(type, when) {
  var d = String(when || nowIso_()).slice(0, 10);
  return type + ' \u2013 uploaded ' + d;
}
function typeSlug_(type) {
  return !documentByType_(type) ? 'document' : String(type).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
/** Puts the latest file link for this document type on the student's row (best effort: never blocks a submission). */
function syncStudentFileLink_(regNumber, type, urls, when, skipLatest) {
  try {
    var col = STUDENT_FILE_COLUMNS[type]; if (!col || !urlsFromText_(urls).length) return;
    withScriptLock_(function () {
      invalidateTable_('Students');
      var stu = studentByReg_(regNumber); if (!stu) return;
      var headers = sheetHeaders_('Students'), ci = headers.indexOf(col); if (ci < 0) return;
      writeLinkCell_(getSheet_('Students'), stu._row, ci, urls, fileLinkLabel_(type, when));
      if (!skipLatest) writeRowPatch_(getSheet_('Students'), headers, stu._row, { 'Latest Upload Date': String(when || nowIso_()).slice(0, 16), 'Latest Upload Type': type });
      invalidateTable_('Students');
    }, 30000);
  } catch (e) { Logger.log('syncStudentFileLink_: ' + e); }
}
/** RUN ONCE from the editor: fills the Students tab file columns from existing submissions (latest per type). */
function backfillStudentFileLinks() {
  var t0 = Date.now(), latest = {}, newest = {}, n = 0;
  readTable_('Submissions').forEach(function (sub) {
    if (String(sub.status) === 'Draft' || !STUDENT_FILE_COLUMNS[sub.type] || !urlsFromText_(sub.driveFileUrls).length) return;
    var k = sub.regNumber + '|' + sub.type, at = String(sub.updatedAt || sub.createdAt || '');
    if (!latest[k] || at >= latest[k].at) latest[k] = { reg: sub.regNumber, type: sub.type, urls: sub.driveFileUrls, at: at };
    if (!newest[sub.regNumber] || at >= newest[sub.regNumber].at) newest[sub.regNumber] = { reg: sub.regNumber, type: sub.type, urls: sub.driveFileUrls, at: at };
  });
  Object.keys(latest).forEach(function (k) { if (Date.now() - t0 > 250000) return; var x = latest[k]; syncStudentFileLink_(x.reg, x.type, x.urls, x.at, true); n++; });
  Object.keys(newest).forEach(function (r) { if (Date.now() - t0 > 270000) return; var x = newest[r]; syncStudentFileLink_(x.reg, x.type, x.urls, x.at, false); });
  Logger.log('backfillStudentFileLinks: ' + n + ' link(s) written (' + Object.keys(latest).length + ' total). Run again if the time limit stopped it.');
}
/** The file was uploaded early (when chosen); give it the right name for the type the student finally submitted. Best effort. */
function renameSubmissionFiles_(regNumber, type, urls) {
  try {
    var slug = typeSlug_(type), pre = String(regNumber).replace(/[\/\\]/g, '-') + '_';
    fileIdsFromUrls_(urls).forEach(function (id) {
      var f = DriveApp.getFileById(id), nm = f.getName();
      if (nm.indexOf(pre) === 0 && nm.indexOf('_' + slug + '_') === -1) f.setName(nm.replace(/^([^_]*)_(?:[A-Za-z0-9-]+_)?(\d{10,}\.)/, '$1_' + slug + '_$2'));
    });
  } catch (e) { Logger.log('rename submission files: ' + e); }
}
/* ---- submission file upload ---- */
var SUB_MIME_BY_EXT = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
/** The folder for one kind of upload (see DRIVE_FOLDER_PLAN_): by document type, or by examiner type for examiner reports.
 *  Falls back to the general "Submissions" folder, then the root folder, so an upload is never lost over a folder problem. */
function submissionsFolder_(type, examinerType) {
  try { return driveFolder_(driveKeyForUpload_(type, examinerType)); }
  catch (e) { Logger.log('submissionsFolder_ ' + type + '/' + examinerType + ': ' + e); }
  return driveFolderOrRoot_('SUBMISSIONS');
}
/* Every uploaded file is private in Drive. Named people are granted access on demand
 * (accessPlanFor_ at upload time, grantFileRole_ when someone opens it through the API).
 * Nothing is ever shared with "anyone with the link". */

/** Small files (up to SMALL_UPLOAD_BYTES): one call. Larger files use api_beginLargeUpload / api_uploadLargeChunk. */
function api_uploadSubmissionFile(token, p) {
  var user = requireUser_(token); assertWritable_(); assertRole_(user, ['Student'], 'Only students can upload.');
  var parts = String((p && p.dataUrl) || '').split(','), mm = parts[0].match(/data:(.*?);/), mime = mm ? mm[1] : '';
  var ok = { 'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'image/jpeg': 'jpg', 'image/png': 'png' };
  if (!ok[mime]) throw new Error('Upload a PDF, DOC, DOCX, PPTX, JPG or PNG file.');
  checkUploadKind_(p && p.type, ok[mime]);
  var bytes = Utilities.base64Decode(parts[1]);
  assertMagicBytes_(ok[mime], bytes);
  assertOfficePackage_(ok[mime], bytes);
  if (bytes.length > CFG.SMALL_UPLOAD_BYTES) throw new Error('Use the large-file upload for files over 10 MB.');
  var file = submissionsFolder_(p && p.type).createFile(Utilities.newBlob(bytes, mime, String(user.regNumber).replace(/[\/\\]/g, '-') + '_' + typeSlug_(p && p.type) + '_' + new Date().getTime() + '.' + ok[mime]));
  lockFile_(file);
  return { url: file.getUrl(), id: file.getId(), name: file.getName() };
}

/** Direct examiner report upload. The file is private in Drive and is attached to the examiner's own
 *  assignment row (reportUrl), so the existing access checker and assessment validation still apply. */
function api_uploadExaminerReport(token, p) {
  var user = requireUser_(token); assertWritable_(); assertRole_(user, ['Examiner'], 'Only examiners can upload a report.');
  p = p || {};
  var ex = findById_('Examiners', p.assignmentId);
  if (!ex || String(ex.examLogin) !== String(user.regNumber)) throw new Error('Assignment not found.');
  if (String(ex.status) !== 'Assigned') throw new Error('This assessment has already been submitted or withdrawn.');
  var parts = String(p.dataUrl || '').split(','), mm = parts[0].match(/data:(.*?);/), mime = mm ? mm[1] : '';
  var ok = { 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
  if (!ok[mime]) throw new Error('Upload a Word (.doc or .docx) report.');
  checkUploadKind_('Examiner Report', ok[mime]);
  var bytes = Utilities.base64Decode(parts[1]);
  assertMagicBytes_(ok[mime], bytes);
  assertOfficePackage_(ok[mime], bytes);
  if (bytes.length > CFG.SMALL_UPLOAD_BYTES) throw new Error('The report must be under 10 MB. Split large reports across the assessment comments field, or contact the PG Coordinator.');
  var file = submissionsFolder_(null, ex.type).createFile(Utilities.newBlob(bytes, mime, String(ex.regNumber).replace(/[\/\\]/g, '-') + '_' + typeSlug_(ex.type) + '_report_' + new Date().getTime() + '.' + ok[mime]));
  lockFile_(file);
  var url = file.getUrl();
  updateRow_('Examiners', ex.id, { reportUrl: url });
  logAudit_(user.id, user.regNumber, 'EXAMINER_REPORT_UPLOAD', ex.regNumber, ex.type + ': ' + file.getName());
  return { url: url, id: file.getId(), name: file.getName() };
}

/** Large files (up to 50 MB): the browser sends the file in 3 MB pieces; the server relays each piece into a
 *  Drive resumable-upload session, so the whole file is never held in memory.
 *  Requires the Drive API service to be enabled for the script project (see notes in the deployment steps). */
function api_beginLargeUpload(token, meta) {
  var user = requireUser_(token); assertWritable_(); assertRole_(user, ['Student'], 'Only students can upload.');
  var name = String((meta && meta.name) || ''), ext = (name.split('.').pop() || '').toLowerCase(), mime = SUB_MIME_BY_EXT[ext];
  if (!mime) throw new Error('Upload a PDF, DOC, DOCX, PPTX, JPG or PNG file.');
  checkUploadKind_(meta && meta.type, ext);
  var size = Number(meta && meta.size);
  if (!size || size < 1) throw new Error('That file is empty.');
  if (size > CFG.SUBMISSION_MAX_BYTES) throw new Error('File must be 50 MB or smaller.');
  var folder = submissionsFolder_(meta && meta.type);
  var fname = String(user.regNumber).replace(/[\/\\]/g, '-') + '_' + typeSlug_(meta && meta.type) + '_' + new Date().getTime() + '.' + ext;
  var resp = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id', {
    method: 'post', contentType: 'application/json; charset=UTF-8', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) },
    payload: JSON.stringify({ name: fname, mimeType: mime, parents: [folder.getId()] })
  });
  var h = resp.getAllHeaders ? resp.getAllHeaders() : resp.getHeaders();
  var loc = h['Location'] || h['location'];
  if (resp.getResponseCode() !== 200 || !loc) {
    Logger.log('beginLargeUpload failed: ' + resp.getResponseCode() + ' ' + String(resp.getContentText()).slice(0, 300));
    throw new Error('Large-file upload is not available right now. Please upload a file under 10 MB, or contact ' + mailEnquiriesAddress_() + '.');
  }
  var uploadId = uuid_();
  CacheService.getScriptCache().put('upl_' + uploadId, JSON.stringify({ reg: String(user.regNumber), loc: String(loc), size: size, mime: mime, ext: ext, next: 0, type: String((meta && meta.type) || '') }), 21600);
  return { uploadId: uploadId, chunkBytes: 3 * 1024 * 1024 };
}
function api_uploadLargeChunk(token, uploadId, start, b64) {
  var user = requireUser_(token); assertWritable_(); assertRole_(user, ['Student'], 'Only students can upload.');
  var cache = CacheService.getScriptCache(), raw = cache.get('upl_' + String(uploadId));
  if (!raw) throw new Error('This upload expired. Please start it again.');
  var st = JSON.parse(raw);
  if (st.reg !== String(user.regNumber)) throw new Error('This upload does not belong to you.');
  start = Number(start);
  if (start !== st.next) throw new Error('The upload got out of sequence. Please start it again.');
  var bytes = Utilities.base64Decode(String(b64 || ''));
  if (!bytes.length) throw new Error('Empty upload piece.');
  if (start === 0) assertMagicBytes_(st.ext, bytes);
  var end = start + bytes.length - 1;
  if (end >= st.size) throw new Error('Upload is larger than declared.');
  var last = end === st.size - 1;
  if (!last && bytes.length % 262144 !== 0) throw new Error('Invalid upload piece size.');
  var r = UrlFetchApp.fetch(st.loc, { method: 'put', contentType: st.mime, muteHttpExceptions: true, payload: bytes,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size } });
  var code = r.getResponseCode();
  if (code === 308) { st.next = end + 1; cache.put('upl_' + String(uploadId), JSON.stringify(st), 21600); return { done: false, next: st.next }; }
  if (code === 200 || code === 201) {
    cache.remove('upl_' + String(uploadId));
    var id = JSON.parse(r.getContentText()).id, file = DriveApp.getFileById(id);
    lockFile_(file);
    return { done: true, url: file.getUrl(), id: id };
  }
  Logger.log('uploadLargeChunk failed: ' + code + ' ' + String(r.getContentText()).slice(0, 300));
  throw new Error('Upload failed (' + code + '). Please try again.');
}
/* ---- student <-> supervisor messages ---- */
function canThread_(user, stu) {
  if (user.role === 'Student') return String(stu.regNumber) === String(user.regNumber);
  if (assignedSupervisor_(user)) return supOf_(user, stu);
  return user.role === 'PG_Coordinator' || user.role === 'HoD';
}
function threadStudent_(user, reg) {
  var stu = studentByReg_(user.role === 'Student' ? user.regNumber : reg);
  if (!stu || !canThread_(user, stu)) throw new Error('You cannot access this conversation.');
  return stu;
}
function api_listMessages(token, reg) {
  var user = requireUser_(token), stu = threadStudent_(user, reg), sheet = null, headers = null, wrote = false;
  var out = readTable_('Messages').filter(function (m) { return String(m.regNumber) === String(stu.regNumber); }).map(function (m) {
    var rb = String(m.readBy || '').split('|').filter(Boolean);
    if (m.fromName !== user.fullName && rb.indexOf(user.fullName) === -1) {
      rb.push(user.fullName);
      try { if (!sheet) { sheet = getSheet_('Messages'); headers = sheetHeaders_('Messages'); } writeRowPatch_(sheet, headers, m._row, { readBy: rb.join('|') }); wrote = true; } catch (e) { Logger.log('mark message read: ' + e); }
    }
    return { from: m.fromName, role: m.fromRole, text: m.text, at: m.createdAt, readBy: rb.filter(function (n) { return n !== m.fromName; }) };
  });
  if (wrote) invalidateTable_('Messages');
  return out;
}
function api_sendMessage_l(token, reg, text) {
  var user = requireUser_(token), stu = threadStudent_(user, reg), t = String(text || '').trim();
  if (!t) throw new Error('Message cannot be empty.');
  appendRow_('Messages', { regNumber: stu.regNumber, fromName: user.fullName, fromRole: user.role, text: t.slice(0, 2000), createdAt: nowIso_() });
  if (user.role === 'Student') {
    supervisorIdsFor_(stu).forEach(function (id) {
      var st = id && findById_('Staff', id); if (!st) return;
      var su = findWhere_('Users', function (u) { return String(u.regNumber) === String(id) || (st.email && String(u.email).toLowerCase() === String(st.email).toLowerCase()); });
      if (su) addNote_(su.regNumber, 'Message from ' + user.fullName + ': ' + t.slice(0, 80));
      if (st.email && EMAIL_RE.test(String(st.email))) { try { sendPortalMail_({ to: st.email, subject: 'New message from ' + user.fullName, body: t + '\n\nReply in the portal (Messages).' }); } catch (e) {} }
    });
  } else notifyStudent_(stu.regNumber, 'New message from ' + user.fullName, t.slice(0, 200));
  return { ok: true };
}
function api_sendMessage() { return L_(api_sendMessage_l, arguments); }


/* =========================== 15c-2. INQUIRIES (student -> PG Coordinator / HoD) ===========================
 *  Ticket-style: subject + category + status (Open / Closed) with a reply thread.
 *  A Coordinator/HoD reply closes the ticket in the same write; student follow-ups reopen it.
 *  Legacy "Answered" rows are still accepted and displayed as Closed.
 *  A student sees only their own tickets; PG Coordinator and HoD see and answer all of them.
 *  This is separate from the student<->supervisor chat (Messages) and the Requests form. */
var INQUIRY_CATEGORIES = ['Registration / Records', 'Supervision / Supervisor', 'Journey Stage / Progression', 'Submissions / Documents', 'Thesis / Dissertation Title', 'Seminar / Defence / Examination', 'Fees / Administration', 'Other'];
var INQUIRY_STATUSES = ['Open', 'Answered', 'Closed'];
var INQUIRY_MAX_OPEN = 10;
function inquiryItem_(q) {
  var stu = studentByReg_(q.regNumber);
  return { id: q.id, regNumber: q.regNumber, studentName: stu ? fullNameOf_(stu) : String(q.regNumber), programme: stu ? stu.programme : '',
    subject: String(q.subject || ''), category: String(q.category || ''), status: String(q.status) === 'Answered' ? 'Closed' : String(q.status || 'Open'),
    createdAt: String(q.createdAt || ''), updatedAt: String(q.updatedAt || q.createdAt || ''), lastBy: String(q.lastBy || ''),
    closedBy: String(q.closedBy || ''), closedAt: String(q.closedAt || ''), studentSeenAt: String(q.studentSeenAt || ''), unread: inquiryUnreadForStudent_(q), thread: parseHist_(q.thread) };
}
/** A staff reply the student has not opened yet: the inquiry was closed by a reply from staff after the student last saw it. */
function inquiryUnreadForStudent_(q) {
  if (['Closed', 'Answered'].indexOf(String(q.status)) === -1 || String(q.lastBy || '') === 'Student' || !String(q.closedBy || '').trim()) return false;
  var replied = String(q.closedAt || q.updatedAt || ''), seen = String(q.studentSeenAt || '');
  return !seen || seen < replied;
}
/** Called when a student opens an inquiry: records that the staff reply has been read, which clears the menu badge. */
function api_markInquirySeen_l(token, id) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only the student who sent the inquiry can mark it as seen.');
  var q = inquiryFor_(user, id);
  if (!inquiryUnreadForStudent_(q)) return { ok: true, changed: false };
  updateRow_('Inquiries', q.id, { studentSeenAt: nowIso_() });
  return { ok: true, changed: true };
}
function api_markInquirySeen() { return L_(api_markInquirySeen_l, arguments); }
/** Active PG Coordinator + HoD users (the people who handle inquiries). */
function inquiryHandlers_(exceptId) {
  return filterWhere_('Users', function (u) { return (u.role === 'PG_Coordinator' || u.role === 'HoD') && toBool_(u.active) && String(u.status) === 'Approved' && String(u.id) !== String(exceptId || ''); });
}
/** Inquiries are delivered through the portal bell/inbox only — no email to the Coordinator or HoD. */
function notifyInquiryHandlers_(subject, text, mailBody, exceptId) {
  inquiryHandlers_(exceptId).forEach(function (u) { addNote_(u.regNumber, subject + ': ' + String(text).slice(0, 280)); });
}
function inquiryFor_(user, id) {
  var q = findById_('Inquiries', id);
  if (!q) throw new Error('Inquiry not found.');
  var staff = hasRole_(user, ['PG_Coordinator', 'HoD']);
  if (!staff && !(user.role === 'Student' && String(q.regNumber) === String(user.regNumber))) throw new Error('You cannot open this inquiry.');
  return q;
}
function inquiryStats_(items) {
  var by = {}, tot = { count: 0, open: 0, answered: 0, closed: 0, hrs: [] };
  var ms = function (t) { return new Date(String(t).replace(' ', 'T')).getTime(); };
  items.forEach(function (q) {
    var c = by[q.category] = by[q.category] || { category: q.category, count: 0, open: 0, hrs: [] };
    c.count++; tot.count++;
    if (q.status === 'Open') { c.open++; tot.open++; } else if (q.status === 'Answered') tot.answered++; else tot.closed++;
    var first = q.thread.filter(function (m) { return m.role !== 'Student' && m.role !== 'System'; })[0];
    if (first && q.thread[0] && ms(first.at) && ms(q.thread[0].at)) { var h = (ms(first.at) - ms(q.thread[0].at)) / 36e5; if (h >= 0) { c.hrs.push(h); tot.hrs.push(h); } }
  });
  var avg = function (a) { return a.length ? Math.round(a.reduce(function (x, y) { return x + y; }, 0) / a.length * 10) / 10 : null; };
  return { overall: { count: tot.count, open: tot.open, answered: tot.answered, closed: tot.closed, avgFirstReplyHours: avg(tot.hrs) },
    byCategory: Object.keys(by).sort().map(function (k) { return { category: k, count: by[k].count, open: by[k].open, avgFirstReplyHours: avg(by[k].hrs) }; }) };
}
function api_listInquiries(token) {
  var user = requireUser_(token);
  assertRole_(user, ['Student', 'PG_Coordinator', 'HoD'], 'You cannot view inquiries.');
  var rows = readTable_('Inquiries');
  if (user.role === 'Student') rows = rows.filter(function (q) { return String(q.regNumber) === String(user.regNumber); });
  var items = rows.map(inquiryItem_);
  items.sort(function (a, b) { return String(b.updatedAt).localeCompare(String(a.updatedAt)); });
  return { categories: INQUIRY_CATEGORIES, items: items, stats: user.role === 'Student' ? null : inquiryStats_(items) };
}
/** Only Google Drive / Docs links produced by the portal's own upload are accepted as attachments. */
function cleanAttachUrl_(u) { u = String(u || '').trim(); return /^https:\/\/(drive|docs)\.google\.com\/[^\s]+$/.test(u) ? u : ''; }
function api_uploadInquiryFile(token, p) {
  var user = requireUser_(token); assertWritable_(); assertRole_(user, ['Student', 'PG_Coordinator', 'HoD'], 'You cannot attach files here.');
  var parts = String((p && p.dataUrl) || '').split(','), mm = parts[0].match(/data:(.*?);/), mime = mm ? mm[1] : '';
  var ok = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
  if (!ok[mime]) throw new Error('Attach a PDF, Word document, PNG or JPG.');
  var bytes = Utilities.base64Decode(parts[1] || ''); if (bytes.length > 5 * 1024 * 1024) throw new Error('Attachment must be under 5 MB.');
  var folder = driveFolderOrRoot_('ATTACHMENTS');
  var file = folder.createFile(Utilities.newBlob(bytes, mime, 'inq_' + new Date().getTime() + '.' + ok[mime]));
  lockFile_(file);
  return { url: file.getUrl(), id: file.getId() };
}
function api_createInquiry_l(token, category, subject, text, attachUrl) {
  var user = requireUser_(token);
  assertRole_(user, ['Student'], 'Only students can send inquiries.');
  if (INQUIRY_CATEGORIES.indexOf(String(category)) === -1) throw new Error('Choose a category.');
  var subj = String(subject || '').replace(/\s+/g, ' ').trim(), body = String(text || '').trim(), att = cleanAttachUrl_(attachUrl);
  if (subj.length < 5) throw new Error('Please enter a subject (at least 5 characters).');
  if (subj.length > 150) throw new Error('The subject must be 150 characters or fewer.');
  if (body.length < 10) throw new Error('Please describe your inquiry (at least 10 characters).');
  if (body.length > 2000) throw new Error('The message must be 2000 characters or fewer.');
  var openCount = filterWhere_('Inquiries', function (q) { return String(q.regNumber) === String(user.regNumber) && String(q.status) !== 'Closed'; }).length;
  if (openCount >= INQUIRY_MAX_OPEN) throw new Error('You have ' + openCount + ' unresolved inquiries. Please close the ones that are settled before opening a new one.');
  var now = nowIso_();
  var row = appendRow_('Inquiries', { regNumber: user.regNumber, subject: subj, category: category, status: 'Open',
    thread: JSON.stringify([{ from: user.fullName, role: 'Student', text: body + (att ? '\n' + att : ''), at: now }]), createdAt: now, updatedAt: now, lastBy: 'Student', closedBy: '', closedAt: '' });
  logAudit_(user.id, user.regNumber, 'CREATE_INQUIRY', row.id, category + ': ' + subj);
  notifyInquiryHandlers_('New inquiry (' + category + ') — ' + user.regNumber,
    'New inquiry from ' + user.fullName + ' (' + category + '): ' + subj,
    user.fullName + ' (' + user.regNumber + ') sent an inquiry.\nCategory: ' + category + '\nSubject: ' + subj + '\n\n' + body + '\n\nReply in the portal (Inquiries).', null);
  return { id: row.id };
}
function api_createInquiry() { return L_(api_createInquiry_l, arguments); }
function api_replyInquiry_l(token, id, text, attachUrl) {
  var user = requireUser_(token), q = inquiryFor_(user, id), body = String(text || '').trim(), att = cleanAttachUrl_(attachUrl);
  if (!body && !att) throw new Error('Message cannot be empty.');
  if (body.length > 2000) throw new Error('The message must be 2000 characters or fewer.');
  if (String(q.status) === 'Closed') throw new Error(user.role === 'Student' ? 'This inquiry is closed. Please open a new inquiry.' : 'This inquiry is closed. Reopen it before replying.');
  var full = (body + (att ? (body ? '\n' : '') + att : '')).trim();
  var student = user.role === 'Student', now = nowIso_(), thread = parseHist_(q.thread);
  thread.push({ from: user.fullName, role: user.role, text: full, at: now });
  /* A Coordinator/HoD reply is the answer: close the ticket in the same write so it cannot
     linger as Open/Answered when the separate "Close inquiry" button is not clicked. */
  var patch = { thread: JSON.stringify(thread.slice(-40)), status: student ? 'Open' : 'Closed', updatedAt: now, lastBy: student ? 'Student' : user.role };
  if (student) { patch.closedBy = ''; patch.closedAt = ''; }
  else { patch.closedBy = user.fullName; patch.closedAt = now; }
  updateRow_('Inquiries', q.id, patch);
  logAudit_(user.id, user.regNumber, student ? 'INQUIRY_FOLLOWUP' : 'INQUIRY_REPLY', q.id, String(q.subject).slice(0, 80));
  if (student) {
    notifyInquiryHandlers_('Inquiry follow-up — ' + user.regNumber, 'Follow-up from ' + user.fullName + ': ' + q.subject,
      user.fullName + ' (' + user.regNumber + ') replied on "' + q.subject + '":\n\n' + full + '\n\nReply in the portal (Inquiries).', null);
  } else {
    notifyStudent_(q.regNumber, 'Reply to your inquiry "' + String(q.subject).slice(0, 60) + '"', user.fullName + ' (' + (ROLE_NAMES_[user.role] || user.role) + ') replied and closed this inquiry:\n\n' + full + '\n\nOpen the portal (Inquiries → Closed) to read the conversation. To ask something else, send a new inquiry.');
    inquiryHandlers_(user.id).forEach(function (u) { addNote_(u.regNumber, user.fullName + ' replied to and closed inquiry: ' + q.subject + ' (' + q.regNumber + ')'); });
  }
  return { ok: true };
}
function api_replyInquiry() { return L_(api_replyInquiry_l, arguments); }
/** PG Coordinator / HoD asks a supervisor for input on an inquiry. The student sees only that it was forwarded. */
function api_forwardInquiry_l(token, id, staffId, note) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot forward inquiries.');
  var q = inquiryFor_(user, id), st = findById_('Staff', staffId);
  if (!st || !toBool_(st.active)) throw new Error('Choose a supervisor from the list.');
  var item = inquiryItem_(q), thread = item.thread, now = nowIso_(), n = String(note || '').trim().slice(0, 500);
  thread.push({ from: user.fullName, role: 'System', text: 'Forwarded to ' + st.fullName + ' for input.', at: now });
  updateRow_('Inquiries', q.id, { thread: JSON.stringify(thread.slice(-40)), updatedAt: now });
  var convo = thread.filter(function (m) { return m.role !== 'System'; }).slice(-4).map(function (m) { return '[' + (ROLE_NAMES_[m.role] || m.role) + '] ' + m.from + ': ' + m.text; }).join('\n\n');
  var su = staffUserFor_(staffId);
  if (su) addNote_(su.regNumber, 'Inquiry forwarded to you: ' + q.subject + ' (' + item.studentName + ')');
  if (EMAIL_RE.test(String(st.email || ''))) {
    try { sendPortalMail_({ to: st.email, subject: 'Inquiry forwarded for your input — ' + q.regNumber, replyTo: EMAIL_RE.test(String(user.email || '')) ? user.email : '',
      body: user.fullName + ' (' + (ROLE_NAMES_[user.role] || user.role) + ') forwarded a student inquiry to you.\n\nStudent: ' + item.studentName + ' (' + q.regNumber + ')\nCategory: ' + q.category + '\nSubject: ' + q.subject + '\n\n' + convo + (n ? '\n\nNote from ' + user.fullName + ': ' + n : '') + '\n\nPlease reply to the student through Messages in the portal, or let the PG Coordinator know your advice.' }); } catch (e) { Logger.log('forward mail: ' + e); }
  }
  logAudit_(user.id, user.regNumber, 'FORWARD_INQUIRY', q.id, 'To ' + st.fullName);
  return { ok: true };
}
function api_forwardInquiry() { return L_(api_forwardInquiry_l, arguments); }

function api_setInquiryStatus_l(token, id, status) {
  var user = requireUser_(token), q = inquiryFor_(user, id), student = user.role === 'Student';
  status = String(status || '');
  if (['Open', 'Closed'].indexOf(status) === -1) throw new Error('Invalid status.');
  if (student && status !== 'Closed') throw new Error('Only the PG Coordinator or HoD can reopen an inquiry.');
  if (String(q.status) === status) throw new Error('This inquiry is already ' + status.toLowerCase() + '.');
  var now = nowIso_();
  updateRow_('Inquiries', q.id, { status: status, updatedAt: now, lastBy: student ? 'Student' : user.role, closedBy: status === 'Closed' ? user.fullName : '', closedAt: status === 'Closed' ? now : '' });
  logAudit_(user.id, user.regNumber, status === 'Closed' ? 'CLOSE_INQUIRY' : 'REOPEN_INQUIRY', q.id, String(q.subject).slice(0, 80));
  if (!student) notifyStudent_(q.regNumber, 'Inquiry ' + status.toLowerCase(), 'Your inquiry "' + q.subject + '" was ' + (status === 'Closed' ? 'closed' : 'reopened') + ' by ' + user.fullName + '.');
  return { ok: true };
}
function api_setInquiryStatus() { return L_(api_setInquiryStatus_l, arguments); }

/* ---- direct & bulk messages (PG Coordinator, HoD, Staff) ----
 *  PG Coordinator / HoD : individual user | all students | all staff | every user
 *  Staff                : an individual assigned student | all assigned students            */
var MSG_SCOPES = ['individual', 'students', 'staff', 'all', 'myStudents'];
function msgActiveUsers_() {
  return readTable_('Users').filter(function (u) { return String(u.status) === 'Approved' && toBool_(u.active); });
}
function assignedRegs_(user) {
  var mine = {};
  readTable_('Students').forEach(function (s) { if (supOf_(user, s)) mine[String(s.regNumber)] = 1; });
  return mine;
}
/** People the signed-in sender may pick as an individual recipient. */
function api_listMessageRecipients(token) {
  var user = requireUser_(token);
  assertRole_(user, SUPERVISOR_ROLES_, 'You cannot send messages.');
  var admin = hasRole_(user, ['PG_Coordinator', 'HoD']), mine = admin ? null : assignedRegs_(user);
  var list = msgActiveUsers_().filter(function (u) {
    if (String(u.regNumber) === String(user.regNumber)) return false;
    return admin ? true : (u.role === 'Student' && mine[String(u.regNumber)]);
  }).map(function (u) { return { regNumber: u.regNumber, fullName: u.fullName || u.regNumber, role: u.role }; });
  list.sort(function (a, b) { return (a.role === 'Student' ? 1 : 0) - (b.role === 'Student' ? 1 : 0) || String(a.fullName).localeCompare(String(b.fullName)); });
  return list;
}
function api_sendDirectMessage_l(token, scope, target, subject, text) {
  var user = requireUser_(token);
  assertRole_(user, SUPERVISOR_ROLES_, 'You cannot send messages.');
  var admin = hasRole_(user, ['PG_Coordinator', 'HoD']);
  scope = String(scope || '').trim();
  if (MSG_SCOPES.indexOf(scope) === -1) throw new Error('Choose who to send the message to.');
  if (admin && scope === 'myStudents') throw new Error('Choose individual, students, staff or every user.');
  if (!admin && scope !== 'individual' && scope !== 'myStudents') throw new Error('Staff can message only the students assigned to them.');
  var body = String(text || '').trim();
  if (!body) throw new Error('Message cannot be empty.');
  if (body.length > 2000) throw new Error('Message must be 2000 characters or fewer.');
  var subj = String(subject || '').trim().slice(0, 150) || ('Message from ' + user.fullName);
  var users = msgActiveUsers_(), me = String(user.regNumber), recips = [];
  if (scope === 'individual') {
    var t = String(target || '').trim();
    if (!t) throw new Error('Choose a recipient.');
    var u = users.filter(function (x) { return String(x.regNumber) === t; })[0];
    if (!u) throw new Error('Recipient not found or not active.');
    if (String(u.regNumber) === me) throw new Error('You cannot message yourself.');
    if (!admin && !(u.role === 'Student' && assignedRegs_(user)[String(u.regNumber)])) throw new Error('You can message only students assigned to you.');
    recips = [u];
  } else if (scope === 'myStudents') {
    var mine = assignedRegs_(user);
    recips = users.filter(function (x) { return x.role === 'Student' && mine[String(x.regNumber)]; });
    if (!recips.length) throw new Error('No students are assigned to you yet.');
  } else {
    recips = users.filter(function (x) {
      if (String(x.regNumber) === me) return false;
      if (scope === 'students') return x.role === 'Student';
      if (scope === 'staff') return x.role !== 'Student';
      return true;   // all
    });
    if (!recips.length) throw new Error('There are no recipients in that group.');
  }
  var threadToo = scope === 'individual' || scope === 'myStudents', now = nowIso_();
  recips.forEach(function (u) {
    addNote_(u.regNumber, 'Message from ' + user.fullName + ' — ' + subj + ': ' + body.slice(0, 160));
    if (threadToo && u.role === 'Student') appendRow_('Messages', { regNumber: u.regNumber, fromName: user.fullName, fromRole: user.role, text: (scope === 'individual' && subj.indexOf('Message from ') !== 0 ? subj + ': ' : '') + body, createdAt: now });
  });
  var emails = [], seen = {};
  recips.forEach(function (u) {
    var em = String(u.email || '').trim().toLowerCase();
    if (EMAIL_RE.test(em) && !seen[em]) { seen[em] = 1; emails.push(em); }
  });
  var mailBody = body + '\n\n— ' + user.fullName + ' (' + (ROLE_NAMES_[user.role] || user.role) + ')\nYou can also see this in the portal.', mailJob = null;
  if (emails.length) mailJob = { list: scope === 'individual' ? [emails[0]] : emails, subject: subj, body: mailBody, individual: scope === 'individual', replyTo: EMAIL_RE.test(String(user.email || '')) ? user.email : '' };
  logAudit_(user.id, user.regNumber, 'SEND_MESSAGE', scope + (scope === 'individual' ? ':' + String(target) : ''), subj + ' -> ' + recips.length + ' recipient(s)');
  return { ok: true, sent: recips.length, emailed: 0, _mail: mailJob };
}
var ROLE_NAMES_ = { Examiner: 'Examiner', SuperAdmin: 'Super Admin', Student: 'Student', PG_Coordinator: 'PG Coordinator', HoD: 'Head of Department', Staff: 'Staff', Submission_Inspector: 'Submission Inspector' };
function api_sendDirectMessage() { return finishBulkMail_(L_(api_sendDirectMessage_l, arguments)); }

/* =========================== 15d. SUPERVISOR TOOLS & REQUESTS =========================== */
function supLabel_(id) { var st = id && findById_('Staff', id); return st ? st.fullName + (st.email ? ' <' + st.email + '>' : '') : 'None'; }
function staffUserFor_(id) {
  var st = findById_('Staff', id); if (!st) return null;
  return findWhere_('Users', function (u) { return String(u.regNumber) === String(id) || (st.email && String(u.email).toLowerCase() === String(st.email).toLowerCase()); });
}
var BULK_QUIET_ = false;   // set during bulk assignment so supervisors get one summary email instead of one per student
function notifySupervisors_(stu, oldMain, oldCo, oldCo2, newMain, newCo, newCo2) {
  if (BULK_QUIET_) return;
  var info = fullNameOf_(stu) + ' (' + stu.regNumber + ') — ' + stu.programme + ', ' + stu.specialisation + '. Student email: ' + stu.email + '.';
  var noteFor = function (role, otherIds) {
    return 'Assigned as ' + role + ': ' + fullNameOf_(stu) + ' (' + stu.regNumber + ') \u2014 ' +
      stu.programme + ', ' + stu.specialisation + '. Student email: ' + stu.email +
      '. Other supervisor(s): ' + otherIds.filter(Boolean).map(supLabel_).join(', ') + '. Use "Handover" beside the student for the full history.';
  };
  var send = function (id, subject, body, note) {
    var st = id && findById_('Staff', id); if (!st) return;
    var u = staffUserFor_(id); if (u) addNote_(u.regNumber, note);
    if (EMAIL_RE.test(String(st.email || ''))) { try { sendPortalMail_({ to: st.email, subject: subject, body: body }); } catch (e) {} }
  };
  var roles = [[newMain, supRoleLabel_(stu, 0), [newCo, newCo2]], [newCo, supRoleLabel_(stu, 1), [newMain, newCo2]], [newCo2, supRoleLabel_(stu, 2), [newMain, newCo]]];
  roles.forEach(function (p) {
    if (!p[0]) return;
    send(p[0], 'Supervision assignment: ' + stu.regNumber, 'You are the ' + p[1] + ' of ' + info + '\nOther supervisor(s): ' + p[2].filter(Boolean).map(supLabel_).join(', '), noteFor(p[1], p[2]));
  });
  [oldMain, oldCo, oldCo2].forEach(function (id) {
    if (id && [newMain, newCo, newCo2].indexOf(id) === -1) send(id, 'Supervision update: ' + stu.regNumber, 'You are no longer a supervisor of ' + fullNameOf_(stu) + ' (' + stu.regNumber + ').', 'Removed from supervising ' + fullNameOf_(stu));
  });
}
function api_endorseSubmission_l(token, id) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'Only supervisors can endorse.');
  var sub = findById_('Submissions', id), stu = sub && studentByReg_(sub.regNumber);
  var onBehalf = false;
  if (!stu) throw new Error('Not your student.');
  if (!supOf_(user, stu)) { if (user.role === 'PG_Coordinator') onBehalf = true; else throw new Error('Not your student.'); }   // the PG Coordinator may endorse for any student's supervisors
  var ex = String(sub.supervisorNotes || '');
  updateRow_('Submissions', id, { endorsedBy: onBehalf ? user.fullName + ' (PG Coordinator, on behalf of supervisors)' : user.fullName, supervisorNotes: ex + (ex ? '\n' : '') + '[' + user.fullName + ', ' + nowIso_().slice(0, 10) + ']: ENDORSED' + (onBehalf ? ' (on behalf of supervisors)' : ''), updatedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, onBehalf ? 'ENDORSE_SUBMISSION_ON_BEHALF' : 'ENDORSE_SUBMISSION', id, sub.type);
  if (!onBehalf) notifyStudent_(sub.regNumber, 'Submission endorsed', user.fullName + ' endorsed your ' + sub.type + '.');
  return { ok: true };
}
function api_endorseSubmission() { return L_(api_endorseSubmission_l, arguments); }
function requestList_() {
  return readTable_('Requests').slice().reverse().map(function (r) {
    var stu = studentByReg_(r.regNumber);
    var o = stripRow_(r); o.studentName = stu ? fullNameOf_(stu) : ''; return o;
  });
}
function api_createRequest_l(token, type, reason) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can make requests.');
  if (['Supervisor change', 'Stage extension'].indexOf(type) === -1) throw new Error('Invalid request type.');
  if (String(reason || '').trim().length < 10) throw new Error('Please explain your reason (at least 10 characters).');
  var r = appendRow_('Requests', { regNumber: user.regNumber, type: type, reason: String(reason).trim().slice(0, 2000), status: 'Pending', decisionNote: '', createdAt: nowIso_(), decidedBy: '', decidedAt: '' });
  logAudit_(user.id, user.regNumber, 'CREATE_REQUEST', r.id, type);
  noteOversight_(type + ' request — ' + user.regNumber,
    user.fullName + ' (' + user.regNumber + ') requests: ' + type + '. Reason: ' + String(reason).slice(0, 200));
  return { id: r.id };
}
function api_createRequest() { return L_(api_createRequest_l, arguments); }
/** A student picks the stage they believe they are at; the PG Coordinator approves it from the dashboard. */
function api_requestStageChange_l(token, stage, note) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can request a stage update.');
  stage = String(stage || '');
  if (CFG.JOURNEY_STAGES.indexOf(stage) === -1) throw new Error('Choose a valid stage.');
  if (stage === S_.SECOND_INTERNAL) throw new Error('The second internal examination is recorded by the PG Coordinator after the examination; it cannot be requested here.');
  var stu = studentByReg_(user.regNumber);
  if (!stu) throw new Error('Student profile not found.');
  if (stu.currentStage === stage) throw new Error('That is already your current stage.');
  if (findWhere_('Requests', function (r) { return String(r.regNumber) === String(user.regNumber) && r.type === 'Stage change' && r.status === 'Pending'; }))
    throw new Error('You already have a stage update awaiting the PG Coordinator.');
  var reason = '[Stage: ' + stage + '] ' + String(note || '').trim().slice(0, 1500);
  var r = appendRow_('Requests', { regNumber: user.regNumber, type: 'Stage change', reason: reason, status: 'Pending', decisionNote: '', createdAt: nowIso_(), decidedBy: '', decidedAt: '' });
  logAudit_(user.id, user.regNumber, 'CREATE_REQUEST', r.id, 'Stage change to ' + stage);
  noteRoleUsers_(['PG_Coordinator'], 'Stage update request — ' + user.regNumber,
    user.fullName + ' (' + user.regNumber + ') asks to move from "' + stu.currentStage + '" to "' + stage + '".' + (note ? ' Note: ' + note : ''));
  return { id: r.id };
}
function api_requestStageChange() { return L_(api_requestStageChange_l, arguments); }
function api_decideRequest_l(token, id, decision, note) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot decide requests.');
  if (['Approved', 'Declined'].indexOf(decision) === -1) throw new Error('Invalid decision.');
  if (decision === 'Declined' && !String(note || '').trim()) throw new Error('A note is required when declining.');
  var r = findById_('Requests', id); if (!r) throw new Error('Request not found.');
  if (r.status !== 'Pending') throw new Error('This request was already decided.');
  if (r.type === 'Stage change') assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can decide stage update requests.');
  if (r.type === 'Title change') {
    assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can decide title change requests.');
    if (decision === 'Approved') {
      var tm = String(r.reason || '').match(/^\[Title\] ([^\n]+)\n/);
      if (!tm) throw new Error('The requested title could not be read.');
      var stuT = studentByReg_(r.regNumber);
      if (!stuT) throw new Error('Student not found.');
      updateRow_('Students', stuT.id, { thesisTitle: tm[1], titleStatus: 'Confirmed', titleConfirmedBy: user.fullName, titleConfirmedAt: nowIso_(), titleUpdatedAt: nowIso_() });
      logAudit_(user.id, user.regNumber, 'CONFIRM_THESIS_TITLE', r.regNumber, tm[1].slice(0, 120) + ' (approved title change request)');
    }
  }
  var newStage = '';
  if (r.type === 'Stage change' && decision === 'Approved') {
    var sm = String(r.reason || '').match(/^\[Stage: ([^\]]+)\]/); newStage = sm ? normStage_(sm[1]) : '';
    if (CFG.JOURNEY_STAGES.indexOf(newStage) === -1) throw new Error('The requested stage is not valid.');
    var stuRow = studentByReg_(r.regNumber);
    if (!stuRow) throw new Error('Student not found.');
    assertStageAllowedForStudent_(stuRow, newStage);
    updateRow_('Students', stuRow.id, { currentStage: newStage, updatedAt: nowIso_() });
    logAudit_(user.id, user.regNumber, 'UPDATE_STAGE', r.regNumber, newStage + ' (approved student request)');
  }
  updateRow_('Requests', id, { status: decision, decisionNote: String(note || '').trim(), decidedBy: user.fullName, decidedAt: nowIso_() });
  logAudit_(user.id, user.regNumber, 'DECIDE_REQUEST', id, decision);
  notifyStudent_(r.regNumber, r.type + ' request ' + decision.toLowerCase(), 'Your ' + r.type + ' request was ' + decision.toLowerCase() + ' by ' + user.fullName + '.\nNote: ' + (note || 'None')); return { ok: true };
}
function api_decideRequest() { return L_(api_decideRequest_l, arguments); }

/* =========================== 15d2. PRESENTATION INTENTS =========================== */
function presentationIntentMeta_(kind) { return PRESENTATION_INTENTS[String(kind || '')] || null; }
function presentationIntentWarn_(stu, kind) {
  var meta = presentationIntentMeta_(kind);
  if (!stu || !meta) return '';
  var idx = CFG.JOURNEY_STAGES.indexOf(String(stu.currentStage || ''));
  var warnIdx = CFG.JOURNEY_STAGES.indexOf(meta.warn);
  if (idx < 0 || warnIdx < 0 || idx >= warnIdx) return '';
  return 'This is earlier than the usual stage (' + meta.warn + '). You can still submit; the PG Coordinator will decide.';
}
function presentationStaffId_(user) {
  if (!canSupervise_(user)) return '';
  if (findById_('Staff', user.id)) return String(user.id);
  if (findById_('Staff', user.regNumber)) return String(user.regNumber);
  var em = String(user.email || '').toLowerCase();
  var st = em && findWhere_('Staff', function (x) { return String(x.email || '').toLowerCase() === em; });
  if (st) return String(st.id);
  var fn = String(user.fullName || '').trim().toLowerCase();
  st = fn && findWhere_('Staff', function (x) { return String(x.fullName || '').trim().toLowerCase() === fn; });
  return st ? String(st.id) : '';
}
/** General status for an optional supervisor slot: an intent filed before that supervisor was assigned stores 'Not Required';
 *  once one is assigned it becomes 'Pending' (otherwise nobody can act and the request is stuck). */
function intentRoleStatus_(cur, assigned) {
  cur = String(cur || '');
  if (!assigned) return (cur === 'Approved' || cur === 'Declined') ? cur : 'Not Required';
  if (!cur || cur === 'Not Required') return 'Pending';
  return cur;
}
function intentCoStatus_(r, stu) {
  return intentRoleStatus_(r.coStatus, !!(stu && stu.coSupervisorId && findById_('Staff', stu.coSupervisorId)));
}
function intentCo2Status_(r, stu) {
  var id = co2IdFor_(stu);
  return intentRoleStatus_(r.co2Status, !!(id && findById_('Staff', id)));
}
function intentAllApproved_(r, stu) {
  return String(r.mainStatus || 'Pending') === 'Approved';
}
/** When the Main Supervisor has approved, pending co-supervisor slots close as
 *  'Not Required' so they no longer gate stage progression or nag staff. */
function intentCloseUnneededSlots_(r, stu, effective, patch) {
  if (String(effective.mainStatus || '') !== 'Approved') return;
  ['co', 'co2'].forEach(function (k) {
    if (String(effective[k + 'Status'] || '') === 'Pending') {
      effective[k + 'Status'] = 'Not Required';
      patch[k + 'Status'] = patch[k + 'Status'] || 'Not Required';
    }
  });
}
/** Re-syncs open presentation intents of a student after supervisors are (re)assigned. */
function intentsResyncSupervisors_(stu, actor) {
  if (!stu) return;
  var rows = readTableSafe_('PresentationIntents').filter(function (r) { return String(r.regNumber) === String(stu.regNumber) && ['Pending Supervisors', 'Returned'].indexOf(String(r.status)) > -1; });
  rows.forEach(function (r) {
    try {
      var coS = intentCoStatus_(r, stu), co2S = intentCo2Status_(r, stu), patch = {};
      if (coS !== String(r.coStatus || '')) patch.coStatus = coS;
      if (co2S !== String(r.co2Status || '')) patch.co2Status = co2S;
      var effective = { mainStatus: r.mainStatus, coStatus: patch.coStatus || r.coStatus, co2Status: patch.co2Status || r.co2Status };
      intentCloseUnneededSlots_(r, stu, effective, patch);
      if (String(r.status) === 'Pending Supervisors' && intentAllApproved_(effective, stu)) {
        var im = presentationIntentMeta_(r.kind);
        patch.status = (im && im.coordinator === false) ? 'Approved' : 'Pending Coordinator';
        if (patch.status === 'Approved') patch.coordinatorStatus = 'Not Required';
      }
      if (Object.keys(patch).length) { patch.updatedAt = nowIso_(); updateRow_('PresentationIntents', r.id, patch); }
      if (patch.status === 'Approved') { try { intentAutoComplete_(findById_('PresentationIntents', r.id), stu, actor || { id: '', regNumber: 'system' }, nowIso_()); } catch (e) { Logger.log('intentAutoComplete_: ' + e); } }
    } catch (e) { Logger.log('intentsResync: ' + e); }
  });
}
function presentationIntentView_(r, viewer) {
  var stu = studentByReg_(r.regNumber);
  var main = stu && stu.mainSupervisorId ? findById_('Staff', stu.mainSupervisorId) : null;
  var co = stu && stu.coSupervisorId ? findById_('Staff', stu.coSupervisorId) : null;
  var co2Id = co2IdFor_(stu), co2 = co2Id ? findById_('Staff', co2Id) : null;
  var meta = presentationIntentMeta_(r.kind);
  var v = {
    id: r.id, regNumber: String(r.regNumber || ''), studentName: stu ? fullNameOf_(stu) : '',
    programme: stu ? stu.programme : '', currentStage: stu ? stu.currentStage : '',
    kind: String(r.kind || ''), title: String(r.title || ''), coordinatorRequired: !(meta && meta.coordinator === false), preferredMonth: String(r.preferredMonth || ''), note: String(r.note || ''),
    status: String(r.status || ''),
    mainStatus: String(r.mainStatus || 'Pending'), mainBy: String(r.mainBy || ''), mainAt: String(r.mainAt || ''), mainNote: String(r.mainNote || ''),
    coStatus: intentCoStatus_(r, stu), coBy: String(r.coBy || ''), coAt: String(r.coAt || ''), coNote: String(r.coNote || ''),
    co2Status: intentCo2Status_(r, stu), co2By: String(r.co2By || ''), co2At: String(r.co2At || ''), co2Note: String(r.co2Note || ''),
    coordinatorStatus: String(r.coordinatorStatus || ((meta && meta.coordinator === false) ? 'Not Required' : 'Pending')), coordinatorBy: String(r.coordinatorBy || ''), coordinatorAt: String(r.coordinatorAt || ''), coordinatorNote: String(r.coordinatorNote || ''),
    stageApplied: String(r.stageApplied || ''), targetStage: meta ? meta.stage : '',
    mainSupervisorName: main ? main.fullName : '', coSupervisorName: co ? co.fullName : '', secondCoSupervisorName: co2 ? co2.fullName : '',
    warning: presentationIntentWarn_(stu, r.kind), history: parseHist_(r.history),
    createdAt: String(r.createdAt || ''), updatedAt: String(r.updatedAt || ''),
    canEdit: false, canWithdraw: false, canAct: false, myRole: '', myStatus: ''
  };
  if (viewer && viewer.role === 'Student') {
    v.canEdit = ['Pending Supervisors', 'Returned'].indexOf(v.status) > -1;
    v.canWithdraw = PRESENTATION_ACTIVE_STATUSES.indexOf(v.status) > -1;
  } else if (viewer && canSupervise_(viewer) && stu) {
    var sid = presentationStaffId_(viewer);
    var isMain = sid && String(stu.mainSupervisorId) === sid;
    var isCo = sid && String(stu.coSupervisorId) === sid;
    var isCo2 = sid && String(co2IdFor_(stu)) === sid;
    v.myRole = isMain ? supRoleLabel_(stu, 0) : (isCo ? supRoleLabel_(stu, 1) : (isCo2 ? supRoleLabel_(stu, 2) : ''));
    v.myStatus = isMain ? v.mainStatus : (isCo ? v.coStatus : (isCo2 ? v.co2Status : ''));
    v.canAct = !!v.myRole && v.status === 'Pending Supervisors' && v.myStatus === 'Pending';
  }
  if (viewer && viewer.role === 'PG_Coordinator' && v.status === 'Pending Coordinator') v.canAct = true;   // the same person may approve as supervisor and again as coordinator
  v.onBehalfSlots = [];   // supervisor slots the PG Coordinator may approve on a supervisor's behalf
  if (viewer && viewer.role === 'PG_Coordinator' && v.status === 'Pending Supervisors' && stu) {
    if (v.mainStatus === 'Pending') v.onBehalfSlots.push({ key: 'main', label: 'Main', name: v.mainSupervisorName });
  }
  return v;
}
function presentationIntentsForStudent_(user) {
  return filterWhere_('PresentationIntents', function (r) { return String(r.regNumber) === String(user.regNumber); })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })
    .map(function (r) { return presentationIntentView_(r, user); });
}
function presentationIntentsForStaff_(user) {
  var sid = presentationStaffId_(user), regMap = {};
  if (!sid) return [];
  filterWhere_('Students', function (s) { return supervisorIdsFor_(s).some(function (id) { return String(id) === sid; }); })
    .forEach(function (s) { regMap[s.regNumber] = 1; });
  return filterWhere_('PresentationIntents', function (r) { return regMap[r.regNumber]; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })
    .map(function (r) { return presentationIntentView_(r, user); });
}
function presentationIntentsForCoordinator_(user) {
  return readTableSafe_('PresentationIntents').filter(function (r) { return String(r.status) !== 'Withdrawn'; })
    .sort(function (a, b) {
      var ap = String(a.status) === 'Pending Coordinator' ? 0 : 1, bp = String(b.status) === 'Pending Coordinator' ? 0 : 1;
      return ap - bp || String(b.createdAt).localeCompare(String(a.createdAt));
    })
    .map(function (r) { return presentationIntentView_(r, user); });
}
function presentationIntentNotifySupervisors_(stu, r, subject, text) {
  if (!stu) return;
  var sid = String(stu.mainSupervisorId || '');
  if (!sid) return;
  var st = findById_('Staff', sid);
  if (!st) return;
  var u = staffUserFor_(sid);
  if (u) addNote_(u.regNumber, subject + ': ' + text.slice(0, 200));
  if (EMAIL_RE.test(String(st.email || ''))) {
    try { sendPortalMail_({ to: st.email, subject: subject, body: text }); } catch (e) {}
  }
}
function presentationIntentNotifyCoordinators_(subject, text) {
  noteRoleUsers_(['PG_Coordinator'], subject, text);
}
function presentationIntentApplyStage_(stu, kind) {
  var meta = presentationIntentMeta_(kind);
  if (!stu || !meta) return '';
  var target = meta.stage, targetIdx = CFG.JOURNEY_STAGES.indexOf(target);
  var currentIdx = CFG.JOURNEY_STAGES.indexOf(String(stu.currentStage || ''));
  if (targetIdx < 0) return '';
  if (currentIdx >= targetIdx) return '';
  updateRow_('Students', stu.id, { currentStage: target, updatedAt: nowIso_() });
  stu.currentStage = target; try { stageEntered_(stu, target); } catch (e) { Logger.log('stageEntered_: ' + e); }
  return target;
}
function api_savePresentationIntent_l(token, payload) {
  var user = requireUser_(token);
  assertRole_(user, ['Student'], 'Only students can create presentation intents.');
  var stu = studentByReg_(user.regNumber);
  if (!stu) throw new Error('Student profile not found.');
  if (!stu.mainSupervisorId || !findById_('Staff', stu.mainSupervisorId)) throw new Error('Your Main Supervisor must be assigned before you can request a presentation.');
  payload = payload || {};
  var kind = String(payload.kind || '');
  var meta = presentationIntentMeta_(kind); if (!meta || meta.legacy) throw new Error('Choose a valid request type.');
  var month = String(payload.preferredMonth || '').trim(), title = '';
  if (meta.title) {
    if (titleState_(stu).locked) throw new Error('Your title is already approved and locked. Use the title change request instead.');
    title = toTitleText_(payload.title);
    if (title.length < 10) throw new Error('Enter the full proposed title (at least 10 characters).');
    if (title.length > 400) throw new Error('The title must be 400 characters or fewer.');
    month = '';
  } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Choose a valid preferred month.');
  var note = String(payload.note || '').trim().slice(0, 1200);
  var coId = String(stu.coSupervisorId || '');
  if (coId && !findById_('Staff', coId)) coId = '';
  var co2Id = co2IdFor_(stu);
  if (co2Id && !findById_('Staff', co2Id)) co2Id = '';
  var now = nowIso_();
  var id = String(payload.id || '');
  var r;
  if (id) {
    r = findById_('PresentationIntents', id);
    if (!r || String(r.regNumber) !== String(user.regNumber)) throw new Error('Presentation intent not found.');
    if (['Pending Supervisors', 'Returned'].indexOf(String(r.status)) === -1) throw new Error('This presentation intent can no longer be edited.');
    updateRow_('PresentationIntents', id, {
      kind: kind, title: title, preferredMonth: month, note: note, status: 'Pending Supervisors',
      mainStatus: 'Pending', mainBy: '', mainAt: '', mainNote: '',
      coStatus: coId ? 'Pending' : 'Not Required', coBy: '', coAt: '', coNote: '',
      co2Status: co2Id ? 'Pending' : 'Not Required', co2By: '', co2At: '', co2Note: '',
      coordinatorStatus: 'Pending', coordinatorBy: '', coordinatorAt: '', coordinatorNote: '', stageApplied: '',
      history: pushHistory_(r, { at: now, by: user.fullName, role: 'Student', action: 'Resubmitted', note: kind + ' / ' + month }),
      updatedAt: now
    });
    logAudit_(user.id, user.regNumber, 'RESUBMIT_PRESENTATION_INTENT', id, kind + ' / ' + month);
  } else {
    var existing = findWhere_('PresentationIntents', function (x) {
      return String(x.regNumber) === String(user.regNumber) && PRESENTATION_ACTIVE_STATUSES.indexOf(String(x.status)) > -1;
    });
    if (existing) throw new Error('You already have a presentation intent in progress. Edit and resubmit it, or withdraw it first.');
    r = appendRow_('PresentationIntents', {
      regNumber: user.regNumber, kind: kind, title: title, preferredMonth: month, note: note, status: 'Pending Supervisors',
      mainStatus: 'Pending', mainBy: '', mainAt: '', mainNote: '',
      coStatus: coId ? 'Pending' : 'Not Required', coBy: '', coAt: '', coNote: '',
      co2Status: co2Id ? 'Pending' : 'Not Required', co2By: '', co2At: '', co2Note: '',
      coordinatorStatus: 'Pending', coordinatorBy: '', coordinatorAt: '', coordinatorNote: '', stageApplied: '',
      history: JSON.stringify([{ at: now, by: user.fullName, role: 'Student', action: 'Submitted', note: kind + ' / ' + month }]),
      createdAt: now, updatedAt: now
    });
    id = r.id;
    logAudit_(user.id, user.regNumber, 'CREATE_PRESENTATION_INTENT', id, kind + ' / ' + month);
  }
  var text = fullNameOf_(stu) + ' (' + stu.regNumber + ') submitted a ' + kind + (meta.title ? ' request with the proposed title: \u201C' + title + '\u201D.' : ' request for ' + month + '.') + (note ? '\nStudent note: ' + note : '') + '\n\nReview and decide from My Students.';
  presentationIntentNotifySupervisors_(stu, r, 'Presentation intent awaiting your approval', text);
  return { id: id, status: 'Pending Supervisors', warning: presentationIntentWarn_(stu, kind) };
}
function api_savePresentationIntent() { return L_(api_savePresentationIntent_l, arguments); }
function api_decidePresentationIntent_l(token, id, decision, note, onBehalfOf) {
  var user = requireUser_(token);
  assertRole_(user, SUPERVISOR_ROLES_, 'Only supervisors can decide presentation intents.');
  decision = String(decision || '');
  if (['Approved', 'Declined'].indexOf(decision) === -1) throw new Error('Invalid decision.');
  note = String(note || '').trim().slice(0, 1200);
  if (decision === 'Declined' && !note) throw new Error('A reason is required when declining.');
  var r = findById_('PresentationIntents', id);
  if (!r) throw new Error('Presentation intent not found.');
  if (String(r.status) !== 'Pending Supervisors') throw new Error('This presentation intent is no longer awaiting supervisor approval.');
  var stu = studentByReg_(r.regNumber);
  if (!stu) throw new Error('Student not found.');
  var sid = presentationStaffId_(user);
  var isMain = sid && String(stu.mainSupervisorId) === sid;
  var isCo = sid && String(stu.coSupervisorId) === sid;
  var isCo2 = sid && String(co2IdFor_(stu)) === sid;
  // PG Coordinator override: approve a pending Main / Co-supervisor (I) / Co-supervisor II slot for any student when that supervisor is unable or unwilling to act.
  var behalf = String(onBehalfOf || '').toLowerCase(), onBehalf = false;
  if (behalf) {
    if (user.role !== 'PG_Coordinator') throw new Error('Only the PG Coordinator can approve on behalf of a supervisor.');
    if (['main', 'co', 'co2'].indexOf(behalf) === -1) throw new Error('Choose Main, Co-supervisor (I) or Co-supervisor II.');
    if (decision !== 'Approved') throw new Error('On behalf of a supervisor the PG Coordinator can approve only. To send the request back, use Return for revision.');
    onBehalf = true; isMain = behalf === 'main'; isCo = behalf === 'co'; isCo2 = behalf === 'co2';
  }
  if (!isMain && !isCo && !isCo2) throw new Error('This presentation intent is not from your student.');
  var field = isMain ? 'main' : (isCo ? 'co' : 'co2');
  var role = supRoleLabel_(stu, isMain ? 0 : (isCo ? 1 : 2));
  var curStatus = isMain ? String(r.mainStatus || 'Pending') : (isCo ? intentCoStatus_(r, stu) : intentCo2Status_(r, stu));
  if (curStatus !== 'Pending') throw new Error(onBehalf ? 'The ' + role + ' slot is not awaiting approval (status: ' + curStatus + ').' : 'You have already decided on this presentation intent.');
  var now = nowIso_(), patch = {};
  if (onBehalf && !note) note = 'Approved on behalf of the ' + role + ' by the PG Coordinator.';
  patch[field + 'Status'] = decision;
  patch[field + 'By'] = onBehalf ? user.fullName + ' (PG Coordinator, on behalf)' : user.fullName;
  patch[field + 'At'] = now;
  patch[field + 'Note'] = note;
  var effective = { mainStatus: r.mainStatus, coStatus: intentCoStatus_(r, stu), co2Status: intentCo2Status_(r, stu) };
  effective[field + 'Status'] = decision;
  intentCloseUnneededSlots_(r, stu, effective, patch);
  var overall = 'Pending Supervisors', imeta = presentationIntentMeta_(r.kind);
  if (decision === 'Declined') overall = 'Returned';
  else if (intentAllApproved_(effective, stu)) overall = (imeta && imeta.coordinator === false) ? 'Approved' : 'Pending Coordinator';
  if (overall === 'Approved') patch.coordinatorStatus = 'Not Required';
  if (effective.coStatus !== String(r.coStatus || '')) patch.coStatus = effective.coStatus;
  if (effective.co2Status !== String(r.co2Status || '')) patch.co2Status = effective.co2Status;
  patch.status = overall;
  patch.updatedAt = now;
  patch.history = pushHistory_(r, { at: now, by: user.fullName, role: role + (onBehalf ? ' (on behalf, by PG Coordinator)' : ''), action: decision, note: note });
  updateRow_('PresentationIntents', id, patch);
  if (overall === 'Approved') { try { intentAutoComplete_(findById_('PresentationIntents', id), stu, user, now); } catch (e) { Logger.log('intentAutoComplete_: ' + e); } }
  logAudit_(user.id, user.regNumber, onBehalf ? 'APPROVE_PRESENTATION_INTENT_ON_BEHALF' : (decision === 'Approved' ? 'APPROVE_PRESENTATION_INTENT' : 'RETURN_PRESENTATION_INTENT'), id, r.kind + (onBehalf ? ' (' + role + ')' : ''));
  if (onBehalf) {
    // Audit log and request history only: no notifications are sent for an on-behalf approval.
  } else if (decision === 'Declined') {
    notifyStudent_(r.regNumber, 'Presentation intent returned', user.fullName + ' returned your ' + r.kind + ' request for revision.\nReason: ' + note + '\n\nUpdate and resubmit it from your dashboard. Supervisor approvals will restart.');
    presentationIntentNotifySupervisors_(stu, r, 'Presentation intent returned for revision', fullNameOf_(stu) + ' (' + stu.regNumber + ') must revise and resubmit the ' + r.kind + ' request. Reason: ' + note);
  } else {
    notifyStudent_(r.regNumber, 'Presentation intent approved by ' + role, 'Your ' + r.kind + ' request was approved by ' + user.fullName + '.');
    if (overall === 'Pending Coordinator') {
      var text = fullNameOf_(stu) + ' (' + stu.regNumber + ') has Main Supervisor approval for a ' + r.kind + ' in ' + r.preferredMonth + '.' + (r.note ? '\nStudent note: ' + r.note : '') + '\n\nApprove and advance the stage, or return it for revision.';
      presentationIntentNotifyCoordinators_('Presentation intent awaiting PG Coordinator decision', text);
    }
  }
  return { ok: true, status: overall };
}
function api_decidePresentationIntent() { return L_(api_decidePresentationIntent_l, arguments); }
function api_decidePresentationIntentCoordinator_l(token, id, decision, note) {
  var user = requireUser_(token);
  assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can decide presentation intents.');
  decision = String(decision || '');
  if (['Approved', 'Returned'].indexOf(decision) === -1) throw new Error('Invalid decision.');
  note = String(note || '').trim().slice(0, 1200);
  if (decision === 'Returned' && !note) throw new Error('A reason is required when returning a presentation intent.');
  var r = findById_('PresentationIntents', id);
  if (!r) throw new Error('Presentation intent not found.');
  if (String(r.status) !== 'Pending Coordinator') throw new Error('This presentation intent is not awaiting PG Coordinator approval.');
  var stu = studentByReg_(r.regNumber);
  if (!stu) throw new Error('Student not found.');
  var now = nowIso_(), applied = '';
  if (decision === 'Approved') {
    applied = presentationIntentApplyStage_(stu, r.kind);
    updateRow_('PresentationIntents', id, {
      status: 'Approved', coordinatorStatus: 'Approved', coordinatorBy: user.fullName, coordinatorAt: now, coordinatorNote: note, stageApplied: applied,
      history: pushHistory_(r, { at: now, by: user.fullName, role: 'PG Coordinator', action: 'Approved', note: note || (applied ? 'Stage advanced to ' + applied : 'Stage unchanged') }),
      updatedAt: now
    });
    logAudit_(user.id, user.regNumber, 'APPROVE_PRESENTATION_INTENT', id, r.kind);
    if (applied) logAudit_(user.id, user.regNumber, 'UPDATE_STAGE', r.regNumber, applied + ' (presentation intent approved)');
    notifyStudent_(r.regNumber, 'Presentation intent approved', 'Your ' + r.kind + ' request was approved by the PG Coordinator.' + (applied ? '\nYour stage is now: ' + applied + '.' : '\nYour stage was already at or beyond ' + presentationIntentMeta_(r.kind).stage + ', so it was not changed.'));
    presentationIntentNotifySupervisors_(stu, r, 'Presentation intent approved by PG Coordinator', fullNameOf_(stu) + ' (' + stu.regNumber + ') had the ' + r.kind + ' request approved by the PG Coordinator.' + (applied ? ' Stage advanced to ' + applied + '.' : ' Stage was not changed.'));
  } else {
    updateRow_('PresentationIntents', id, {
      status: 'Returned', coordinatorStatus: 'Returned', coordinatorBy: user.fullName, coordinatorAt: now, coordinatorNote: note,
      history: pushHistory_(r, { at: now, by: user.fullName, role: 'PG Coordinator', action: 'Returned', note: note }),
      updatedAt: now
    });
    logAudit_(user.id, user.regNumber, 'RETURN_PRESENTATION_INTENT', id, r.kind);
    notifyStudent_(r.regNumber, 'Presentation intent returned', 'The PG Coordinator returned your ' + r.kind + ' request for revision.\nReason: ' + note + '\n\nUpdate and resubmit it from your dashboard. All assigned supervisor approvals will restart.');
    presentationIntentNotifySupervisors_(stu, r, 'Presentation intent returned by PG Coordinator', fullNameOf_(stu) + ' (' + stu.regNumber + ') must revise and resubmit the ' + r.kind + ' request. Reason: ' + note + ' Supervisor approvals will restart.');
  }
  return { ok: true, status: decision, stageApplied: applied };
}
function api_decidePresentationIntentCoordinator() { return L_(api_decidePresentationIntentCoordinator_l, arguments); }
function api_withdrawPresentationIntent_l(token, id) {
  var user = requireUser_(token);
  assertRole_(user, ['Student'], 'Only students can withdraw presentation intents.');
  var r = findById_('PresentationIntents', id);
  if (!r || String(r.regNumber) !== String(user.regNumber)) throw new Error('Presentation intent not found.');
  if (PRESENTATION_ACTIVE_STATUSES.indexOf(String(r.status)) === -1) throw new Error('This presentation intent can no longer be withdrawn.');
  var now = nowIso_();
  updateRow_('PresentationIntents', id, {
    status: 'Withdrawn',
    history: pushHistory_(r, { at: now, by: user.fullName, role: 'Student', action: 'Withdrawn', note: '' }),
    updatedAt: now
  });
  logAudit_(user.id, user.regNumber, 'WITHDRAW_PRESENTATION_INTENT', id, r.kind);
  var stu = studentByReg_(r.regNumber);
  if (stu) presentationIntentNotifySupervisors_(stu, r, 'Presentation intent withdrawn', fullNameOf_(stu) + ' (' + stu.regNumber + ') withdrew the ' + r.kind + ' request. No action is needed.');
  if (String(r.status) === 'Pending Coordinator') presentationIntentNotifyCoordinators_('Presentation intent withdrawn', (stu ? fullNameOf_(stu) : r.regNumber) + ' (' + r.regNumber + ') withdrew the ' + r.kind + ' request.');
  return { ok: true };
}
function api_withdrawPresentationIntent() { return L_(api_withdrawPresentationIntent_l, arguments); }

/* =========================== 15e. ADVANCED FEATURES =========================== */
function parseHist_(v) { try { var a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
function pushHistory_(sub, e) { var a = parseHist_(sub && sub.history); a.push(e); return JSON.stringify(a.slice(-20)); }
/** Upload metadata is cached in the submission history, so the dashboard never needs one DriveApp call per row. */
function submissionFileName_(sub) {
  var a = parseHist_(sub && sub.history);
  for (var i = a.length - 1; i >= 0; i--) if (a[i] && a[i].fileName) return String(a[i].fileName);
  return '';
}
/** Every version keeps both ends of the change: the previous URL, the new URL and the original file name. */
function pushFileHistory_(sub, status, url, fileName, comments, by) {
  var newUrl = String(url || '').trim(), name = String(fileName || '').trim(), id = parseDriveFileId_(newUrl);
  if (!name && id) { try { name = DriveApp.getFileById(id).getName(); } catch (e) {} }
  var e = { at: nowIso_(), by: by || '', status: status, comments: comments || '',
    previousUrl: String((sub && sub.driveFileUrls) || ''), fileUrl: newUrl };
  if (name) e.fileName = name;
  return pushHistory_(sub, e);
}
function numberIssues_(c) { return String(c || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).map(function (l, i) { return (i + 1) + '. ' + l.replace(/^\d+[.)]\s*/, ''); }).join('\n'); }
function overdue_(s) {
  if (['Submitted', 'Under Review'].indexOf(s.status) === -1) return false;
  var t = new Date(String(s.updatedAt || s.createdAt).replace(' ', 'T')).getTime(); return !!t && (Date.now() - t) / 864e5 > 7;
}
function assignedName_(reg) { if (!reg) return ''; var u = userByRegExact_(reg); return u ? u.fullName : String(reg); }
function api_listInspectors(token) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Access denied.');
  return filterWhere_('Users', function (u) { return u.role === 'Submission_Inspector' && toBool_(u.active); }).map(function (u) { return { regNumber: u.regNumber, fullName: u.fullName }; });
}
function api_assignInspector_l(token, subId, insReg) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot assign inspectors.');
  var sub = findById_('Submissions', subId), ins = findWhere_('Users', function (u) { return String(u.regNumber) === String(insReg) && u.role === 'Submission_Inspector'; });
  if (!sub || !ins) throw new Error('Submission or inspector not found.');
  updateRow_('Submissions', subId, { assignedTo: insReg, updatedAt: nowIso_() });
  addNote_(insReg, 'Assigned: ' + sub.type + ' (' + sub.regNumber + ')');
  if (EMAIL_RE.test(String(ins.email || ''))) { try { sendPortalMail_({ to: ins.email, subject: 'Submission assigned: ' + sub.type + ' — ' + sub.regNumber, body: 'You have been assigned to review "' + sub.type + '" from ' + sub.regNumber + '.' }); } catch (e) {} }
  logAudit_(user.id, user.regNumber, 'ASSIGN_INSPECTOR', subId, insReg); return { ok: true };
}
function api_assignInspector() { return L_(api_assignInspector_l, arguments); }
function api_getTimeline(token, reg) {
  var user = requireUser_(token), stu = threadStudent_(user, reg), r = String(stu.regNumber), ev = [];
  readTable_('AuditLog').forEach(function (a) { if (String(a.target) === r && !(user.role === 'Student' && /EXAMINER|CONCERN/i.test(String(a.action)))) ev.push({ at: String(a.at), text: String(a.action).replace(/_/g, ' ').toLowerCase() + (a.detail ? ': ' + String(a.detail).slice(0, 100) : '') }); });
  readTable_('Submissions').forEach(function (s) { if (String(s.regNumber) === r) ev.push({ at: String(s.createdAt), text: 'Submitted ' + s.type + ' (now ' + s.status + ')' }); });
  readTable_('Meetings').forEach(function (m) { if (String(m.regNumber) === r) ev.push({ at: String(m.createdAt), text: 'Meeting ' + m.date + ': ' + String(m.notes).slice(0, 100) }); });
  readTable_('Requests').forEach(function (q) { if (String(q.regNumber) === r) ev.push({ at: String(q.createdAt), text: q.type + ' request (' + q.status + ')' }); });
  ev.push({ at: String(stu.createdAt), text: 'Registered' });
  return ev.sort(function (a, b) { return b.at.localeCompare(a.at); }).slice(0, 120);
}
function api_setEmailPref(token, pref) {
  var user = requireUser_(token); if (['instant', 'digest', 'off'].indexOf(pref) === -1) throw new Error('Invalid preference.');
  updateRow_('Users', user.id, { emailPref: pref }); return { ok: true };
}
function api_uploadMessageFile(token, p, reg) {
  var user = requireUser_(token); assertWritable_(); threadStudent_(user, reg);
  var parts = String((p && p.dataUrl) || '').split(','), mm = parts[0].match(/data:(.*?);/), mime = mm ? mm[1] : '';
  var ok = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
  if (!ok[mime]) throw new Error('Attach a PDF, Word document, PNG or JPG.');
  var bytes = Utilities.base64Decode(parts[1]); if (bytes.length > 5 * 1024 * 1024) throw new Error('Attachment must be under 5 MB.');
  var folder = driveFolderOrRoot_('ATTACHMENTS');
  var file = folder.createFile(Utilities.newBlob(bytes, mime, 'msg_' + new Date().getTime() + '.' + ok[mime]));
  lockFile_(file);
  return { url: file.getUrl(), id: file.getId() };
}
/* ---- seminars ---- */
function regList_(v) { return String(v || '').split(/[\s,;]+/).map(function (x) { return x.trim(); }).filter(Boolean); }
function seminarList_(upcomingOnly, reg) {
  var today = nowIso_().slice(0, 10);
  return readTable_('Seminars').filter(function (s) { return !upcomingOnly || String(s.date) >= today; }).map(function (s) {
    return { id: s.id, title: s.title, date: String(s.date), venue: s.venue, presenters: String(s.presenters || ''), attendees: String(s.attendees || ''), presenting: !!reg && regList_(s.presenters).indexOf(reg) > -1 };
  }).sort(function (a, b) { return upcomingOnly ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date); });
}
function api_addSeminar_l(token, title, date, venue, presenters) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot schedule seminars.');
  if (!String(title || '').trim() || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('Title and a valid date are required.');
  var regs = regList_(presenters);
  regs.forEach(function (r) { if (!studentByReg_(r)) throw new Error('Unknown presenter: ' + r); });
  var row = appendRow_('Seminars', { title: String(title).trim().slice(0, 200), date: date, venue: String(venue || '').slice(0, 200), presenters: regs.join(','), attendees: '', createdBy: user.id, createdAt: nowIso_() });
  regs.forEach(function (r) { notifyStudent_(r, 'You are scheduled to present', title + ' on ' + date + (venue ? ' at ' + venue : '') + '.'); });
  logAudit_(user.id, user.regNumber, 'ADD_SEMINAR', row.id, title + ' ' + date); return { id: row.id };
}
function api_addSeminar() { return L_(api_addSeminar_l, arguments); }
function api_markAttendance_l(token, id, regs) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot record attendance.');
  if (!findById_('Seminars', id)) throw new Error('Seminar not found.');
  updateRow_('Seminars', id, { attendees: regList_(regs).join(',') }); logAudit_(user.id, user.regNumber, 'SEMINAR_ATTENDANCE', id, regList_(regs).length + ' attendees'); return { ok: true };
}
function api_markAttendance() { return L_(api_markAttendance_l, arguments); }
/* ---- examiners ---- */
function examinerList_() {
  return readTable_('Examiners').slice().reverse().map(function (x) {
    var s = studentByReg_(x.regNumber); var o = stripRow_(x); o.studentName = s ? fullNameOf_(s) : ''; return o;
  });
}
function finalizeExaminerAppointment_(ex, user) {
  if (ex.email) { try { sendPortalMail_({ to: ex.email, subject: 'Examiner appointment — ' + ex.regNumber, body: 'You have been appointed ' + ex.type + ' examiner for ' + ex.regNumber + '. The department will contact you with the thesis and defence details.' }); } catch (e) {} }
  notifyStudent_(ex.regNumber, 'Examiner assigned', 'An ' + ex.type + ' examiner has been appointed for your examination. Examiner identities are kept confidential.');
  logAudit_(user.id, user.regNumber, 'ADD_EXAMINER', ex.regNumber, ex.type + ': ' + ex.examinerName);
}
/** When EXAMINER_APPROVAL_REQUIRED is "yes" in the Config tab, examiners proposed by the PG Coordinator wait for HoD approval. */
function api_addExaminer_l(token, reg, name, type, email) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot assign examiners.');
  if (!studentByReg_(reg)) throw new Error('Student not found.');
  if (!validateName_(name)) throw new Error('Enter the examiner\u2019s name.'); if (['Internal', 'External'].indexOf(type) === -1) throw new Error('Invalid examiner type.');
  var em = cleanEmail_(email); if (em && !validateEmail_(em)) throw new Error('Invalid examiner email.');
  var needsApproval = user.role === 'PG_Coordinator' && String(getSetting_('EXAMINER_APPROVAL_REQUIRED', 'no')).toLowerCase() === 'yes';
  var r = appendRow_('Examiners', { regNumber: reg, examinerName: String(name).trim(), type: type, email: em, score: '', comments: '', status: needsApproval ? 'Proposed' : 'Assigned', createdAt: nowIso_() });
  if (needsApproval) {
    logAudit_(user.id, user.regNumber, 'PROPOSE_EXAMINER', reg, type + ': ' + name);
    noteRoleUsers_(['HoD'], 'Examiner awaiting your approval — ' + reg,
      user.fullName + ' proposed ' + name + ' as ' + type + ' examiner for ' + reg + '. Approve or decline it in Overview & Reports \u2192 Examiners.');
    return { id: r.id, proposed: true };
  }
  finalizeExaminerAppointment_(r, user);
  return { id: r.id };
}
function api_decideExaminer_l(token, id, decision) {
  var user = requireUser_(token); assertRole_(user, ['HoD'], 'Only the HoD can approve proposed examiners.');
  var ex = findById_('Examiners', id); if (!ex) throw new Error('Examiner record not found.');
  if (String(ex.status) !== 'Proposed') throw new Error('This examiner is not awaiting approval.');
  if (decision === 'Approve') { updateRow_('Examiners', id, { status: 'Assigned' }); finalizeExaminerAppointment_(ex, user); }
  else if (decision === 'Decline') { updateRow_('Examiners', id, { status: 'Declined' }); logAudit_(user.id, user.regNumber, 'DECLINE_EXAMINER', ex.regNumber, ex.examinerName); notifyCoordinators_('Examiner declined — ' + ex.regNumber, 'The HoD declined examiner ' + ex.examinerName + ' for ' + ex.regNumber, 'The HoD declined ' + ex.examinerName + ' as ' + ex.type + ' examiner for ' + ex.regNumber + '. Please propose another examiner.'); }
  else throw new Error('Choose Approve or Decline.');
  return { ok: true };
}
function api_decideExaminer() { return L_(api_decideExaminer_l, arguments); }
function api_addExaminer() { return L_(api_addExaminer_l, arguments); }
function api_recordExaminerResult_l(token, id, score, comments) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot record results.');
  var n = parseFloat(score); if (isNaN(n) || n < 0 || n > 100) throw new Error('Score must be between 0 and 100.');
  var exr = findById_('Examiners', id); if (!exr) throw new Error('Examiner record not found.');
  if (['Proposed', 'Declined'].indexOf(String(exr.status)) > -1) throw new Error('This examiner has not been approved yet.');
  updateRow_('Examiners', id, { score: n, comments: String(comments || '').slice(0, 3000), status: 'Scored' }); logAudit_(user.id, user.regNumber, 'EXAMINER_RESULT', id, String(n)); return { ok: true };
}
function api_recordExaminerResult() { return L_(api_recordExaminerResult_l, arguments); }
/* ---- targets ---- */
function graduation_(students) {
  var o = {}; students.forEach(function (s) { var p = s.programme || 'Unknown'; o[p] = o[p] || { total: 0, completed: 0 }; o[p].total++; if (s.currentStage === STAGE_COMPLETE) o[p].completed++; }); return o;
}
function avgStageDays_() {
  /* P5: this scans the whole AuditLog, which only grows. The averages move slowly, so the result is kept for 6 hours (clearTableCaches() drops it). */
  var cache = CacheService.getScriptCache();
  try { var hit = cache.get('avgdays_v1'); if (hit) return JSON.parse(hit); } catch (e) {}
  var by = {}, last = {};
  readTable_('Students').forEach(function (s) { last[s.regNumber] = new Date(String(s.createdAt).replace(' ', 'T')).getTime(); });
  readTable_('AuditLog').filter(function (r) { return r.action === 'UPDATE_STAGE' || r.action === 'AUTO_STAGE'; }).forEach(function (r) {
    var t = new Date(String(r.at).replace(' ', 'T')).getTime(), prev = last[r.target]; if (!prev || !t) return;
    var st = String(r.detail); (by[st] = by[st] || []).push((t - prev) / 864e5); last[r.target] = t;
  });
  var out = {}; Object.keys(by).forEach(function (k) { out[k] = Math.round(by[k].reduce(function (a, b) { return a + b; }, 0) / by[k].length); });
  try { cache.put('avgdays_v1', JSON.stringify(out), 21600); } catch (e) {}
  return out;
}
/* ---- staff logins (role management) ---- */
function api_saveStaffLogin_l(token, p) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can manage logins.');
  var id = String(p.regNumber || '').trim().toUpperCase(), role = p.role, em = cleanEmail_(p.email), name = String(p.fullName || '').trim();
  if (!validateStaffId_(id)) throw new Error('Staff ID must look like ACA1234.'); if (['Staff', 'HoD', 'PG_Coordinator', 'Submission_Inspector'].indexOf(role) === -1) throw new Error('Invalid role.');
  if (name.length < 2 || !validateEmail_(em)) throw new Error('A name and valid email are required.');
  if (!findById_('Staff', id)) appendRow_('Staff', { id: id, fullName: name, email: em, rank: staffRankFromName_(name), specialisation: '', active: true, createdAt: nowIso_(), role: role });
  var u = findWhere_('Users', function (x) { return String(x.regNumber) === id; });
  if (u && u.role === 'SuperAdmin') throw new Error('Super Admin accounts cannot be changed here.');
  if (u) { updateRow_('Users', u.id, { fullName: name, email: em, role: role, active: true, status: 'Approved' }); bumpSessionEpoch_(u.id); }
  else {
    var salt = makeSalt_(), tempPw = genTempPassword_();
    appendRow_('Users', { regNumber: id, email: em, passwordHash: hashPassword_(tempPw, salt), salt: salt, role: role, fullName: name, firstLogin: true, active: true, status: 'Approved', createdAt: nowIso_() });
    notifyStaffLogin_(em, name, id, role, tempPw);
  }
  logAudit_(user.id, user.regNumber, 'SAVE_STAFF_LOGIN', id, role); return { ok: true };
}
function api_saveStaffLogin() { return L_(api_saveStaffLogin_l, arguments); }
function api_setLoginActive_l(token, userId, active) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can manage logins.');
  if (String(userId) === String(user.id)) throw new Error('You cannot change your own login.');
  var u = findById_('Users', userId); if (!u || u.role === 'Student') throw new Error('Login not found.');
  updateRow_('Users', userId, { active: !!active }); if (!active) bumpSessionEpoch_(userId);
  logAudit_(user.id, user.regNumber, active ? 'ACTIVATE_LOGIN' : 'DEACTIVATE_LOGIN', u.regNumber, u.role); return { ok: true };
}
function api_setLoginActive() { return L_(api_setLoginActive_l, arguments); }
/* ---- digests & backups ---- */
function sendWeeklyDigest() {
  var subs = readTable_('Submissions'), open = subs.filter(function (s) { return s.status === 'Submitted' || s.status === 'Under Review'; }).length;
  var body = 'Weekly summary\n\nSubmissions awaiting review: ' + open + ' (overdue: ' + subs.filter(overdue_).length + ')\nStalled students: ' + readTable_('Students').filter(isStalled_).length +
    '\nPending requests: ' + readTable_('Requests').filter(function (r) { return r.status === 'Pending'; }).length + '\nPending registrations: ' + readTable_('Users').filter(function (u) { return u.status === 'Pending'; }).length +
    '\n\nUpcoming deadlines:\n' + (upcomingDeadlines_().slice(0, 5).map(function (d) { return '- ' + d.date + ' ' + d.title; }).join('\n') || '- none') +
    '\n\nUpcoming seminars:\n' + (seminarList_(true).slice(0, 5).map(function (s) { return '- ' + s.date + ' ' + s.title; }).join('\n') || '- none');
  noteOversight_('Weekly postgraduate digest', body.replace(/\s+/g, ' ').trim());
}
function sendDailyDigest() {
  var blocked = oversightEmailSet_();
  filterWhere_('Users', function (u) { return u.emailPref === 'digest' && toBool_(u.active) && EMAIL_RE.test(String(u.email || '')) && !blocked[String(u.email).trim().toLowerCase()]; }).forEach(function (u) {
    var items = readTable_('Notifications').filter(function (n) { return String(n.regNumber) === String(u.regNumber) && !toBool_(n.read); }).slice(-20);
    if (items.length) { try { sendPortalMail_({ to: u.email, subject: 'Your daily portal digest (' + items.length + ')', body: items.map(function (n) { return '- ' + n.text; }).join('\n') }); } catch (e) {} }
  });
}
var BACKUP_KEEP = 30;   // nightly copies kept in the Backups folder
function backupCore_() {
  var folder = driveFolderOrRoot_('BACKUPS');
  var stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmmss');
  var copy = DriveApp.getFileById(getSpreadsheet_().getId()).makeCopy('PG Backup ' + stamp, folder);
  try {
    var files = [], fit = folder.getFiles();
    while (fit.hasNext()) { var f = fit.next(); if (/^PG Backup /.test(f.getName())) files.push(f); }
    files.sort(function (a, b) { return b.getDateCreated().getTime() - a.getDateCreated().getTime(); });
    files.slice(BACKUP_KEEP).forEach(function (old) { try { old.setTrashed(true); } catch (e) {} });
  } catch (e) { Logger.log('backup prune: ' + e); }
  return copy.getUrl();
}
function autoBackup() { backupCore_(); }
function api_backupNow(token) { var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can back up.'); logAudit_(user.id, user.regNumber, 'BACKUP', 'Spreadsheet', 'Manual'); return { url: backupCore_() }; }
/** Run once: weekly HoD digest (Mon 7am), daily user digest (5pm), nightly backup (2am, 30 kept). */
function installDigestTriggers() {
  ensureTrigger_('sendWeeklyDigest', function (b) { b.onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7); });
  ensureTrigger_('sendDailyDigest', function (b) { b.everyDays(1).atHour(17); });
  ensureTrigger_('autoBackup', function (b) { b.everyDays(1).atHour(2); });
}


/* =========================== 14b. SIMILARITY, ASSIGNMENT, TIME LIMITS, REMINDERS =========================== */
function daysSince_(t) { var ms = new Date(String(t || '').replace(' ', 'T')).getTime(); return ms ? Math.max(0, Math.floor((Date.now() - ms) / 864e5)) : 0; }
function needsEndorsement_(sub) { return checklistFor_(sub.type).indexOf('Supervisor endorsement attached') !== -1; }
function similarityLimit_() { var n = parseFloat(getSetting_('SIMILARITY_LIMIT', '20')); return isNaN(n) ? 20 : n; }
/** Stage 10 (plagiarism check): the inspector records the similarity percentage and, optionally, a link to the report. */
function api_recordSimilarity_l(token, id, percent, reportUrl) {
  var user = requireUser_(token); assertRole_(user, ['Submission_Inspector', 'PG_Coordinator'], 'You cannot record similarity results.');
  var sub = findById_('Submissions', id);
  if (!sub || String(sub.status) === 'Draft') throw new Error('Submission not found.');
  if (COMPLIANCE_TYPES.indexOf(sub.type) === -1) throw new Error('Similarity is recorded for proposals, progress reports, theses and final corrections only.');
  var n = parseFloat(percent); if (isNaN(n) || n < 0 || n > 100) throw new Error('Enter the similarity percentage (0\u2013100).');
  n = Math.round(n * 10) / 10;
  var url = String(reportUrl || '').trim(); if (url && !/^https?:\/\/\S+$/.test(url)) throw new Error('The report link must start with http:// or https://');
  var now = nowIso_(), limit = similarityLimit_(), above = n > limit;
  updateRow_('Submissions', id, { similarity: n, similarityUrl: url, similarityBy: user.fullName, similarityAt: now, updatedAt: now,
    history: pushHistory_(sub, { at: now, by: user.fullName, status: 'Similarity recorded', comments: n + '%' + (above ? ' (above the ' + limit + '% limit)' : '') }) });
  logAudit_(user.id, user.regNumber, 'RECORD_SIMILARITY', id, n + '%');
  return { similarity: n, limit: limit, above: above };
}
function api_recordSimilarity() { return L_(api_recordSimilarity_l, arguments); }
/** An inspector who cannot take an assigned submission hands it back with a reason. */
function api_declineAssignment_l(token, id, reason) {
  var user = requireUser_(token); assertRole_(user, ['Submission_Inspector'], 'Only inspectors can decline an assignment.');
  var sub = findById_('Submissions', id);
  if (!sub) throw new Error('Submission not found.');
  if ([String(user.regNumber), String(user.id)].indexOf(String(sub.assignedTo)) === -1) throw new Error('This submission is not assigned to you.');
  var why = String(reason || '').trim(); if (why.length < 5) throw new Error('Please give a short reason (at least 5 characters).');
  var now = nowIso_();
  updateRow_('Submissions', id, { assignedTo: '', updatedAt: now, history: pushHistory_(sub, { at: now, by: user.fullName, status: 'Assignment declined', comments: why.slice(0, 500) }) });
  logAudit_(user.id, user.regNumber, 'DECLINE_ASSIGNMENT', id, why.slice(0, 120));
  notifyInquiryHandlers_('Inspector declined an assignment — ' + sub.regNumber, user.fullName + ' declined ' + sub.type + ' (' + sub.regNumber + ')',
    user.fullName + ' declined the assignment of "' + sub.type + '" from ' + sub.regNumber + '.\nReason: ' + why + '\n\nAssign another inspector in Submissions Review.', null);
  return { ok: true };
}
function api_declineAssignment() { return L_(api_declineAssignment_l, arguments); }

/* ---- programme time limits (months from the start of the admission session). Off until TIME_LIMITS_ENABLED = yes. The limits below are PLACEHOLDERS:
 *      set LIMIT_MONTHS_MSc / LIMIT_MONTHS_MPhil / LIMIT_MONTHS_PhD (and TIME_ALERT_MONTHS) in the Config tab. ---- */
var DEFAULT_LIMIT_MONTHS = { MSc: 24, MPhil: 36, PhD: 60 };
function programmeLimitMonths_(prog) {
  var n = parseInt(getSetting_('LIMIT_MONTHS_' + String(prog || '').replace(/\s+/g, ''), ''), 10);
  return n > 0 ? n : (DEFAULT_LIMIT_MONTHS[prog] || 0);
}
function sessionStartDate_(stu) {
  var y = academicYearFromReg_(stu.regNumber) || parseInt(stu.yearOfAdmission, 10);
  return y ? new Date(y, 9, 1) : null;   // admission year 2024 belongs to session 2024/2025, which starts 1 October 2024
}
function timeInfo_(stu) {
  if (String(getSetting_('TIME_LIMITS_ENABLED', 'no')).toLowerCase() !== 'yes') return null;   // off until the real limits are entered in the Config tab
  var lim = programmeLimitMonths_(stu.programme), st = sessionStartDate_(stu);
  if (!lim || !st) return null;
  var el = Math.max(0, Math.floor((Date.now() - st.getTime()) / (30.4375 * 864e5)));
  return { limitMonths: lim, monthsElapsed: el, monthsLeft: lim - el };
}
function timeAlerts_(students) {
  var within = parseInt(getSetting_('TIME_ALERT_MONTHS', '6'), 10); if (isNaN(within)) within = 6;
  var out = [];
  students.forEach(function (stu) {
    if (String(stu.currentStage) === STAGE_COMPLETE) return;
    var ti = timeInfo_(stu); if (!ti || ti.monthsLeft > within) return;
    out.push({ regNumber: stu.regNumber, fullName: fullNameOf_(stu), programme: stu.programme, session: studentSession_(stu), stage: stu.currentStage,
      monthsElapsed: ti.monthsElapsed, limitMonths: ti.limitMonths, monthsLeft: ti.monthsLeft, status: ti.monthsLeft < 0 ? 'Overdue' : 'Due soon' });
  });
  out.sort(function (a, b) { return a.monthsLeft - b.monthsLeft; });
  return out;
}
/** Weekly bell note to the HoD and PG Coordinator listing students close to, or past, their programme time limit. */
function sendTimeLimitAlerts() {
  var list = timeAlerts_(readTable_('Students'));
  if (!list.length) return;
  var body = 'Students close to or past the programme time limit (limits are set in the Config tab):\n\n' + list.slice(0, 60).map(function (a) {
    return '- ' + a.fullName + ' (' + a.regNumber + ', ' + a.programme + ', ' + a.session + ') \u2014 ' + (a.monthsLeft < 0 ? 'overdue by ' + (-a.monthsLeft) + ' month(s)' : a.monthsLeft + ' month(s) left') + '; stage ' + a.stage;
  }).join('\n');
  noteOversight_('Time-limit alerts: ' + list.length + ' student(s)', body.replace(/\s+/g, ' ').trim());
}

/* ---- daily reminders ---- */
/** Supervisors are reminded about submissions waiting for their endorsement (every ENDORSE_REMIND_DAYS days, default 3). */
function sendSupervisorReminders() {
  var every = parseInt(getSetting_('ENDORSE_REMIND_DAYS', '3'), 10); if (!(every > 0)) every = 3;
  var perStaff = {}, t0 = Date.now();
  readTable_('Submissions').forEach(function (sub) {
    if (['Submitted', 'Under Review'].indexOf(String(sub.status)) === -1 || !needsEndorsement_(sub) || String(sub.endorsedBy || '').trim()) return;
    if (daysSince_(sub.createdAt) < every) return;
    if (sub.lastRemindedAt && daysSince_(sub.lastRemindedAt) < every) return;
    var stu = studentByReg_(sub.regNumber);
    if (!stu) return;
    supervisorIdsFor_(stu).forEach(function (sid) {
      if (!sid) return;
      (perStaff[sid] = perStaff[sid] || []).push('- ' + fullNameOf_(stu) + ' (' + stu.regNumber + '): ' + sub.type + ', waiting ' + daysSince_(sub.createdAt) + ' day(s)');
    });
    updateRow_('Submissions', sub.id, { lastRemindedAt: nowIso_() });
  });
  Object.keys(perStaff).forEach(function (sid) {
    if (Date.now() - t0 > 240000) return;
    var st = findById_('Staff', sid), su = staffUserFor_(sid);
    if (su) addNote_(su.regNumber, perStaff[sid].length + ' submission(s) are waiting for your endorsement.');
    if (st && EMAIL_RE.test(String(st.email || ''))) { try { sendPortalMail_({ to: st.email, subject: 'Submissions waiting for your endorsement (' + perStaff[sid].length + ')', body: 'Dear ' + st.fullName + ',\n\nThese submissions are waiting for your endorsement:\n\n' + perStaff[sid].join('\n') + '\n\nOpen the portal (My Students \u2192 Submissions) to read and endorse them.' }); } catch (e) {} }
  });
}
/** Students with no progress for 90+ days get a gentle reminder (at most once every NUDGE_DAYS days, default 30). */
function sendStalledNudges() {
  var every = parseInt(getSetting_('NUDGE_DAYS', '30'), 10); if (!(every > 0)) every = 30;
  var sent = 0;
  readTable_('Students').forEach(function (stu) {
    if (sent >= 40 || !isStalled_(stu) || !EMAIL_RE.test(String(stu.email || ''))) return;
    if (stu.lastNudgeAt && daysSince_(stu.lastNudgeAt) < every) return;
    var u = userByRegExact_(stu.regNumber);
    if (!u || String(u.status) !== 'Approved' || !toBool_(u.active)) return;
    var days = daysSince_(stu.updatedAt || stu.createdAt);
    try {
      sendPortalMail_({ to: stu.email, subject: 'Checking in on your postgraduate progress', body: 'Dear ' + stu.firstName + ',\n\nThere has been no recorded progress on your postgraduate journey for about ' + days + ' days (current stage: ' + stu.currentStage + ').\n\nPlease meet your supervisor, submit your next document, or send an inquiry to the PG Coordinator in the portal if you need help.' });
      addNote_(stu.regNumber, 'Reminder: no progress recorded for about ' + days + ' days. Please contact your supervisor or send an inquiry if you need help.');
      updateRow_('Students', stu.id, { lastNudgeAt: nowIso_() }); sent++;
    } catch (e) { Logger.log('nudge ' + stu.regNumber + ': ' + e); }
  });
}

/** Examiners who have not yet submitted their assessment: one reminder when the due date is near (EXAMINER_DUE_SOON_DAYS, default 3),
 *  then a reminder every EXAMINER_REMIND_DAYS (default 7) once it is overdue. On Mondays the PG Coordinator and HoD also get the
 *  list of overdue assessments. Only active appointments (status "Assigned") are reminded; scored, declined, revoked and
 *  unapproved ones are skipped. */
function sendExaminerReminders() {
  var every = parseInt(getSetting_('EXAMINER_REMIND_DAYS', '7'), 10); if (!(every > 0)) every = 7;
  var soon = parseInt(getSetting_('EXAMINER_DUE_SOON_DAYS', '3'), 10); if (!(soon >= 0)) soon = 3;
  var tz = Session.getScriptTimeZone(), todayKey = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), t0 = Date.now(), sent = 0, overdueList = [];
  var dayNo = function (key) { var p = String(key).slice(0, 10).split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); };
  readTable_('Examiners').forEach(function (x) {
    if (String(x.status) !== 'Assigned' || String(x.submittedAt || '').trim() || !/^\d{4}-\d{2}-\d{2}/.test(String(x.dueDate || ''))) return;
    var left = dayNo(x.dueDate) - dayNo(todayKey), overdue = left < 0;
    if (overdue) { var stu0 = studentByReg_(x.regNumber); overdueList.push('- ' + (stu0 ? fullNameOf_(stu0) + ' (' + x.regNumber + ')' : x.regNumber) + ' \u2014 ' + x.type + ' examiner ' + x.examinerName + ', ' + (-left) + ' day(s) overdue'); }
    if (!overdue && left > soon) return;
    if (x.lastRemindedAt && daysSince_(x.lastRemindedAt) < (overdue ? every : Math.max(every, soon + 1))) return;
    if (!EMAIL_RE.test(String(x.email || '')) || sent >= 40 || Date.now() - t0 > 240000) return;
    var stu = studentByReg_(x.regNumber);
    try {
      sendPortalMail_({ to: x.email, subject: (overdue ? 'Overdue: ' : 'Reminder: ') + 'examiner assessment for ' + x.regNumber,
        body: 'Dear ' + x.examinerName + ',\n\n' + (overdue ? 'Your assessment as ' + x.type + ' examiner' + (stu ? ' for ' + fullNameOf_(stu) + ' (' + x.regNumber + ')' : ' for ' + x.regNumber) + ' was due on ' + String(x.dueDate).slice(0, 10) + ' and has not yet been received.'
          : 'This is a friendly reminder that your assessment as ' + x.type + ' examiner' + (stu ? ' for ' + fullNameOf_(stu) + ' (' + x.regNumber + ')' : ' for ' + x.regNumber) + ' is due on ' + String(x.dueDate).slice(0, 10) + (left === 0 ? ' (today)' : ' (in ' + left + ' day(s))') + '.') +
          '\n\nPlease sign in to the postgraduate portal' + (x.examLogin ? ' with your examiner login ID (' + x.examLogin + ')' : '') + ', complete the assessment form and submit your report. If you cannot complete it, please tell the PG Coordinator as soon as possible.\n\nThank you.' });
      updateRow_('Examiners', x.id, { lastRemindedAt: nowIso_() }); sent++;
    } catch (e) { Logger.log('examiner reminder ' + x.regNumber + ': ' + e); }
  });
  if (overdueList.length && Utilities.formatDate(new Date(), tz, 'u') === '1') {
    noteOversight_('Overdue examiner assessments (' + overdueList.length + ')',
      overdueList.length + ' examiner assessment(s) are overdue. See Overview & Reports \u2192 Examiner & Defence Summary.');
  }
  Logger.log('Examiner reminders sent: ' + sent + '; overdue: ' + overdueList.length);
}
/** Weekly (Monday): each supervisor receives one message listing their students with no progress for 90+ days. */
function sendStalledSupervisorDigest() {
  var perStaff = {}, t0 = Date.now();
  readTable_('Students').forEach(function (stu) {
    if (!isStalled_(stu)) return;
    var u = userByRegExact_(stu.regNumber); if (!u || String(u.status) !== 'Approved' || !toBool_(u.active)) return;
    supervisorIdsFor_(stu).forEach(function (sid) { (perStaff[sid] = perStaff[sid] || []).push('- ' + fullNameOf_(stu) + ' (' + stu.regNumber + '), stage ' + stu.currentStage + ', no progress for about ' + daysSince_(stu.updatedAt || stu.createdAt) + ' days'); });
  });
  Object.keys(perStaff).forEach(function (sid) {
    if (Date.now() - t0 > 240000) return;
    var st = findById_('Staff', sid), su = staffUserFor_(sid);
    if (su) addNote_(su.regNumber, perStaff[sid].length + ' of your students have had no progress for 90+ days.');
    if (st && EMAIL_RE.test(String(st.email || ''))) { try { sendPortalMail_({ to: st.email, subject: 'Students with no recent progress (' + perStaff[sid].length + ')', body: 'Dear ' + st.fullName + ',\n\nThese students you supervise have had no recorded progress for 90 days or more:\n\n' + perStaff[sid].join('\n') + '\n\nPlease arrange a meeting, or log the progress in the portal (My Students).' }); } catch (e) { Logger.log('stalled digest: ' + e); } }
  });
}

/** Daily bell note to the PG Coordinator and HoD: submissions waiting too long for review, plus seminars in the
 *  next 7 days. Silent when there is nothing to report. No email is sent to either role. */
function sendCoordinatorReminders() {
  var subs = readTable_('Submissions').filter(overdue_);
  var today = nowIso_().slice(0, 10);
  var soon = Utilities.formatDate(new Date(Date.now() + 7 * 864e5), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var sems = seminarList_(true).filter(function (s) { return String(s.date) >= today && String(s.date) <= soon; });
  if (!subs.length && !sems.length) return;
  var body = 'Postgraduate review reminders\n\n';
  body += 'Overdue submissions (' + subs.length + '):\n' + (subs.slice(0, 40).map(function (s) {
    return '- ' + s.type + ' \u2014 ' + s.regNumber + ' (' + daysSince_(s.updatedAt || s.createdAt) + ' days waiting' + (s.assignedTo ? ', assigned to ' + s.assignedTo : '') + ')';
  }).join('\n') || '- none') + '\n\n';
  body += 'Seminars in the next 7 days (' + sems.length + '):\n' + (sems.map(function (s) {
    return '- ' + s.date + ' ' + s.title + (s.venue ? ' at ' + s.venue : '') + (s.presenters ? ' \u2014 ' + s.presenters : '');
  }).join('\n') || '- none') + '\n\nOpen the portal to review the submissions or to publish the seminar details.';
  noteOversight_('Overdue reviews and upcoming seminars (' + subs.length + ' overdue, ' + sems.length + ' seminar(s))',
    body.replace(/\s+/g, ' ').trim().slice(0, 280));
}

/* ---- numbers shown on the menu tabs ---- */
function api_getNavCounts(token) {
  var user = requireUser_(token), c = {}, subs = readTable_('Submissions');
  var open = function (st) { return st === 'Submitted' || st === 'Under Review'; };
  if (user.role === 'Student') {
    c.inbox = readTable_('Inquiries').filter(function (q) { return String(q.regNumber) === String(user.regNumber) && inquiryUnreadForStudent_(q); }).length;
    c.submissions = subs.filter(function (x) { return String(x.regNumber) === String(user.regNumber) && ['Rejected', 'Changes Requested'].indexOf(String(x.status)) > -1; }).length;
  } else if (user.role === 'PG_Coordinator' || user.role === 'HoD') {
    var reqs = readTable_('Requests').filter(function (r) { return r.status === 'Pending'; });
    c.inbox = readTable_('Inquiries').filter(function (q) { return q.status === 'Open'; }).length;
    c.hod = reqs.filter(function (r) { return r.type !== 'Stage change' && r.type !== 'Title change'; }).length + readTable_('Examiners').filter(function (x) { return x.status === 'Proposed'; }).length * (user.role === 'HoD' ? 1 : 0);
    if (user.role === 'PG_Coordinator') {
      c.coordinator = readTable_('Users').filter(function (u) { return u.role === 'Student' && String(u.status) === 'Pending'; }).length +
        reqs.filter(function (r) { return r.type === 'Stage change' || r.type === 'Title change'; }).length +
        readTable_('Students').filter(function (x) { return String(x.thesisTitle || '').trim() && String(x.titleStatus) === 'Pending'; }).length;
      c.inspector = subs.filter(function (x) { return open(String(x.status)); }).length;
    }
  } else if (user.role === 'Submission_Inspector') {
    c.inspector = subs.filter(function (x) { return open(String(x.status)) && (!x.assignedTo || [String(user.regNumber), String(user.id)].indexOf(String(x.assignedTo)) > -1); }).length;
  } else if (user.role === 'Examiner') {
    c.examiner = readTable_('Examiners').filter(function (x) { return String(x.examLogin) === String(user.regNumber) && String(x.status) === 'Assigned'; }).length;
  }
  if (canSupervise_(user)) {
    var mine = readTable_('Students').filter(function (x) { return supOf_(user, x); }), rm = {};
    mine.forEach(function (x) { rm[x.regNumber] = 1; });
    c.staffdash = mine.filter(isStalled_).length + subs.filter(function (x) {
      return rm[x.regNumber] && String(x.status) !== 'Draft' && (['Rejected', 'Changes Requested'].indexOf(String(x.status)) > -1 || (open(String(x.status)) && needsEndorsement_(x) && !String(x.endorsedBy || '').trim()));
    }).length;
  }
  return c;
}

/* ---- S3: one round trip per view ----
   The browser used to open a dashboard with 3-7 separate google.script.run calls (view data, recipients, faculty list, nav counts,
   notifications, templates). api_bootstrap runs the same api_ functions inside ONE call and returns them together, so the phone pays
   the fixed per-call overhead once. Every part still goes through its own api_ function, so each keeps its own role check;
   the secondary parts are best-effort and can never make the main data fail. */
var BOOT_TPL_ROLES_ = ['Staff', 'PG_Coordinator', 'HoD', 'Submission_Inspector'];
var BOOT_MSG_ROLES_ = SUPERVISOR_ROLES_;
function bootPart_(fn, fallback) { try { return fn(); } catch (e) { Logger.log('bootstrap part: ' + e); return fallback; } }
var BOOT_VIEWS_ = {
  dashboard:   function (t, d) { d.dashboard = api_getStudentDashboard(t); },
  submissions: function (t, d) { d.submissions = api_listSubmissions(t); },
  coordinator: function (t, d, u, defer) { d.coordinator = api_getCoordinatorDashboard(t); d.facdep = bootPart_(readFacDep_, null); if (!defer) d.recipients = bootRecipients_(t, u); },
  hod:         function (t, d, u, defer) {
    d.hod = api_getHoDStats(t);
    if (defer) return;
    d.recipients = bootRecipients_(t, u);
    d.pipeline = bootPart_(function () { return api_getPipeline(t); }, []);
    d.examQueue = bootPart_(function () { return api_listExaminerQueue(t); }, { internal: [], external: [] });
    d.examNotice = bootPart_(function () { return api_listExamNoticeCandidates(t); }, { groups: [] });
  },
  examiner:    function (t, d) { d.examiner = api_getExaminerDashboard(t); },
  inbox:       function (t, d) { d.inq = api_listInquiries(t); },
  superadmin:  function (t, d) { d.impUsers = api_listImpersonatable(t); },
  audit:       function (t, d) { d.audit = api_getAuditLog(t); },
  staffdash:   function (t, d, u, defer) { d.staff = api_getStaffDashboard(t); if (!defer) d.recipients = bootRecipients_(t, u); },
  inspector:   function (t, d) { d.inspector = api_listSubmissions(t); d.annc = bootPart_(function () { return api_getMyAnnouncements(t); }, []); },
  calendar:    function (t, d) { d.calendar = api_getProgrammeCalendar(t); }
};
/* P5: parts that are not needed for the first paint. A client that passes have.defer gets only the main data from api_bootstrap
   (response.deferred = true) and then calls api_bootstrapExtras, which returns these parts plus the side data (menu counts,
   notifications, templates). The two calls run in parallel, so the page no longer waits for them. */
var BOOT_EXTRAS_ = {
  coordinator: function (t, d, u) { d.recipients = bootRecipients_(t, u); },
  hod:         function (t, d, u) {
    d.recipients = bootRecipients_(t, u);
    d.pipeline = bootPart_(function () { return api_getPipeline(t); }, []);
    d.examQueue = bootPart_(function () { return api_listExaminerQueue(t); }, { internal: [], external: [] });
    d.examNotice = bootPart_(function () { return api_listExamNoticeCandidates(t); }, { groups: [] });
  },
  staffdash:   function (t, d, u) { d.recipients = bootRecipients_(t, u); }
};
function bootRecipients_(token, user) {
  if (BOOT_MSG_ROLES_.indexOf(user.role) === -1) return [];
  return bootPart_(function () { return api_listMessageRecipients(token); }, []);
}
function bootSide_(token, user, have) {
  var side = {};
  if (user.role !== 'SuperAdmin') side.navCounts = bootPart_(function () { return api_getNavCounts(token); }, null);
  side.notes = bootPart_(function () { return api_getNotifications(token); }, null);
  if (!have.templates && BOOT_TPL_ROLES_.indexOf(user.role) !== -1) side.templates = bootPart_(function () { return api_listTemplates(token); }, null);
  return side;
}
/** view: a client view key; have: { facdep, templates } flags for static lists the browser already holds; have.defer = send only the main data. */
function api_bootstrap(token, view, have) {
  var user = requireUser_(token), v = String(view || '');
  have = have || {};
  if (!Object.prototype.hasOwnProperty.call(BOOT_VIEWS_, v)) throw new Error('Unknown view.');
  var data = {}, defer = have.defer === true;
  BOOT_VIEWS_[v](token, data, user, defer);     // the main data: a failure here (permission, expired session) is the caller's error
  if (have.facdep) delete data.facdep;
  if (defer) return { view: v, data: data, side: {}, deferred: true };
  return { view: v, data: data, side: bootSide_(token, user, have) };
}
/** The parts api_bootstrap leaves out when have.defer is set. Every part still goes through its own api_ function and role check. */
function api_bootstrapExtras(token, view, have) {
  var user = requireUser_(token), v = String(view || '');
  have = have || {};
  if (!Object.prototype.hasOwnProperty.call(BOOT_VIEWS_, v)) throw new Error('Unknown view.');
  var data = {};
  if (Object.prototype.hasOwnProperty.call(BOOT_EXTRAS_, v)) bootPart_(function () { BOOT_EXTRAS_[v](token, data, user); }, null);
  return { view: v, data: data, side: bootSide_(token, user, have) };
}

/* ---- scheduled housekeeping: keep the big log sheets small ---- */
/** Moves AuditLog rows older than 24 months to AuditLog_Archive and deletes read notifications older than 90 days. */
function archiveOldRecords() {
  return withScriptLock_(function () {
    var ss = getSpreadsheet_(), out = { audit: 0, notes: 0 };
    var cut = function (days) { return Utilities.formatDate(new Date(Date.now() - days * 864e5), Session.getScriptTimeZone(), 'yyyy-MM-dd'); };
    var audit = ss.getSheetByName('AuditLog');
    if (audit && audit.getLastRow() > 1) {
      var vals = audit.getDataRange().getValues(), head = vals[0], ai = head.indexOf('at'), c = cut(730), keep = [head], old = [];
      vals.slice(1).forEach(function (r) { (String(r[ai]).slice(0, 10) < c ? old : keep).push(r); });
      if (old.length) {
        var arch = ss.getSheetByName('AuditLog_Archive') || ss.insertSheet('AuditLog_Archive');
        if (arch.getLastRow() === 0) arch.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
        arch.getRange(arch.getLastRow() + 1, 1, old.length, head.length).setValues(old);
        audit.clearContents(); audit.getRange(1, 1, keep.length, head.length).setValues(keep);
        invalidateTable_('AuditLog'); out.audit = old.length;
      }
    }
    var notes = ss.getSheetByName('Notifications');
    if (notes && notes.getLastRow() > 1) {
      var nv = notes.getDataRange().getValues(), nh = nv[0], ci = nh.indexOf('createdAt'), ri = nh.indexOf('read'), nc = cut(90), nk = [nh];
      nv.slice(1).forEach(function (r) { var read = r[ri] === true || String(r[ri]).toLowerCase() === 'true'; if (!(read && String(r[ci]).slice(0, 10) < nc)) nk.push(r); else out.notes++; });
      if (out.notes) { notes.clearContents(); notes.getRange(1, 1, nk.length, nh.length).setValues(nk); invalidateTable_('Notifications'); }
    }
    return out;
  }, 60000);
}

/** RUN ONCE from the editor (or from the spreadsheet menu): installs every scheduled job exactly once; safe to run again. */
var PORTAL_TRIGGERS = [
  { fn: 'sendDeadlineReminders', every: 'day', hour: 8 }, { fn: 'sendSupervisorReminders', every: 'day', hour: 9 }, { fn: 'sendStalledNudges', every: 'day', hour: 10 }, { fn: 'sendSupervisionReminders', every: 'day', hour: 11 }, { fn: 'syncStaffEmails', every: 'day', hour: 6 },
  { fn: 'sendCoordinatorReminders', every: 'day', hour: 12 },
  { fn: 'sendExaminerReminders', every: 'day', hour: 13 }, { fn: 'sendStalledSupervisorDigest', every: 'week', day: 'MONDAY', hour: 9 },
  { fn: 'sendDailyDigest', every: 'day', hour: 17 }, { fn: 'sendWeeklyDigest', every: 'week', day: 'MONDAY', hour: 7 }, { fn: 'sendTimeLimitAlerts', every: 'week', day: 'MONDAY', hour: 8 },
  { fn: 'autoBackup', every: 'day', hour: 2 }, { fn: 'archiveOldRecords', every: 'month', hour: 3 }, { fn: 'checkPendingSubmissions', every: 'minutes', n: 10 }
];
function installAllTriggers() {
  try { ensureSettings_(); } catch (e) { Logger.log('ensureSettings_: ' + e); }
  var have = {};
  ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = true; });
  var added = [];
  PORTAL_TRIGGERS.forEach(function (j) {
    if (have[j.fn]) return;
    var b = ScriptApp.newTrigger(j.fn).timeBased();
    if (j.every === 'day') b.everyDays(1).atHour(j.hour);
    else if (j.every === 'week') b.onWeekDay(ScriptApp.WeekDay[j.day]).atHour(j.hour);
    else if (j.every === 'month') b.onMonthDay(1).atHour(j.hour);
    else b.everyMinutes(j.n);
    b.create(); added.push(j.fn);
  });
  Logger.log('Triggers added: ' + (added.join(', ') || 'none (all were already installed)'));
  return added;
}
/** RUN ONCE after changing the schedule (e.g. the backup moved from weekly to nightly): deletes the portal's own
 *  triggers and installs the current list again. installAllTriggers alone cannot change an existing time. */
function reinstallAllTriggers() {
  var names = PORTAL_TRIGGERS.map(function (j) { return j.fn; });
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (names.indexOf(t.getHandlerFunction()) !== -1) { ScriptApp.deleteTrigger(t); removed++; }
  });
  var added = installAllTriggers();
  Logger.log('reinstallAllTriggers: removed ' + removed + ', added ' + added.length + '.');
  return { removed: removed, added: added };
}

/* =========================== 16. WEB ENTRY =========================== */

/* =========================== 16. FILE ACCESS, IN-PORTAL READER & FORMAT CHECK =========================== */

var DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
var COMPLIANCE_TYPES = ['Research Proposal', 'Progress Report', 'Final Thesis/Dissertation', 'Final Correction'];
var REQ_MARGIN_CM = { left: 4.0, right: 2.5, top: 2.5, bottom: 2.5 };
var MARGIN_TOL_CM = 0.1;

/* ---- Drive ids and sharing ---- */
/** Only real Google Drive / Docs file URLs count. A bare id or a look-alike host is rejected everywhere. */
function parseDriveFileId_(url) {
  var u = String(url || '').trim();
  if (!/^https:\/\/(drive|docs)\.google\.com\//i.test(u)) return '';
  var m = /\/d\/([\w-]{15,})|[?&]id=([\w-]{15,})/.exec(u);
  return m ? (m[1] || m[2]) : '';
}
function fileIdsFromUrls_(urls) {
  var out = [], seen = {};
  String(urls || '').split(/[\s,]+/).forEach(function (u) {
    var id = parseDriveFileId_(u);
    if (id && !seen[id]) { seen[id] = 1; out.push(id); }
  });
  return out;
}
function driveApi_(method, path, body) {
  var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/' + path, opt), txt = r.getContentText(), j = null;
  try { j = JSON.parse(txt); } catch (e) {}
  return { code: r.getResponseCode(), json: j, text: txt };
}
/** role: 'writer' | 'commenter' | 'reader'. Uses the Drive API so no "shared with you" e-mail is sent;
 *  falls back to DriveApp (which does send one) for addresses that are not Google accounts. */
function grantFileRole_(fileId, email, role) {
  email = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return false;
  var r = { code: 0, text: '' };
  try { r = driveApi_('post', 'files/' + fileId + '/permissions?sendNotificationEmail=false&supportsAllDrives=true', { type: 'user', role: role, emailAddress: email }); }
  catch (e) { Logger.log('grantFileRole_ Drive API unavailable for ' + fileId + ': ' + e); }   // e.g. missing script.external_request scope: fall back to DriveApp below
  if (r.code === 200) return true;
  if (r.code === 403 || r.code === 404) { Logger.log('grantFileRole_ ' + fileId + ': ' + r.code + ' (portal cannot change sharing on this file)'); return false; }
  try {
    var f = DriveApp.getFileById(fileId);
    if (role === 'writer') f.addEditor(email); else if (role === 'commenter') f.addCommenter(email); else f.addViewer(email);
    return true;
  } catch (e) { Logger.log('grantFileRole_ ' + fileId + ' ' + email + ': ' + r.code + ' ' + String(r.text).slice(0, 140) + ' / ' + e); return false; }
}
function revokeFileEmails_(fileId, emails) {
  var want = {}; (emails || []).forEach(function (e) { want[String(e).toLowerCase()] = 1; });
  if (!Object.keys(want).length) return;
  var r = { code: 0, json: null };
  try { r = driveApi_('get', 'files/' + fileId + '/permissions?fields=permissions(id,emailAddress,role)&supportsAllDrives=true'); }
  catch (e) { Logger.log('revokeFileEmails_ Drive API unavailable for ' + fileId + ': ' + e); return; }
  if (r.code !== 200 || !r.json) return;
  (r.json.permissions || []).forEach(function (p) {
    if (p.role !== 'owner' && p.emailAddress && want[String(p.emailAddress).toLowerCase()]) driveApi_('delete', 'files/' + fileId + '/permissions/' + p.id + '?supportsAllDrives=true');
  });
}
function supervisorEmails_(staffIds) {
  var out = [];
  staffIds.forEach(function (id) {
    if (!id) return;
    var st = findById_('Staff', id); if (st && st.email) out.push(String(st.email).trim().toLowerCase());
    var u = userByRegExact_(id); if (u && u.email) out.push(String(u.email).trim().toLowerCase());
  });
  return out.filter(function (e, i) { return EMAIL_RE.test(e) && out.indexOf(e) === i; });
}
/** Who may touch a student's files in Drive: Main + Co-Supervisor and PG Coordinator(s) edit, other Inspectors comment, HoD reads.
 *  An Inspector assigned as a supervisor edits their own student's files like any other supervisor.
 *  Restricted files: the progress-presentation PPTX goes ONLY to the student, Coordinator(s), HoD and Inspector(s);
 *  receipt / proof-of-payment files go ONLY to the student, the Coordinator(s) and the HoD. */
function accessPlanFor_(reg, type) {
  var restricted = isRestrictedType_(type), plan = {}, rank = { reader: 1, commenter: 2, writer: 3 };
  var viewers = viewersForSubmissionType_(type), may = function (role) { return viewers.indexOf(role) !== -1; };
  var add = function (email, role) { email = String(email || '').trim().toLowerCase(); if (EMAIL_RE.test(email) && (!plan[email] || rank[role] > rank[plan[email]])) plan[email] = role; };
  var stu = studentByReg_(reg);
  if (stu && !restricted && may('Staff')) supervisorEmails_(supervisorIdsFor_(stu)).forEach(function (e) { add(e, 'writer'); });
  if (stu && may('Student')) add(stu.email, 'reader');   // every upload is private, so the owner is granted explicitly
  readTable_('Users').forEach(function (u) {
    if (!toBool_(u.active) || String(u.status) !== 'Approved' || !may(u.role)) return;
    if (u.role === 'PG_Coordinator') add(u.email, restricted ? 'commenter' : 'writer');   // commenter = view + download, no edit
    else if (u.role === 'Submission_Inspector') add(u.email, (!restricted && stu && supOf_(u, stu)) ? 'writer' : 'commenter');
    else if (u.role === 'HoD') add(u.email, 'reader');
  });
  return plan;
}
function shareSubmissionFiles_(sub) {
  var ids = fileIdsFromUrls_(sub.driveFileUrls), plan = accessPlanFor_(sub.regNumber, sub.type), n = 0;
  ids.forEach(function (id) { Object.keys(plan).forEach(function (em) { if (grantFileRole_(id, em, plan[em])) n++; }); });
  return n;
}
function syncStudentFileAccess_(reg, oldEmails) {
  filterWhere_('Submissions', function (x) { return String(x.regNumber) === String(reg); }).forEach(function (sub) {
    var plan = accessPlanFor_(reg, sub.type), revoke = (oldEmails || []).filter(function (e) { return !plan[e]; });
    fileIdsFromUrls_(sub.driveFileUrls).forEach(function (id) {
      Object.keys(plan).forEach(function (em) { grantFileRole_(id, em, plan[em]); });
      revokeFileEmails_(id, revoke);
    });
  });
}
/** RUN ONCE from the Apps Script editor to give the right people access to EXISTING submissions (re-run if it stops at the time limit). */
function syncAllSubmissionAccess() {
  var t0 = Date.now(), done = 0, left = 0;
  readTable_('Submissions').forEach(function (sub) {
    if (Date.now() - t0 > 300000) { left++; return; }
    try { shareSubmissionFiles_(sub); done++; } catch (e) { Logger.log('sync ' + sub.id + ': ' + e); }
  });
  Logger.log('syncAllSubmissionAccess: ' + done + ' submissions synced, ' + left + ' left (run again if > 0).');
}

/** RUN ONCE from the Apps Script editor after deploying: makes EXISTING submission files private in Drive
 *  (no more "anyone with the link"), then re-grants only the named people (student, supervisors, Coordinator(s), Inspector(s), HoD) and the
 *  examiner(s) currently assigned to that very document. Any other examiner is removed. Re-run if it stops at the time limit. */
function lockdownPrivateFiles() {
  var t0 = Date.now(), done = 0, left = 0;
  var exRows = readTable_('Examiners').filter(examinerAccessActive_);
  var allExaminerEmails = readTable_('Users').filter(function (u) { return u.role === 'Examiner'; }).map(function (u) { return String(u.email || '').toLowerCase(); }).filter(Boolean);
  readTable_('Submissions').filter(function (s) { return !isRestrictedType_(s.type); }).forEach(function (sub) {
    if (Date.now() - t0 > 300000) { left++; return; }
    try {
      var allowed = [];
      exRows.forEach(function (x) { if (examinerDocSubs_(x).some(function (s) { return String(s.id) === String(sub.id); })) allowed.push(String(x.email || '').toLowerCase()); });
      var drop = allExaminerEmails.filter(function (e) { return allowed.indexOf(e) === -1; }), plan = accessPlanFor_(sub.regNumber, sub.type);
      fileIdsFromUrls_(sub.driveFileUrls).forEach(function (id) {
        lockFile_(DriveApp.getFileById(id));
        revokeFileEmails_(id, drop);
        Object.keys(plan).forEach(function (em) { grantFileRole_(id, em, plan[em]); });
        allowed.forEach(function (em) { grantFileRole_(id, em, 'reader'); });
      });
      done++;
    } catch (e) { Logger.log('lockdownPrivateFiles ' + sub.id + ': ' + e); }
  });
  Logger.log('lockdownPrivateFiles: ' + done + ' submission(s) locked, ' + left + ' left (run again if > 0).');
}

/** PUBLIC-FILE AUDIT. Lists every file in the portal's Drive folders that is still shared with
 *  "anyone with the link", and — only when you ask — removes that sharing.
 *    auditPublicFiles()        -> report only (no change)
 *    auditPublicFiles(false)   -> make every hit private
 *  Run syncAllSubmissionAccess() afterwards so the right people keep access. Photos, theses,
 *  admission letters and attachments are then served by the portal itself (api_getPhotos /
 *  api_getSubmissionFiles / api_getFileAccess). */
function auditPublicFiles(dryRun) {
  if (dryRun === undefined) dryRun = true;
  var root = DriveApp.getFolderById(getSetting_('PASSPORT_FOLDER_ID', DEFAULT_PASSPORT_FOLDER_ID));
  var folders = [root], t0 = Date.now(), out = [];
  ['Submissions', 'Admission Letters', 'Attachments'].forEach(function (n) {
    var it = root.getFoldersByName(n); if (it.hasNext()) folders.push(it.next());
  });
  DRIVE_FOLDER_PLAN_.forEach(function (item) {   // every per-upload folder recorded in Config (passports, each journey document ...)
    try {
      var fid = getSetting_('FOLDER_' + item.key, ''); if (!fid) return;
      var fo = DriveApp.getFolderById(fid);
      if (folders.every(function (x) { return x.getId() !== fo.getId(); })) folders.push(fo);
    } catch (e) { Logger.log('auditPublicFiles folder ' + item.key + ': ' + e); }
  });
  folders.forEach(function (folder) {
    var files = folder.getFiles();
    while (files.hasNext() && Date.now() - t0 < 240000) {
      var f = files.next(), access = '';
      try { access = String(f.getSharingAccess()); } catch (e) { continue; }
      if (access !== 'ANYONE_WITH_LINK' && access !== 'ANYONE') continue;
      var row = { id: f.getId(), name: f.getName(), folder: folder.getName(), access: access };
      if (!dryRun) {
        try { f.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); row.locked = true; }
        catch (e) { row.error = String((e && e.message) || e); }
      }
      out.push(row);
    }
  });
  Logger.log('auditPublicFiles' + (dryRun ? ' (dry run)' : '') + ': ' + out.length + ' public file(s).' +
    (dryRun ? ' Run auditPublicFiles(false), then syncAllSubmissionAccess().' : ' Now run syncAllSubmissionAccess() so named people keep access.'));
  return { dryRun: !!dryRun, count: out.length, files: out };
}

/* ---- who can open what ---- */
/** The catalogue's viewers array is authoritative for live document types; legacy rows keep the old policy. */
function defaultViewersForType_(type) {
  if (isRestrictedType_(type)) return ['Student'].concat(restrictedViewersFor_(type));
  if (EXAMINER_DOC_TYPES.indexOf(String(type)) !== -1) return ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Submission_Inspector', 'Examiner'];
  return ['Student', 'PG_Coordinator', 'HoD', 'Staff', 'Submission_Inspector'];
}
function viewersForSubmissionType_(type) {
  var doc = documentByType_(type);
  return doc && doc.viewers ? doc.viewers.slice() : defaultViewersForType_(type);
}
function canSeeSubmission_(user, sub) {
  if (String(sub.status) === 'Draft') return user.role === 'Student' && String(sub.regNumber) === String(user.regNumber);
  var viewers = viewersForSubmissionType_(sub.type);
  // An assigned supervisor keeps access to their own student's documents even when their administrative
  // role (e.g. Submission Inspector) is not in that document type's viewer list. Restricted files stay
  // with the named reviewers only.
  if (!isRestrictedType_(sub.type) && assignedSupervisor_(user)) {
    var own = studentByReg_(sub.regNumber);
    if (own && supOf_(user, own)) return true;
  }
  if (user.role !== 'SuperAdmin' && viewers.indexOf(user.role) === -1) return false;
  if (user.role === 'Student') return String(sub.regNumber) === String(user.regNumber);
  if (user.role === 'Examiner') return examinerMaySee_(user, sub);
  if (assignedSupervisor_(user)) { var stu = studentByReg_(sub.regNumber); return !!stu && supOf_(user, stu); }
  return true;
}
function canEditSubmission_(user, sub) {
  if (isRestrictedType_(sub.type)) return false;   // view / comment / download only
  if (user.role === 'PG_Coordinator') return true;
  if (!assignedSupervisor_(user)) return false;
  var stu = studentByReg_(sub.regNumber);
  return !!stu && supOf_(user, stu);
}

/** Details + read/edit/download links for every file of a submission, after an access check.
 *  Also makes sure the person opening it really has the matching permission in Drive. */
function api_getSubmissionFiles(token, subId) {
  var user = requireUser_(token), sub = findById_('Submissions', subId);
  if (!sub) throw new Error('Submission not found.');
  if (!canSeeSubmission_(user, sub)) throw new Error('You cannot open this submission.');
  var canEdit = canEditSubmission_(user, sub), ids = fileIdsFromUrls_(sub.driveFileUrls), files = [], cache = CacheService.getScriptCache();
  var restr = isRestrictedType_(sub.type), myRole = canEdit ? 'writer' : ((user.role === 'Submission_Inspector' || (user.role === 'PG_Coordinator' && restr)) ? 'commenter' : ((user.role === 'HoD' || user.role === 'Examiner' || user.role === 'Student') ? 'reader' : ''));
  ids.forEach(function (id) {
    var o = { id: id, name: 'File', mime: '', size: 0, error: '', canEdit: false, edit: '',
      preview: 'https://drive.google.com/file/d/' + id + '/preview', open: 'https://drive.google.com/file/d/' + id + '/view',
      download: 'https://drive.google.com/uc?export=download&id=' + id };
    try {
      var f = DriveApp.getFileById(id); o.name = f.getName(); o.mime = f.getMimeType(); o.size = f.getSize();
      if (canEdit && (o.mime === DOCX_MIME || o.mime === 'application/msword' || o.mime === 'application/vnd.google-apps.document')) { o.canEdit = true; o.edit = 'https://docs.google.com/document/d/' + id + '/edit'; }
    } catch (e) { o.error = 'File details unavailable (it may not be shared with the portal).'; }
    if (myRole && user.email) {
      var ck = 'acc_' + id + '_' + String(user.email).toLowerCase();
      if (!cache.get(ck)) { try { if (grantFileRole_(id, user.email, myRole)) cache.put(ck, '1', 21600); } catch (e2) {} }
    }
    files.push(o);
  });
  var stu = studentByReg_(sub.regNumber);
  return { id: sub.id, type: sub.type, regNumber: sub.regNumber, studentName: stu ? fullNameOf_(stu) : '', files: files, compliance: (user.role === 'Student' || user.role === 'Examiner') ? null : parseCompliance_(sub.compliance) };
}

/* ---- one API for every private upload ----
 * Every file the portal stores in Drive (submission, passport, admission letter, message and
 * inquiry attachment) is private. The browser never opens a Drive link directly: it asks this
 * API, which finds the row that owns the file, applies that section's access rule, grants the
 * viewer the matching Drive role and returns the link. */
function submissionForFile_(id) {
  var want = String(id);
  return findWhere_('Submissions', function (s) { return fileIdsFromUrls_(s.driveFileUrls).indexOf(want) > -1; });
}
/** The text of a message / inquiry thread embeds the attachment's Drive URL. */
function textMentionsFile_(text, id) {
  var t = String(text || '');
  return t.indexOf('/d/' + id) > -1 || t.indexOf('id=' + id) > -1;
}
function api_getFileAccess(token, fileId) {
  var user = requireUser_(token), id = String(fileId || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (id.length < 10) throw new Error('File not found.');
  var role = 'reader', ok = false;
  var sub = submissionForFile_(id);
  if (sub) {
    if (!canSeeSubmission_(user, sub)) throw new Error('You cannot open this file.');
    if (canEditSubmission_(user, sub) && !isRestrictedType_(sub.type)) role = 'writer';
    ok = true;
  }
  if (!ok) {
    var st = findWhere_('Students', function (x) { return String(x.passportFileId) === id; });
    if (st) {
      var may = user.role === 'Student' ? String(st.regNumber) === String(user.regNumber)
        : assignedSupervisor_(user) ? supOf_(user, st) : ['PG_Coordinator', 'HoD', 'SuperAdmin'].indexOf(user.role) > -1;
      if (!may) throw new Error('You cannot open this file.');
      ok = true;
    }
  }
  if (!ok) {
    var ad = findWhere_('Students', function (x) { return textMentionsFile_(x.admissionLetterUrl, id); });
    if (ad) {
      var mayAd = user.role === 'Student' ? String(ad.regNumber) === String(user.regNumber) : ['PG_Coordinator', 'HoD', 'SuperAdmin'].indexOf(user.role) > -1;
      if (!mayAd) throw new Error('You cannot open this file.');
      ok = true;
    }
  }
  if (!ok) {
    var exReport = findWhere_('Examiners', function (x) { return fileIdsFromUrls_(x.reportUrl).indexOf(id) > -1; });
    if (exReport) {
      var owner = String(exReport.examLogin) === String(user.regNumber) && (['Declined', 'Revoked'].indexOf(String(exReport.status)) === -1 || examinerAccessActive_(exReport));
      var stuEx = studentByReg_(exReport.regNumber);
      var mayReport = owner || ['PG_Coordinator', 'HoD', 'Submission_Inspector', 'SuperAdmin'].indexOf(user.role) > -1 ||
        (user.role === 'Staff' && stuEx && supOf_(user, stuEx)) ||
        (user.role === 'Student' && stuEx && String(stuEx.regNumber) === String(user.regNumber) && String(exReport.status) === 'Scored');
      if (!mayReport) throw new Error('You cannot open this file.');
      ok = true;
    }
  }
  if (!ok && downloadForFileId_(id)) ok = true;   // official templates are available to every signed-in portal user
  // Last, because a thread's text is written by the requester: anyone could paste a file ID into their own inquiry or message.
  // Passports, admission letters and examiner reports are therefore decided above, before this text can matter.
  if (!ok) {
    var q = findWhere_('Inquiries', function (x) { return textMentionsFile_(x.thread, id); });
    if (q) { inquiryFor_(user, q.id); ok = true; }   // throws when the ticket is not yours to read
  }
  if (!ok) {
    var m = findWhere_('Messages', function (x) { return textMentionsFile_(x.text, id); });
    if (m) { threadStudent_(user, m.regNumber); ok = true; }
  }
  if (!ok) throw new Error('File not found.');
  var file = null;
  try { file = DriveApp.getFileById(id); }
  catch (e) { Logger.log('api_getFileAccess getFileById ' + id + ': ' + e); }
  if (user.email) grantFileRole_(id, user.email, role);
  if (file) return { url: file.getUrl(), id: id, name: file.getName() };
  /* DriveApp cannot read it (scope or access): try the same Drive API call used for sharing. */
  var meta = null;
  try { meta = driveApi_('get', 'files/' + id + '?fields=id,name,webViewLink&supportsAllDrives=true'); }
  catch (e2) { Logger.log('api_getFileAccess metadata ' + id + ': ' + e2); }
  if (meta && meta.code === 200 && meta.json) return { url: meta.json.webViewLink || ('https://drive.google.com/file/d/' + id + '/view'), id: id, name: meta.json.name || 'File' };
  throw new Error('This file is not available right now. The portal could not read it from Drive; please try again later or contact the PG Coordinator.');
}

/* ---- format & citation check (Word files) ---- */
function parseCompliance_(v) { try { var o = JSON.parse(String(v || '')); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } }
function unescapeXml_(t) { return String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); }
function docxParagraphs_(xml) {
  var out = [], re = /<w:p[ >][\s\S]*?<\/w:p>/g, m;
  while ((m = re.exec(xml))) {
    var t = '', tr = /<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g, x;
    while ((x = tr.exec(m[0]))) t += x[1] !== undefined ? unescapeXml_(x[1]) : ' ';
    out.push(t.replace(/\s+/g, ' ').trim());
  }
  return out;
}
function docxMargins_(xml) {
  var res = [], re = /<w:sectPr[\s>][\s\S]*?<\/w:sectPr>/g, m, n = 0;
  while ((m = re.exec(xml))) {
    n++;
    var pm = /<w:pgMar\b[^>]*>/.exec(m[0]), o = { section: n, defaulted: !pm };
    ['top', 'right', 'bottom', 'left', 'gutter'].forEach(function (k) {
      var a = pm && new RegExp('w:' + k + '="(-?\\d+)"').exec(pm[0]);
      o[k] = a ? Math.abs(parseInt(a[1], 10)) / 566.929 : (k === 'gutter' ? 0 : 2.54);   // Word default is 1 inch
    });
    res.push(o);
  }
  return res;
}
function marginIssues_(sections) {
  var issues = [];
  if (!sections.length) return [{ severity: 'medium', message: 'Page margins could not be read from this document.' }];
  var groups = {}, order = [];
  sections.forEach(function (sc) {
    var bad = [];
    ['left', 'right', 'top', 'bottom'].forEach(function (k) { if (Math.abs(sc[k] - REQ_MARGIN_CM[k]) > MARGIN_TOL_CM) bad.push(k + ' ' + sc[k].toFixed(2) + ' cm (needs ' + REQ_MARGIN_CM[k].toFixed(1) + ')'); });
    if (sc.gutter > MARGIN_TOL_CM) bad.push('binding gutter ' + sc.gutter.toFixed(2) + ' cm added on top of the left margin');
    if (!bad.length) return;
    var key = bad.join('; ');
    if (!groups[key]) { groups[key] = []; order.push(key); }
    groups[key].push(sc.section);
  });
  order.forEach(function (key) {
    var secs = groups[key];
    issues.push({ severity: 'high', message: 'Incorrect margins: ' + (sections.length > 1 ? (secs.length > 1 ? 'sections ' : 'section ') + secs.join(', ') + ' \u2014 ' : '') + key + '.' });
  });
  return issues;
}

var NAME_PAT = "[A-Z\\u00C0-\\u00DE][A-Za-z\\u00C0-\\u024F'\\u2019\\-]+";
var YEAR_PAT = "(?:19|20)\\d{2}[a-z]?";
var NON_AUTHOR_RE = /^(?:in|on|at|by|from|since|until|during|after|before|between|around|circa|about|and|the|of|for|to|see|also|figure|fig|table|eq|equation|section|chapter|year|years|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/i;
function citeKey_(surname, year) { return String(surname).toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, '') + '|' + String(year).replace(/[a-z]$/, ''); }
function refHeadingIndex_(paras) {
  var idx = -1;
  for (var i = 0; i < paras.length; i++) if (/^\s*(?:\d+(?:\.\d+)*\.?\s*)?(?:references|reference list|list of references|bibliography|works cited|literature cited)\s*:?\s*$/i.test(paras[i])) idx = i;
  return idx;
}
function extractAuthorYearCites_(text) {
  var cites = [], m;
  var partRe = new RegExp('^(' + NAME_PAT + ')[^0-9]{0,120}?[,\\s]+(' + YEAR_PAT + '(?:\\s*[,&]\\s*' + YEAR_PAT + ')*)(?![0-9])');
  var parenRe = /\(([^()]{3,400})\)/g;
  while ((m = parenRe.exec(text))) {
    if (!new RegExp('(?:^|[^0-9])' + YEAR_PAT).test(m[1])) continue;
    m[1].split(';').forEach(function (part) {
      part = part.replace(/^\s*(?:see|e\.g\.,?|cf\.|also|compare|i\.e\.,?)\s+/i, '');
      var pm = partRe.exec(part.trim());
      if (!pm || NON_AUTHOR_RE.test(pm[1])) return;
      pm[2].split(/[,&\s]+/).filter(Boolean).forEach(function (y) { cites.push({ surname: pm[1], year: y }); });
    });
  }
  var narr = new RegExp('(' + NAME_PAT + ')(?:\\s+(?:and|&)\\s+' + NAME_PAT + '|\\s+et\\s+al\\.?)?\\s*\\((' + YEAR_PAT + ')\\)', 'g');
  while ((m = narr.exec(text))) if (!NON_AUTHOR_RE.test(m[1])) cites.push({ surname: m[1], year: m[2] });
  return cites;
}
function extractNumericCites_(text) {
  var nums = [], occ = 0, m, re = /\[\s*(\d{1,3}(?:\s*[\u2013\-,]\s*\d{1,3})*)\s*\]/g;
  while ((m = re.exec(text))) {
    occ++;
    m[1].split(',').forEach(function (part) {
      var r = part.split(/[\u2013\-]/).map(function (x) { return parseInt(x, 10); });
      if (r.length === 2 && r[1] >= r[0] && r[1] - r[0] <= 200) for (var k = r[0]; k <= r[1]; k++) nums.push(k);
      else if (!isNaN(r[0])) nums.push(r[0]);
    });
  }
  return { nums: nums, occurrences: occ };
}
function listLimited_(arr, max) { return arr.slice(0, max).join('; ') + (arr.length > max ? '; \u2026 +' + (arr.length - max) + ' more' : ''); }
function citationIssues_(paras) {
  var idx = refHeadingIndex_(paras), issues = [], stats = { references: 0, citations: 0 };
  if (idx < 0) return { issues: [{ severity: 'high', message: 'No "References" section was found, so in-text citations could not be checked against a reference list.' }], style: '', stats: stats };
  var body = paras.slice(0, idx).join('\n'), refs = [];
  for (var i = idx + 1; i < paras.length; i++) {
    if (/^\s*appendi(?:x|ces)\b/i.test(paras[i])) break;
    if (paras[i].length >= 15) refs.push(paras[i]);
  }
  stats.references = refs.length;
  var ay = extractAuthorYearCites_(body), nc = extractNumericCites_(body);
  if (!refs.length) { issues.push({ severity: 'high', message: 'The References section is empty.' }); return { issues: issues, style: '', stats: stats }; }
  if (!ay.length && !nc.occurrences) { issues.push({ severity: 'medium', message: 'No in-text citations were detected, but the reference list has ' + refs.length + ' entries.' }); return { issues: issues, style: 'none', stats: stats }; }
  var style = ay.length >= nc.occurrences ? 'author-year' : 'numeric', short = function (t) { t = t.replace(/[.\s]+$/, ''); return t.length > 70 ? t.slice(0, 70) + '\u2026' : t; };
  if (style === 'author-year') {
    var refKeys = {}, list = [];
    refs.forEach(function (t) {
      var nm = new RegExp('^\\s*(?:\\[\\d+\\]\\s*|\\(?\\d+[.)]\\s+)?(' + NAME_PAT + ')').exec(t), ym = /(?:^|[^0-9])((?:19|20)\d{2})[a-z]?(?![0-9])/.exec(t);
      var k = nm && ym ? citeKey_(nm[1], ym[1]) : ''; list.push({ text: t, key: k }); if (k) refKeys[k] = 1;
    });
    var cited = {}, missing = {};
    ay.forEach(function (c) { var k = citeKey_(c.surname, c.year); cited[k] = 1; if (!refKeys[k]) missing[c.surname + ' ' + c.year] = 1; });
    stats.citations = Object.keys(cited).length;
    var mk = Object.keys(missing), unc = list.filter(function (e) { return e.key && !cited[e.key]; }).map(function (e) { return short(e.text); });
    if (mk.length) issues.push({ severity: 'high', message: 'Cited in the text but missing from the reference list (' + mk.length + '): ' + listLimited_(mk, 15) + '.' });
    if (unc.length) issues.push({ severity: 'medium', message: 'In the reference list but never cited in the text (' + unc.length + '): ' + listLimited_(unc, 10) + '.' });
  } else {
    var explicit = refs.map(function (t) { var m = /^\s*\[?(\d{1,3})[\].)]\s+/.exec(t); return m ? parseInt(m[1], 10) : null; });
    var have = {}, nums = explicit.every(function (n) { return n !== null; }) ? explicit : refs.map(function (_, i) { return i + 1; });
    nums.forEach(function (n) { have[n] = 1; });
    var set = {}; nc.nums.forEach(function (n) { set[n] = 1; });
    var miss = Object.keys(set).map(Number).filter(function (n) { return !have[n]; }).sort(function (a, b) { return a - b; }).map(function (n) { return '[' + n + ']'; });
    var unc2 = nums.filter(function (n) { return !set[n]; }).map(function (n) { return '[' + n + ']'; });
    stats.citations = Object.keys(set).length;
    if (miss.length) issues.push({ severity: 'high', message: 'Numbered citations with no matching reference (' + miss.length + '): ' + listLimited_(miss, 20) + '.' });
    if (unc2.length) issues.push({ severity: 'medium', message: 'Numbered references never cited in the text (' + unc2.length + '): ' + listLimited_(unc2, 20) + '.' });
  }
  return { issues: issues, style: style, stats: stats };
}
/* ================= SFRRP TEMPLATE ENGINE (format check v2) =================
 * Implements "Properties of the Proposed Single Format in Research Report and Presentation (SFRRP) Template":
 * margins, Times New Roman 12, line spacing, pagination (Roman/Arabic, footer 1 cm, centred, no punctuation),
 * order of arrangement, abstract rules, heading depth, units/degree symbol, appendix labels, APA 6th references.
 * 'full' tier = Final Thesis/Dissertation + Final Correction; 'light' tier = Research Proposal + Progress Report
 * (margins, font, spacing, page numbers, headings, appendices, units, references — no preliminary-page/abstract rules). */
var FORMAT_CHECK_VERSION = 2;
var FULL_TEMPLATE_TYPES = ['Final Thesis/Dissertation', 'Final Correction'];
var ABSTRACT_LIMITS = { MSc: 350, MPhil: 350, PhD: 500 };   // template: 250 B.Sc, 350 M.Sc thesis, 500 Ph.D dissertation (PG portal: MSc/MPhil = 350)
var SF_FONT = 'Times New Roman', SF_SIZE = 24 /* half-points = 12 pt */, SF_FOOTER_CM = 1.0, SF_FOOTER_TOL_CM = 0.15;
var PRELIM_SEQ = [
  { key: 'declaration', label: 'Declaration', re: /^declaration\s*:?$/i },
  { key: 'dedication', label: 'Dedication', re: /^dedication\s*:?$/i },
  { key: 'certification', label: 'Certification', re: /^(?:certification|certificate)\s*:?$/i },
  { key: 'acknowledgment', label: 'Acknowledgment', re: /^acknowledg(?:e)?ments?\s*:?$/i },
  { key: 'toc', label: 'Table of Contents', re: /^(?:table of contents?|contents)\s*:?$/i },
  { key: 'lof', label: 'List of Figures', re: /^list of figures\s*:?$/i },
  { key: 'lot', label: 'List of Tables', re: /^list of tables\s*:?$/i },
  { key: 'defs', label: 'Definition of Terms', re: /^definitions? of terms?(?:\s*(?:,|and|&)\s*(?:abbreviations|acronyms)(?:\s*(?:,|and|&)\s*acronyms)?)?\s*:?$/i },
  { key: 'abstract', label: 'Abstract', re: /^abstract\s*:?$/i }
];
var SF_CATEGORIES = ['Margins', 'Typography', 'Line spacing', 'Page numbering', 'Preliminary pages', 'Abstract', 'Headings & numbering', 'Mathematics & units', 'Citations & references', 'Appendices', 'Other'];

function programmeLevel_(prog) {
  var p = String(prog || '');
  if (/ph\.?\s?d|doctor/i.test(p)) return 'PhD';
  if (/m\.?\s?phil/i.test(p)) return 'MPhil';
  if (/m\.?\s?sc|master/i.test(p)) return 'MSc';
  return '';
}
function sfAttr_(tag, name) { var m = new RegExp(name + '="([^"]*)"').exec(tag || ''); return m ? m[1] : undefined; }
function sfNum_(v) { return v === undefined ? undefined : parseInt(v, 10); }
function sfFontOf_(tag, S) {
  var a = sfAttr_(tag, 'w:ascii') || sfAttr_(tag, 'w:hAnsi'); if (a) return a;
  var t = sfAttr_(tag, 'w:asciiTheme') || sfAttr_(tag, 'w:hAnsiTheme');
  return t ? (/major/i.test(t) ? S.major : S.minor) : '';
}
function sfRPr_(rpr, S) {
  var o = {}; if (!rpr) return o;
  var f = /<w:rFonts\b[^>]*>/.exec(rpr); if (f) { var n = sfFontOf_(f[0], S); if (n) o.font = n; }
  var s = /<w:sz\b[^>]*w:val="(\d+)"/.exec(rpr); if (s) o.sz = parseInt(s[1], 10);
  o.bold = /<w:b\/>|<w:b w:val="(?:1|true|on)"/.test(rpr);
  return o;
}
function sfPPr_(ppr) {
  var o = {}; if (!ppr) return o;
  ppr = ppr.replace(/<w:rPr>[\s\S]*?<\/w:rPr>/g, '').replace(/<w:sectPr[\s\S]*?<\/w:sectPr>/g, '');
  var sp = /<w:spacing\b[^>]*>/.exec(ppr);
  if (sp) { var l = sfNum_(sfAttr_(sp[0], 'w:line')); if (l !== undefined) { o.line = l; o.rule = sfAttr_(sp[0], 'w:lineRule') || 'auto'; } }
  var ind = /<w:ind\b[^>]*>/.exec(ppr);
  if (ind) {
    var lf = sfNum_(sfAttr_(ind[0], 'w:left') !== undefined ? sfAttr_(ind[0], 'w:left') : sfAttr_(ind[0], 'w:start')); if (lf !== undefined) o.left = lf;
    var hg = sfNum_(sfAttr_(ind[0], 'w:hanging')); if (hg !== undefined) o.hanging = hg;
  }
  return o;
}
/** styles.xml + theme -> { styles, def, defaultPara, minor, major } */
function sfStyles_(stylesXml, themeXml) {
  var S = { styles: {}, def: { font: '', sz: 20, line: 240, rule: 'auto' }, defaultPara: '', minor: 'Calibri', major: 'Calibri', cache: {} };
  var mt = /<a:minorFont>\s*<a:latin typeface="([^"]*)"/.exec(themeXml || ''), jt = /<a:majorFont>\s*<a:latin typeface="([^"]*)"/.exec(themeXml || '');
  if (mt && mt[1]) S.minor = mt[1]; if (jt && jt[1]) S.major = jt[1];
  var dd = /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(stylesXml || '');
  if (dd) {
    var r = sfRPr_((/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/.exec(dd[0]) || [''])[0], S);
    if (r.font) S.def.font = r.font; if (r.sz) S.def.sz = r.sz;
    var p = sfPPr_((/<w:pPrDefault>[\s\S]*?<\/w:pPrDefault>/.exec(dd[0]) || [''])[0]);
    if (p.line !== undefined) { S.def.line = p.line; S.def.rule = p.rule; }
  }
  var re = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/g, m;
  while ((m = re.exec(stylesXml || ''))) {
    var id = sfAttr_(m[1], 'w:styleId'); if (!id) continue;
    var body = m[2], ppr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(body), rest = body.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, ''), rpr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(rest);
    var st = sfPPr_(ppr ? ppr[1] : ''), rp = sfRPr_(rpr ? rpr[1] : '', S);
    st.font = rp.font; st.sz = rp.sz; st.bold = rp.bold;
    var bo = /<w:basedOn w:val="([^"]+)"/.exec(body); st.basedOn = bo ? bo[1] : '';
    S.styles[id] = st;
    if (/w:type="paragraph"/.test(m[1]) && /w:default="(?:1|true)"/.test(m[1])) S.defaultPara = id;
  }
  return S;
}
function sfResolve_(S, id) {
  id = id || S.defaultPara; var key = id || '_';
  if (S.cache[key]) return S.cache[key];
  var chain = [], cur = id, g = 0;
  while (cur && S.styles[cur] && g++ < 20) { chain.unshift(S.styles[cur]); cur = S.styles[cur].basedOn; }
  var r = { font: S.def.font, sz: S.def.sz, line: S.def.line, rule: S.def.rule, left: 0, hanging: 0, bold: false };
  chain.forEach(function (s) { ['font', 'sz', 'line', 'rule', 'left', 'hanging', 'bold'].forEach(function (k) { if (s[k] !== undefined && s[k] !== '') r[k] = s[k]; }); });
  S.cache[key] = r; return r;
}
function sfRatio_(line, rule, szHalf) { return (rule === 'auto' || !rule) ? line / 240 : (line / 20) / (szHalf / 2); }

/** Paragraph model: text + effective font/size/spacing/indent + table flag. */
function sfModel_(xml, S) {
  var ranges = [], open = [], m, tre = /<w:tbl>|<\/w:tbl>/g;
  while ((m = tre.exec(xml))) { if (m[0] === '<w:tbl>') open.push(m.index); else if (open.length) { var st = open.pop(); if (!open.length) ranges.push([st, m.index]); } }
  var out = [], pre = /<w:p[ >][\s\S]*?<\/w:p>/g, ri = 0;
  while ((m = pre.exec(xml))) {
    var p = m[0];
    while (ri < ranges.length && ranges[ri][1] < m.index) ri++;
    var inTable = ri < ranges.length && m.index > ranges[ri][0] && m.index < ranges[ri][1];
    var ppr = /<w:pPr>([\s\S]*?)<\/w:pPr>/.exec(p), sid = ppr && /<w:pStyle w:val="([^"]+)"/.exec(ppr[1]);
    var pp = sfPPr_(ppr ? ppr[1] : ''), base = sfResolve_(S, sid ? sid[1] : '');
    var line = pp.line !== undefined ? pp.line : base.line, rule = pp.line !== undefined ? pp.rule : base.rule;
    var o = { text: '', inTable: inTable, styleId: sid ? sid[1] : '', left: pp.left !== undefined ? pp.left : base.left, hanging: pp.hanging !== undefined ? pp.hanging : base.hanging, fonts: {}, sizes: {}, chars: 0, boldChars: 0, supO: 0 };
    o.ratio = sfRatio_(line, rule, base.sz);
    var rre = /<w:r[ >][\s\S]*?<\/w:r>/g, rm, text = '';
    while ((rm = rre.exec(p))) {
      var run = rm[0], t = '', tr = /<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g, x;
      while ((x = tr.exec(run))) t += x[1] !== undefined ? unescapeXml_(x[1]) : ' ';
      text += t;
      var clean = t.replace(/\s/g, ''); if (!clean) continue;
      var rpr = /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(run), rp = sfRPr_(rpr ? rpr[1] : '', S);
      var font = rp.font || base.font || SF_FONT, sz = rp.sz || base.sz;
      o.fonts[font] = (o.fonts[font] || 0) + clean.length; o.sizes[sz] = (o.sizes[sz] || 0) + clean.length; o.chars += clean.length;
      if (rp.bold || base.bold) o.boldChars += clean.length;
      if (rpr && /<w:vertAlign w:val="superscript"/.test(rpr[1]) && /^[o\u00BA]$/.test(clean)) o.supO++;
    }
    o.text = text.replace(/\s+/g, ' ').trim();
    o.bold = o.chars > 0 && o.boldChars === o.chars;
    o.isHeading = /^heading\s*\d|^title$/i.test(o.styleId) || o.bold;
    out.push(o);
  }
  return out;
}
function sfFooter_(x) {
  var texts = [], re = /<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g, m;
  while ((m = re.exec(x))) texts.push(unescapeXml_(m[1]));
  var jc = /<w:jc w:val="(\w+)"/.exec(x);
  return { hasPage: /<w:instrText[^>]*>[^<]*\bPAGE\b/.test(x) || /<w:fldSimple[^>]*w:instr="[^"]*\bPAGE\b/.test(x), jc: jc ? jc[1] : '', tab: /<w:tab\/>/.test(x), text: texts.join('').trim() };
}
function sfSections_(xml, rels) {
  var res = [], re = /<w:sectPr[\s>][\s\S]*?<\/w:sectPr>/g, m, n = 0, curDef = '', curFirst = '';
  while ((m = re.exec(xml))) {
    n++; var s = m[0], o = { section: n };
    var pm = /<w:pgMar\b[^>]*>/.exec(s), fv = pm && sfNum_(sfAttr_(pm[0], 'w:footer'));
    o.footerCm = fv !== undefined && fv !== null ? fv / 566.929 : 1.25;
    var pn = /<w:pgNumType\b[^>]*>/.exec(s);
    o.fmt = pn ? (sfAttr_(pn[0], 'w:fmt') || 'decimal') : 'decimal'; o.start = pn ? (sfNum_(sfAttr_(pn[0], 'w:start')) === undefined ? null : sfNum_(sfAttr_(pn[0], 'w:start'))) : null;
    o.titlePg = /<w:titlePg\b(?![^>]*w:val="(?:0|false)")/.test(s);
    var fr = /<w:footerReference\b[^>]*>/g, f;
    while ((f = fr.exec(s))) { var ty = sfAttr_(f[0], 'w:type') || 'default', file = rels[sfAttr_(f[0], 'r:id')] || ''; if (ty === 'default') curDef = file; else if (ty === 'first') curFirst = file; }
    o.defaultFooter = curDef; o.firstFooter = curFirst; res.push(o);
  }
  return res;
}
function sfRels_(x) {
  var out = {}, re = /<Relationship\b[^>]*>/g, m;
  while ((m = re.exec(x || ''))) { var id = sfAttr_(m[0], 'Id'), t = sfAttr_(m[0], 'Target'); if (id && t) out[id] = 'word/' + String(t).replace(/^\.?\//, ''); }
  return out;
}
function sfGroup_(items, cat, sev, fmt) {   // items: [{key, sec}] -> one issue per distinct key
  var g = {}, order = [], out = [];
  items.forEach(function (it) { if (!g[it.key]) { g[it.key] = []; order.push(it.key); } g[it.key].push(it.sec); });
  order.forEach(function (k) { var s = g[k]; out.push({ severity: sev, category: cat, message: fmt(k, s.length > 1 ? 'sections ' + s.join(', ') : 'section ' + s[0]) }); });
  return out;
}
function sfShort_(t, n) { t = String(t).replace(/[.\s]+$/, ''); return t.length > n ? t.slice(0, n) + '\u2026' : t; }
function sfPct_(n, t) { return Math.round(100 * n / t) + '%'; }
function sfTop_(map, total, fmtKey) { return Object.keys(map).sort(function (a, b) { return map[b] - map[a]; }).slice(0, 3).map(function (k) { return fmtKey(k) + ' ' + sfPct_(map[k], total); }).join(', '); }

function sfTypographyIssues_(model, titleEnd, full) {
  var issues = [], tf = {}, tfTot = 0, bs = {}, bsTot = 0, ts = {}, tsTot = 0;
  model.forEach(function (p, i) {
    if (!p.chars) return;
    Object.keys(p.fonts).forEach(function (f) { if (f.toLowerCase() !== SF_FONT.toLowerCase()) tf[f] = (tf[f] || 0) + p.fonts[f]; });
    tfTot += p.chars;
    if (i < titleEnd) return;
    Object.keys(p.sizes).forEach(function (z) { if (parseInt(z, 10) !== SF_SIZE) { var tgt = p.inTable ? ts : bs; tgt[z] = (tgt[z] || 0) + p.sizes[z]; } });
    if (p.inTable) tsTot += p.chars; else bsTot += p.chars;
  });
  var tfBad = 0; Object.keys(tf).forEach(function (k) { tfBad += tf[k]; });
  if (tfTot && tfBad / tfTot > 0.03) issues.push({ severity: 'high', category: 'Typography', message: 'Font: ' + sfPct_(tfBad, tfTot) + ' of the text is not Times New Roman (' + sfTop_(tf, tfTot, function (k) { return k; }) + '). The template requires Times New Roman throughout.' });
  var bsBad = 0; Object.keys(bs).forEach(function (k) { bsBad += bs[k]; });
  if (bsTot && bsBad / bsTot > 0.03) issues.push({ severity: 'high', category: 'Typography', message: 'Font size: ' + sfPct_(bsBad, bsTot) + ' of the body text is not 12 pt (' + sfTop_(bs, bsTot, function (k) { return (k / 2) + ' pt'; }) + '). The template requires size 12 (the title page is not counted).' });
  var tsBad = 0; Object.keys(ts).forEach(function (k) { tsBad += ts[k]; });
  if (tsTot && tsBad / tsTot > 0.15) issues.push({ severity: 'medium', category: 'Typography', message: 'Tables: ' + sfPct_(tsBad, tsTot) + ' of the table text is not 12 pt (' + sfTop_(ts, tsTot, function (k) { return (k / 2) + ' pt'; }) + '). Tables may be single-spaced, but the font size stays 12.' });
  return issues;
}
function sfSpacingIssues_(model, from, to, refIdx) {
  var issues = [], elig = 0, dbl = 0, hist = {};
  for (var i = Math.max(from, 0); i < to; i++) {
    var p = model[i];
    if (p.inTable || p.text.length < 200 || p.left >= 720 || p.hanging > 0 || (refIdx >= 0 && i >= refIdx)) continue;
    elig++; var r = Math.round(p.ratio * 100) / 100;
    if (r >= 1.9 && r <= 2.15) dbl++; else hist[r] = (hist[r] || 0) + 1;
  }
  if (elig >= 5 && dbl / elig < 0.85) {
    var found = Object.keys(hist).sort(function (a, b) { return hist[b] - hist[a]; }).slice(0, 3).map(function (k) { return parseFloat(k).toFixed(2).replace(/\.?0+$/, '') + ' (' + hist[k] + ')'; }).join(', ');
    issues.push({ severity: 'high', category: 'Line spacing', message: 'Text is not double-spaced: only ' + dbl + ' of ' + elig + ' long paragraphs (' + sfPct_(dbl, elig) + ') use double spacing; found line spacing ' + found + '.' });
  }
  if (refIdx >= 0) {
    var rs = 0, rd = 0;
    for (var k = refIdx + 1; k < model.length; k++) { var q = model[k]; if (/^\s*appendi(?:x|ces)\b/i.test(q.text)) break; if (q.text.length < 15) continue; rs++; if (q.ratio >= 1.5) rd++; }
    if (rs >= 3 && rd / rs >= 0.5) issues.push({ severity: 'medium', category: 'Line spacing', message: 'The reference list is double-spaced (' + rd + ' of ' + rs + ' entries). The template requires single spacing for bibliography entries.' });
  }
  return issues;
}
function sfPageIssues_(sections, footers, full) {
  var issues = [];
  if (!sections.length) return [{ severity: 'medium', category: 'Page numbering', message: 'Page numbering could not be read from this document.' }];
  var anyNum = false, noNum = [], align = [], extra = [], dist = [];
  sections.forEach(function (sc, k) {
    var f = footers[sc.defaultFooter];
    if (!f || !f.hasPage) { if (k > 0) noNum.push(sc.section); return; }
    anyNum = true;
    if (!(f.jc === 'center' || (!f.jc && f.tab))) align.push({ key: f.jc ? f.jc + '-aligned' : 'not centred', sec: sc.section });
    var lit = f.text.replace(/^[\s]*(?:[ivxlcdm]+|\d+)[\s]*$/i, '');
    if (lit.replace(/\s/g, '')) extra.push({ key: lit.slice(0, 25), sec: sc.section });
    if (Math.abs(sc.footerCm - SF_FOOTER_CM) > SF_FOOTER_TOL_CM) dist.push({ key: sc.footerCm.toFixed(2) + ' cm', sec: sc.section });
  });
  if (!anyNum) { issues.push({ severity: 'high', category: 'Page numbering', message: 'No page numbers were found. Every page, including pages with diagrams and tables, must be numbered, centred, 1 cm from the bottom.' }); }
  else {
    if (noNum.length) issues.push({ severity: 'high', category: 'Page numbering', message: 'No page number in ' + (noNum.length > 1 ? 'sections ' : 'section ') + noNum.join(', ') + '. All pages, including those with diagrams and tables, must carry a page number.' });
    issues = issues.concat(sfGroup_(align, 'Page numbering', 'high', function (k, s) { return 'Page number is ' + k + ' (' + s + '). It must be at the bottom centre.'; }));
    issues = issues.concat(sfGroup_(extra, 'Page numbering', 'medium', function (k, s) { return 'Page number has extra text or punctuation ("' + k + '", ' + s + '). Page numbers must be plain, without punctuation.'; }));
    issues = issues.concat(sfGroup_(dist, 'Page numbering', 'medium', function (k, s) { return 'Page number sits ' + k + ' from the bottom edge (' + s + '); the template requires 1 cm (set Footer from Bottom to 1 cm).'; }));
  }
  if (full) {
    if (sections.length === 1) issues.push({ severity: 'high', category: 'Page numbering', message: 'The document has a single section, so page numbers cannot change from Roman numerals (preliminaries) to Arabic numerals (text). Insert a section break after the preliminary pages.' });
    else {
      var roman = [], dec = [], upper = false;
      sections.forEach(function (sc, k) { if (sc.fmt === 'lowerRoman') roman.push(k); else if (sc.fmt === 'upperRoman') upper = true; else if (sc.fmt === 'decimal') dec.push(k); });
      if (upper) issues.push({ severity: 'high', category: 'Page numbering', message: 'Capital Roman numerals are used. Preliminary pages must use lower-case Roman numerals (i, ii, iii).' });
      if (!roman.length && !upper) issues.push({ severity: 'high', category: 'Page numbering', message: 'Preliminary pages are not numbered in lower-case Roman numerals (i, ii, iii).' });
      var laterDec = dec.filter(function (k) { return !roman.length || k > roman[roman.length - 1]; });
      if (!laterDec.length) issues.push({ severity: 'high', category: 'Page numbering', message: 'The main text is not numbered in Arabic numerals after the preliminary pages.' });
      else if (roman.length && sections[laterDec[0]].start !== 1) issues.push({ severity: 'high', category: 'Page numbering', message: 'Arabic page numbering of the main text does not restart at 1 (section ' + sections[laterDec[0]].section + ' ' + (sections[laterDec[0]].start === null ? 'continues the Roman sequence' : 'starts at ' + sections[laterDec[0]].start) + ').' });
    }
    var s0 = sections[0], f0 = footers[s0.defaultFooter];
    if (f0 && f0.hasPage && !s0.titlePg) issues.push({ severity: 'high', category: 'Page numbering', message: 'The title page shows a page number. It counts as page (i) but the number must not be typed (use "Different first page").' });
  }
  return issues;
}
function sfFindHeading_(paras, re, from, to) { for (var i = from; i < to; i++) if (re.test(paras[i])) return i; return -1; }
function sfBodyStart_(paras) {
  var idx = -1;
  for (var i = 0; i < paras.length; i++) if (/^chapter\s+(?:one|1|i)\s*(?:[:.\-\u2013]\s*\S.{0,80})?$/i.test(paras[i]) && !/\s\d{1,3}$/.test(paras[i])) idx = i;
  if (idx < 0) for (var j = 0; j < paras.length; j++) if (/^1\.?\s+introduction$/i.test(paras[j])) idx = j;
  return idx;
}
function sfCaptions_(model, re, from) {
  var seen = {};
  for (var i = Math.max(from, 0); i < model.length; i++) {
    var p = model[i], m = re.exec(p.text);
    if (p.inTable || !m || p.text.length > 250 || /\s\d{1,3}$/.test(p.text) && /\.{2,}|\s{2,}/.test(p.text)) continue;
    seen[m[1]] = 1;
  }
  return Object.keys(seen).length;
}
function sfPreliminaryIssues_(model, paras, bodyStart, level, type, refIdx) {
  var issues = [], end = bodyStart >= 0 ? bodyStart : paras.length, pos = {};
  PRELIM_SEQ.forEach(function (h) { pos[h.key] = sfFindHeading_(paras, h.re, 0, end); });
  var figs = sfCaptions_(model, /^(?:figure|fig\.?)\s*(\d+(?:\.\d+)?)\s*[.:\-\u2013]?\s*\S/i, bodyStart + 1);
  var tabs = sfCaptions_(model, /^table\s*(\d+(?:\.\d+)?)\s*[.:\-\u2013]?\s*\S/i, bodyStart + 1);
  var missing = [];
  PRELIM_SEQ.forEach(function (h) {
    if (pos[h.key] >= 0) return;
    if (h.key === 'lof') { if (figs >= 2) issues.push({ severity: 'high', category: 'Preliminary pages', message: 'Missing: List of Figures (required when there are two or more figures; ' + figs + ' found).' }); return; }
    if (h.key === 'lot') { if (tabs >= 2) issues.push({ severity: 'high', category: 'Preliminary pages', message: 'Missing: List of Tables (required when there are two or more tables; ' + tabs + ' found).' }); return; }
    missing.push(h.label);
  });
  missing.forEach(function (l) { issues.push({ severity: l === 'Dedication' ? 'medium' : 'high', category: 'Preliminary pages', message: 'Missing: ' + l + ' page (listed in the template\u2019s order of arrangement).' }); });
  var found = PRELIM_SEQ.filter(function (h) { return pos[h.key] >= 0; }), actual = found.slice().sort(function (a, b) { return pos[a.key] - pos[b.key]; });
  var ordered = found.every(function (h, i) { return actual[i].key === h.key; });
  if (!ordered) issues.push({ severity: 'high', category: 'Preliminary pages', message: 'Preliminary pages are out of order. Found: ' + actual.map(function (h) { return h.label; }).join(' \u2192 ') + '. Template order: ' + found.map(function (h) { return h.label; }).join(' \u2192 ') + '.' });
  if (bodyStart >= 0) { var late = PRELIM_SEQ.filter(function (h) { return pos[h.key] < 0 && sfFindHeading_(paras, h.re, bodyStart + 1, paras.length) >= 0 && (h.key === 'abstract' || h.key === 'declaration'); }); late.forEach(function (h) { issues.push({ severity: 'high', category: 'Preliminary pages', message: h.label + ' appears after Chapter One; it belongs in the preliminary pages.' }); }); }
  else issues.push({ severity: 'info', category: 'Preliminary pages', message: 'Chapter One was not found, so the end of the preliminary pages could not be located; figure and table counts may be incomplete.' });
  var stats = { figures: figs, tables: tabs };
  // ---- Abstract ----
  var ai = pos.abstract;
  if (ai >= 0) {
    var absParas = [], kw = '', i2, stop = false;
    for (i2 = ai + 1; i2 < Math.min(paras.length, ai + 40) && !stop; i2++) {
      var t = paras[i2]; if (!t) continue;
      if (i2 === bodyStart || PRELIM_SEQ.some(function (h) { return h.re.test(t); })) break;
      var km = /^(.*?)\bkey\s*words?\s*[:\-\u2013]\s*(.*)$/i.exec(t);
      if (km) { if (km[1].trim()) absParas.push(km[1].trim()); kw = km[2]; stop = true; break; }
      if (/^key\s*words?\s*$/i.test(t)) { kw = ' '; stop = true; break; }
      absParas.push(t);
    }
    var absText = absParas.join(' '), words = absText ? absText.split(/\s+/).length : 0; stats.abstractWords = words;
    if (absParas.length > 1) issues.push({ severity: 'high', category: 'Abstract', message: 'The abstract has ' + absParas.length + ' paragraphs; it must be a single paragraph.' });
    if (!kw.trim() && !stop) issues.push({ severity: 'high', category: 'Abstract', message: 'No "Keywords" line was found under the abstract.' });
    else if (!kw.trim()) issues.push({ severity: 'high', category: 'Abstract', message: 'The Keywords line under the abstract is empty.' });
    var lim = ABSTRACT_LIMITS[level]; stats.abstractLimit = lim || null;
    if (lim && words > lim) issues.push({ severity: 'high', category: 'Abstract', message: 'The abstract is ' + words + ' words; the limit for ' + level + ' is ' + lim + '.' });
    else if (!lim) issues.push({ severity: 'info', category: 'Abstract', message: 'Programme level could not be determined, so the abstract word limit was not applied (abstract is ' + words + ' words; limits: 250 B.Sc, 350 M.Sc/MPhil, 500 Ph.D).' });
    if (/\b(?:table|figure|fig\.)\s*\d/i.test(absText)) issues.push({ severity: 'high', category: 'Abstract', message: 'The abstract mentions a table or figure; it must not.' });
    if (/\(\s*[A-Z][^()]*?,\s*(?:19|20)\d{2}[a-z]?\s*\)/.test(absText)) issues.push({ severity: 'medium', category: 'Abstract', message: 'The abstract contains parenthetical citations; only narrative citations with the year in parentheses are allowed.' });
    var defsText = '';
    if (pos.defs >= 0) { for (var d = pos.defs + 1; d < Math.min(paras.length, pos.defs + 400); d++) { if (d === bodyStart || PRELIM_SEQ.some(function (h) { return h.re.test(paras[d]); })) break; defsText += ' ' + paras[d]; } }
    var abbr = {}, am, are = /\b([A-Z]{2,8})s?\b/g;
    while ((am = are.exec(absText))) {
      var a = am[1]; if (new RegExp('\\(\\s*' + a + 's?\\s*\\)').test(absText)) continue; if (new RegExp('\\b' + a + '\\b').test(defsText)) continue; abbr[a] = 1;
    }
    var ab = Object.keys(abbr); if (ab.length) issues.push({ severity: 'medium', category: 'Abstract', message: 'Abbreviations in the abstract that are not defined (' + ab.length + '): ' + listLimited_(ab, 10) + '.' });
  }
  return { issues: issues, stats: stats };
}
function sfHeadingIssues_(model, from, to) {
  var issues = [], deep = [], lower = [], gaps = [], last = {};
  for (var i = Math.max(from, 0); i < to; i++) {
    var p = model[i], m = /^(\d+(?:\.\d+)*)\.?\s+(\S.*)$/.exec(p.text);
    if (p.inTable || !m || !p.isHeading || p.text.length > 130 || /[.;,]$/.test(p.text) || /\s\d{1,3}$/.test(p.text) && /\s{2,}|\.{3,}/.test(p.text)) continue;
    var parts = m[1].split('.').map(Number), short = p.text.slice(0, 45);
    if (parts.length > 4) deep.push(short);
    if (/^[a-z]/.test(m[2])) lower.push(short);
    var parent = parts.slice(0, -1).join('.'), cur = parts[parts.length - 1], prev = last[parent];
    if (prev === undefined ? (cur !== 1 && parts.length > 1) : (cur !== prev + 1 && cur !== prev)) gaps.push(short + (prev === undefined ? ' (starts at ' + cur + ')' : ' (after ' + parent + (parent ? '.' : '') + prev + ')'));
    last[parent] = cur;
    Object.keys(last).forEach(function (k) { if (k.indexOf(m[1] + '.') === 0) delete last[k]; });
  }
  if (deep.length) issues.push({ severity: 'high', category: 'Headings & numbering', message: 'More than four heading levels are used (maximum 4, e.g. 1.1.1.1): ' + listLimited_(deep, 5) + '.' });
  if (lower.length) issues.push({ severity: 'medium', category: 'Headings & numbering', message: 'Headings must not begin with a lower-case letter: ' + listLimited_(lower, 5) + '.' });
  if (gaps.length) issues.push({ severity: 'medium', category: 'Headings & numbering', message: 'Heading numbers are out of sequence (' + gaps.length + '): ' + listLimited_(gaps, 5) + '.' });
  return issues;
}
function sfTextRuleIssues_(model, from, to) {
  var issues = [], units = [], deg = 0, app = [], txt = '', supO = 0, m;
  for (var i = Math.max(from, 0); i < to; i++) { var p = model[i]; supO += p.supO; if (!p.text) continue; txt += p.text + '\n';
    if (!p.inTable && p.text.length <= 80 && !(/\s\d{1,3}$/.test(p.text) && /\s{2,}|\.{3,}/.test(p.text))) { var am = /^appendix\s+([A-Za-z0-9]+)/i.exec(p.text); if (am && !/^[A-Z]$/.test(am[1])) app.push(p.text.slice(0, 40)); } }
  var ure = /\b\d+(?:\.\d+)?(?:cm|mm|km|kg|mg|ml|mL|nm|\u00B5m|Hz|kHz|MHz|GHz|kPa|MPa|kN)\b/g; while ((m = ure.exec(txt)) && units.length < 30) units.push(m[0]);
  var dre = /\b\d{1,3}(?:\.\d+)?\s?[o\u00BA]\s?[CFNSEW]\b/g; while ((m = dre.exec(txt))) deg++;
  if (units.length) issues.push({ severity: 'medium', category: 'Mathematics & units', message: 'A space is required between a value and its unit (e.g. 20.56 cm): ' + listLimited_(units.filter(function (u, k) { return units.indexOf(u) === k; }), 6) + '.' });
  if (deg + supO) issues.push({ severity: 'medium', category: 'Mathematics & units', message: 'Use the degree symbol (\u00B0), not a superscript or lower-case "o" (' + (deg + supO) + ' place' + (deg + supO > 1 ? 's' : '') + ').' });
  if (app.length) issues.push({ severity: 'medium', category: 'Appendices', message: 'Appendices must be labelled with letters (Appendix A, B, \u2026): ' + listLimited_(app, 5) + '.' });
  return issues;
}
function sfReferenceIssues_(model, paras, refIdx, style, pdf) {
  var issues = [];
  if (style === 'numeric') issues.push({ severity: 'high', category: 'Citations & references', message: 'Numbered citations are used; the template requires APA 6th edition (author\u2013year) citations.' });
  var body = refIdx >= 0 ? paras.slice(0, refIdx).join('\n') : '', m;
  var andN = (body.match(/\(\s*[A-Z][A-Za-z'\u2019\-]+\s+and\s+[A-Z][A-Za-z'\u2019\-]+,?\s+(?:19|20)\d{2}/g) || []).length, ampN = (body.match(/[A-Z][a-z'\u2019\-]+\s+&\s+[A-Z][a-z'\u2019\-]+\s+\((?:19|20)\d{2}/g) || []).length;
  if (andN) issues.push({ severity: 'medium', category: 'Citations & references', message: 'APA 6th uses "&" between authors inside parentheses, e.g. (Smith & Jones, 2019) \u2014 "and" found in ' + andN + ' citation' + (andN > 1 ? 's' : '') + '.' });
  if (ampN) issues.push({ severity: 'medium', category: 'Citations & references', message: 'APA 6th uses "and" between authors in running text, e.g. Smith and Jones (2019) \u2014 "&" found in ' + ampN + ' citation' + (ampN > 1 ? 's' : '') + '.' });
  if (refIdx < 0) return issues;
  var refs = [];
  for (var i = refIdx + 1; i < model.length; i++) { if (/^\s*appendi(?:x|ces)\b/i.test(model[i].text)) break; if (model[i].text.length >= 15) refs.push(model[i]); }
  if (refs.length < 3) return issues;
  var noYear = refs.filter(function (r) { return !/\((?:(?:19|20)\d{2}[a-z]?(?:,\s*[A-Za-z]+\.?\s*\d{0,2})?|n\.d\.)\)/.test(r.text); });
  if (noYear.length) issues.push({ severity: 'medium', category: 'Citations & references', message: 'Reference entries without a year in parentheses, as APA 6th requires (' + noYear.length + '): ' + listLimited_(noYear.map(function (r) { return sfShort_(r.text, 50); }), 4) + '.' });
  var hang = refs.filter(function (r) { return r.hanging > 0; }).length;
  if (!pdf && hang / refs.length < 0.6) issues.push({ severity: 'medium', category: 'Citations & references', message: 'APA 6th requires a hanging indent on reference entries (only ' + hang + ' of ' + refs.length + ' have one).' });
  if (style !== 'numeric') {
    var key = function (t) { return t.toLowerCase().replace(/^[^a-z\u00c0-\u024f]+/, '').replace(/[^a-z\u00c0-\u024f ]/g, '').slice(0, 25); }, bad = [];
    for (var k = 1; k < refs.length; k++) if (key(refs[k].text) < key(refs[k - 1].text)) bad.push(sfShort_(refs[k].text, 40));
    if (bad.length) issues.push({ severity: 'medium', category: 'Citations & references', message: 'The reference list is not in alphabetical order (' + bad.length + ' out of place): ' + listLimited_(bad, 4) + '.' });
  }
  return issues;
}
/** Pure analysis of a .docx package: parts = { 'word/document.xml': str, 'word/styles.xml': str, ... }; ctx = { type, level, single } */
function analyseDocxParts_(parts, ctx) {
  ctx = ctx || {};
  var xml = parts['word/document.xml'] || '', full = FULL_TEMPLATE_TYPES.indexOf(ctx.type) !== -1 && !ctx.multi;
  var S = sfStyles_(parts['word/styles.xml'], parts['word/theme/theme1.xml']), model = sfModel_(xml, S), paras = model.map(function (p) { return p.text; });
  var rels = sfRels_(parts['word/_rels/document.xml.rels']), sections = sfSections_(xml, rels), footers = {};
  sections.forEach(function (sc) { [sc.defaultFooter, sc.firstFooter].forEach(function (f) { if (f && parts[f] !== undefined && !footers[f]) footers[f] = sfFooter_(parts[f]); }); });
  var issues = [], tag = function (arr, cat) { arr.forEach(function (i) { if (!i.category) i.category = cat; }); return arr; };
  var c = citationIssues_(paras), refIdx = refHeadingIndex_(paras), bodyStart = sfBodyStart_(paras), stats = c.stats || {};
  var firstPrelim = -1; PRELIM_SEQ.forEach(function (h) { var k = sfFindHeading_(paras, h.re, 0, bodyStart >= 0 ? bodyStart : paras.length); if (k >= 0 && (firstPrelim < 0 || k < firstPrelim)) firstPrelim = k; });
  var titleEnd = firstPrelim >= 0 ? firstPrelim : Math.min(paras.length, 12), textFrom = bodyStart >= 0 ? bodyStart : titleEnd, textTo = refIdx >= 0 ? refIdx : paras.length;
  issues = issues.concat(tag(marginIssues_(docxMargins_(xml)), 'Margins'));
  issues = issues.concat(sfTypographyIssues_(model, titleEnd, full));
  issues = issues.concat(sfSpacingIssues_(model, textFrom, textTo, refIdx));
  issues = issues.concat(sfPageIssues_(sections, footers, full));
  if (full) { var pr = sfPreliminaryIssues_(model, paras, bodyStart, ctx.level, ctx.type, refIdx); issues = issues.concat(pr.issues); for (var k in pr.stats) stats[k] = pr.stats[k]; }
  issues = issues.concat(sfHeadingIssues_(model, textFrom, textTo));
  issues = issues.concat(sfTextRuleIssues_(model, textFrom, paras.length));
  issues = issues.concat(tag(c.issues, 'Citations & references'));
  issues = issues.concat(sfReferenceIssues_(model, paras, refIdx, c.style));
  stats.tier = full ? 'full' : 'light'; stats.level = ctx.level || '';
  return { issues: issues, style: c.style, stats: stats };
}
function analyseDocxXml_(xml) { return analyseDocxParts_({ 'word/document.xml': xml }, {}); }   // kept for compatibility
function analyseDriveFile_(id, ctx) {
  var f = DriveApp.getFileById(id), mime = f.getMimeType(), out = { name: f.getName(), analysed: false, issues: [], style: '', stats: {} }, blob;
  if (mime === 'application/vnd.google-apps.document') blob = f.getAs(DOCX_MIME);
  else if (mime === DOCX_MIME) {
    if (f.getSize() > 25 * 1024 * 1024) { out.issues.push({ severity: 'info', category: 'Other', message: 'File is over 25 MB, so it was not analysed automatically \u2014 read it in the portal.' }); return out; }
    blob = f.getBlob();
  } else if (mime === 'application/pdf') { out.pdf = { id: id, name: f.getName() }; out.issues.push({ severity: 'info', category: 'Other', message: 'PDF: the server cannot read PDF layout. Use \u201CAnalyse PDF in browser\u201D to check margins, fonts, spacing, page numbers, preliminary pages and abstract (or ask for the Word version).' }); return out; }
  else if (mime === 'application/msword') { out.issues.push({ severity: 'info', category: 'Other', message: 'Old .doc format cannot be checked automatically. Ask the student to save it as .docx.' }); return out; }
  else { out.issues.push({ severity: 'info', category: 'Other', message: 'This file type cannot be checked automatically.' }); return out; }
  var zip = Utilities.unzip(blob.setContentType('application/zip')), parts = {};
  for (var i = 0; i < zip.length; i++) { var n = zip[i].getName(); if (n === 'word/document.xml' || n === 'word/styles.xml' || n === 'word/theme/theme1.xml' || n === 'word/_rels/document.xml.rels' || /^word\/footer\d*\.xml$/.test(n)) parts[n] = zip[i].getDataAsString('UTF-8'); }
  if (!parts['word/document.xml']) throw new Error('word/document.xml not found');
  var r = analyseDocxParts_(parts, ctx);
  out.analysed = true; out.issues = r.issues; out.style = r.style; out.stats = r.stats;
  return out;
}
function runComplianceFor_(sub) {
  var res = { version: FORMAT_CHECK_VERSION, checkedAt: nowIso_(), status: 'Not applicable', style: '', issues: [], stats: {}, tier: '', level: '', pdf: [] };
  if (COMPLIANCE_TYPES.indexOf(sub.type) === -1) return res;
  var ids = fileIdsFromUrls_(sub.driveFileUrls), analysed = 0;
  if (!ids.length) { res.status = 'Not checked'; res.issues.push({ severity: 'info', category: 'Other', message: 'No Google Drive file link to check.' }); return res; }
  var stu = studentByReg_(sub.regNumber);
  var ctx = { type: sub.type, level: programmeLevel_(stu && stu.programme), multi: ids.length > 1 };
  res.tier = FULL_TEMPLATE_TYPES.indexOf(sub.type) !== -1 && !ctx.multi ? 'full' : 'light'; res.level = ctx.level;
  if (ctx.multi && FULL_TEMPLATE_TYPES.indexOf(sub.type) !== -1) res.issues.push({ severity: 'info', category: 'Other', message: 'Several files are attached, so the preliminary-pages and abstract rules were skipped. Attach the whole thesis as one Word file for the full template check.' });
  ids.forEach(function (id) {
    try {
      var info = analyseDriveFile_(id, ctx), label = ids.length > 1 ? '[' + info.name + '] ' : '';
      info.issues.forEach(function (i) { res.issues.push({ severity: i.severity, category: i.category || 'Other', message: label + i.message }); });
      if (info.pdf) res.pdf.push(info.pdf);
      if (info.analysed) { analysed++; res.style = res.style || info.style; res.stats = info.stats; }
    } catch (e) { res.issues.push({ severity: 'info', category: 'Other', message: 'A file could not be opened or analysed automatically (' + String((e && e.message) || e).slice(0, 120) + ').' }); }
  });
  res.issues = res.issues.slice(0, 70);
  var flagged = res.issues.some(function (i) { return i.severity === 'high' || i.severity === 'medium'; });
  res.status = !analysed ? 'Not checked' : (flagged ? 'Flagged' : 'Pass');
  return res;
}
/** RUN from the Apps Script editor after deploying v2: re-checks open submissions that still carry an older result (15 per run). */
function rerunFormatChecks() {
  var t0 = Date.now(), n = 0;
  readTable_('Submissions').forEach(function (sub) {
    if (n >= 15 || Date.now() - t0 > 240000) return;
    if (COMPLIANCE_TYPES.indexOf(sub.type) === -1 || ['Submitted', 'Under Review', 'Changes Requested'].indexOf(sub.status) === -1) return;
    var c = parseCompliance_(sub.compliance); if (c && c.version >= FORMAT_CHECK_VERSION) return;
    try { processCompliance_(sub); n++; } catch (e) { Logger.log('rerun ' + sub.id + ': ' + e); }
  });
  Logger.log('rerunFormatChecks: ' + n + ' re-checked (run again if more remain).');
}

/* ================= STUDENT SELF-CHECK, PDF ANALYSIS (browser), APPROVAL GATE ================= */
function formatBlockOn_() { return String(getSetting_('BLOCK_APPROVAL_ON_FORMAT', 'yes')).toLowerCase() !== 'no'; }
function studentFormatView_(res) {
  var st = res.stats || {};
  return { status: res.status, tier: res.tier, level: res.level, checkedAt: res.checkedAt, source: res.source || '', pdf: res.pdf || [],
    stats: { abstractWords: st.abstractWords, abstractLimit: st.abstractLimit, figures: st.figures, tables: st.tables, references: st.references, pages: st.pages },
    items: (res.issues || []).map(function (i) { return { severity: i.severity, category: i.category || 'Other', message: i.message }; }) };
}
/** A student checks their own file before (re)submitting. Shows the same findings in a simplified form; inspectors are not notified. */
function api_studentFormatCheck(token, subId) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can use the self-check.');
  var sub = findById_('Submissions', subId);
  if (!sub || String(sub.regNumber) !== String(user.regNumber)) throw new Error('Submission not found.');
  if (COMPLIANCE_TYPES.indexOf(sub.type) === -1) throw new Error('The format check applies to proposals, progress reports, theses and final corrections.');
  var cache = CacheService.getScriptCache(), ck = 'sfc_' + user.regNumber;
  if (cache.get(ck)) throw new Error('Please wait a few seconds before running the check again.');
  cache.put(ck, '1', 15);
  var chk = processCompliance_(sub, true), v = studentFormatView_(chk); v.trend = trendOf_(findById_('Submissions', sub.id)); return v;
}
/** Pre-submission check: the student uploads a Word file, gets the full findings privately, and the file is deleted straight
 *  afterwards. No submission, draft or notification is created. Word (.docx) only: PDF layout cannot be read on the server. */
function api_precheckFile(token, type, url) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can use the pre-check.');
  type = String(type || '');
  if (COMPLIANCE_TYPES.indexOf(type) === -1) throw new Error('The format check applies to proposals, progress reports, theses and final corrections.');
  var ids = fileIdsFromUrls_(url); if (ids.length !== 1) throw new Error('Upload one Word file to check.');
  var f = DriveApp.getFileById(ids[0]), prefix = String(user.regNumber).replace(/[\/\\]/g, '-') + '_';
  if (f.getName().indexOf(prefix) !== 0) throw new Error('That file does not belong to you.');
  try {
    var mime = f.getMimeType();
    if (mime !== DOCX_MIME && mime !== 'application/vnd.google-apps.document') throw new Error('The pre-check reads Word (.docx) files. For a PDF, save it as a draft in New Submission and use \u201CCheck my formatting\u201D there.');
    var cache = CacheService.getScriptCache(), ck = 'pre_' + user.regNumber;
    if (cache.get(ck)) throw new Error('Please wait a few seconds before checking another file.');
    cache.put(ck, '1', 10);
    return studentFormatView_(runComplianceFor_({ type: type, regNumber: user.regNumber, driveFileUrls: f.getUrl() }));
  } finally { try { f.setTrashed(true); } catch (e) { Logger.log('precheck cleanup: ' + e); } }
}
/** Streams a PDF to the browser in 3 MB pieces (base64) so pdf.js can analyse it there. */
function api_pdfChunk(token, subId, fileId, offset) {
  var user = requireUser_(token), sub = findById_('Submissions', subId);
  if (!sub || !canSeeSubmission_(user, sub)) throw new Error('You cannot open this submission.');
  if (fileIdsFromUrls_(sub.driveFileUrls).indexOf(String(fileId)) === -1) throw new Error('That file does not belong to this submission.');
  var CH = 3 * 1024 * 1024, off = Math.max(0, parseInt(offset, 10) || 0), total = DriveApp.getFileById(fileId).getSize();
  if (off >= total) return { b64: '', total: total };
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + fileId + '?alt=media&supportsAllDrives=true', { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + off + '-' + (Math.min(total, off + CH) - 1) } });
  if (r.getResponseCode() !== 206 && r.getResponseCode() !== 200) throw new Error('Could not read the PDF (' + r.getResponseCode() + ').');
  return { b64: Utilities.base64Encode(r.getContent()), total: total };
}
/** Text-based rules for a PDF, from paragraphs rebuilt in the browser. */
function analysePdfText_(paras, ctx) {
  var model = paras.map(function (t) { t = String(t).replace(/\s+/g, ' ').trim(); return { text: t, inTable: false, left: 0, hanging: 0, ratio: 2, fonts: {}, sizes: {}, chars: t.length, supO: 0, bold: false, isHeading: t.length <= 100 && /^\d+(?:\.\d+)*\.?\s+\S/.test(t) && !/[.;,]$/.test(t) }; });
  var list = model.map(function (p) { return p.text; }), full = FULL_TEMPLATE_TYPES.indexOf(ctx.type) !== -1, issues = [], stats = {};
  var c = citationIssues_(list), refIdx = refHeadingIndex_(list), bodyStart = sfBodyStart_(list), tag = function (a, cat) { a.forEach(function (i) { if (!i.category) i.category = cat; }); return a; };
  var firstPrelim = -1; PRELIM_SEQ.forEach(function (h) { var k = sfFindHeading_(list, h.re, 0, bodyStart >= 0 ? bodyStart : list.length); if (k >= 0 && (firstPrelim < 0 || k < firstPrelim)) firstPrelim = k; });
  var textFrom = bodyStart >= 0 ? bodyStart : Math.max(firstPrelim, 0), textTo = refIdx >= 0 ? refIdx : list.length;
  if (full) { var pr = sfPreliminaryIssues_(model, list, bodyStart, ctx.level, ctx.type, refIdx); issues = issues.concat(pr.issues); for (var k in pr.stats) stats[k] = pr.stats[k]; }
  issues = issues.concat(sfHeadingIssues_(model, textFrom, textTo), sfTextRuleIssues_(model, textFrom, list.length), tag(c.issues, 'Citations & references'), sfReferenceIssues_(model, list, refIdx, c.style, true));
  for (var q in c.stats) stats[q] = c.stats[q];
  return { issues: issues, style: c.style, stats: stats };
}
/** Saves the result of an in-browser PDF analysis (layout issues measured by the browser + text rules run here). */
function api_savePdfCheck(token, subId, payloadJson, fileId) {
  var user = requireUser_(token), sub = findById_('Submissions', subId);
  if (!sub || !canSeeSubmission_(user, sub)) throw new Error('You cannot open this submission.');
  assertRole_(user, ['Student', 'Submission_Inspector', 'PG_Coordinator', 'Staff'], 'You cannot save a format check.');
  if (COMPLIANCE_TYPES.indexOf(sub.type) === -1) throw new Error('The format check does not apply to this submission type.');
  if (fileIdsFromUrls_(sub.driveFileUrls).indexOf(String(fileId)) === -1) throw new Error('That file does not belong to this submission.');
  var p; try { p = JSON.parse(payloadJson); } catch (e) { throw new Error('The PDF analysis result was not readable.'); }
  var stu = studentByReg_(sub.regNumber), full = FULL_TEMPLATE_TYPES.indexOf(sub.type) !== -1;
  var ctx = { type: sub.type, level: programmeLevel_(stu && stu.programme) };
  var t = analysePdfText_((p.paras || []).slice(0, 25000).map(String), ctx);
  var layout = (p.layout || []).slice(0, 40).filter(function (i) { return i && ['high', 'medium', 'info'].indexOf(i.severity) !== -1; }).map(function (i) { return { severity: i.severity, category: SF_CATEGORIES.indexOf(i.category) !== -1 ? i.category : 'Other', message: String(i.message || '').slice(0, 300) }; });
  var res = { version: FORMAT_CHECK_VERSION, source: 'pdf', checkedAt: nowIso_(), status: 'Pass', style: t.style, stats: t.stats, tier: full ? 'full' : 'light', level: ctx.level, pdf: [{ id: String(fileId), name: String(p.name || 'PDF').slice(0, 120) }] };
  res.stats.pages = parseInt(p.pages, 10) || undefined;
  res.issues = layout.concat(t.issues);
  res.issues.push({ severity: 'info', category: 'Other', message: 'PDF analysed in the browser: layout is measured from printed positions, so treat small differences (about 0.2 cm) with care.' });
  res.issues = res.issues.slice(0, 70);
  res.status = res.issues.some(function (i) { return i.severity === 'high' || i.severity === 'medium'; }) ? 'Flagged' : 'Pass';
  var before = parseCompliance_(sub.compliance);
  updateRow_('Submissions', sub.id, { compliance: JSON.stringify(res), formatHistory: nextFormatHistory_(sub, res, before) });
  if (user.role !== 'Student' && String(sub.status) !== 'Draft' && res.status === 'Flagged' && (!before || before.status !== 'Flagged')) { try { notifyInspectorsOfFlags_(sub, res); } catch (e) { Logger.log('notify flags: ' + e); } }
  if (user.role === 'Student') { var sv = studentFormatView_(res); sv.trend = trendOf_(findById_('Submissions', sub.id)); return sv; }
  return res;
}

function notifyInspectorsOfFlags_(sub, res) {
  var stu = studentByReg_(sub.regNumber);
  var n = res.issues.filter(function (i) { return i.severity !== 'info'; }).length, targets = {};
  if (sub.assignedTo) targets[String(sub.assignedTo)] = 1;
  else filterWhere_('Users', function (u) { return u.role === 'Submission_Inspector' && toBool_(u.active); }).forEach(function (u) { targets[String(u.regNumber)] = 1; });
  Object.keys(targets).forEach(function (reg) { addNote_(reg, 'Format check flagged ' + n + ' issue(s): ' + (stu ? fullNameOf_(stu) : sub.regNumber) + ' \u2014 ' + sub.type); });
}
/* ================= FORMAT-CHECK HISTORY (version comparison) + SUPERVISOR CHANGE HISTORY ================= */
function fmtNorm_(s) { return String(s).toLowerCase().replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim(); }
function fmtItems_(res) {
  return (res.issues || []).filter(function (i) { return i.severity === 'high' || i.severity === 'medium'; }).slice(0, 30)
    .map(function (i) { return (i.category || 'Other') + ': ' + String(i.message || '').replace(/\s+/g, ' ').slice(0, 100); });
}
function fmtEntry_(sub, res, at) {
  var issues = res.issues || [];
  return { at: at || res.checkedAt || nowIso_(), status: res.status, high: issues.filter(function (i) { return i.severity === 'high'; }).length,
    medium: issues.filter(function (i) { return i.severity === 'medium'; }).length, items: fmtItems_(res), file: String(sub.driveFileUrls || '').slice(-40) };
}
function fmtHistOf_(sub) { try { var a = JSON.parse(String(sub.formatHistory || '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
/** Returns the JSON text of the history after recording this result. Checks that gave no verdict are skipped, repeats with no change only refresh the date. */
function nextFormatHistory_(sub, res, before) {
  var hist = fmtHistOf_(sub);
  if (!hist.length && before && (before.status === 'Pass' || before.status === 'Flagged')) hist.push(fmtEntry_(sub, before, before.checkedAt));   // seed with the check that existed before this feature
  if (!res || (res.status !== 'Pass' && res.status !== 'Flagged')) return hist.length ? JSON.stringify(hist) : '';
  var e = fmtEntry_(sub, res, nowIso_()), last = hist[hist.length - 1];
  if (last && last.status === e.status && last.high === e.high && last.medium === e.medium && last.file === e.file && JSON.stringify(last.items) === JSON.stringify(e.items)) last.at = e.at; else hist.push(e);
  hist = hist.slice(-6); var txt = JSON.stringify(hist);
  while (txt.length > 45000 && hist.length > 1) { hist.shift(); txt = JSON.stringify(hist); }
  return txt;
}
function fmtCompare_(hist) {
  if (!hist || hist.length < 2) return null;
  var prev = hist[hist.length - 2], cur = hist[hist.length - 1], pn = {}, cn = {};
  prev.items.forEach(function (t) { pn[fmtNorm_(t)] = 1; }); cur.items.forEach(function (t) { cn[fmtNorm_(t)] = 1; });
  return { from: prev.at, to: cur.at, prev: { high: prev.high, medium: prev.medium, status: prev.status }, cur: { high: cur.high, medium: cur.medium, status: cur.status },
    resolved: prev.items.filter(function (t) { return !cn[fmtNorm_(t)]; }), remaining: cur.items.filter(function (t) { return pn[fmtNorm_(t)]; }), added: cur.items.filter(function (t) { return !pn[fmtNorm_(t)]; }) };
}
function trendOf_(sub) {
  var c = sub ? fmtCompare_(fmtHistOf_(sub)) : null; if (!c) return null;
  return { at: c.from, resolved: c.resolved.length, remaining: c.remaining.length, added: c.added.length, resolvedItems: c.resolved.slice(0, 5) };
}
function api_getFormatHistory(token, subId) {
  var user = requireUser_(token), sub = findById_('Submissions', subId);
  if (!sub) throw new Error('Submission not found.');
  if (!canSeeSubmission_(user, sub)) throw new Error('You cannot view this submission.');
  var hist = fmtHistOf_(sub);
  return { type: sub.type, entries: hist.map(function (e) { return { at: e.at, status: e.status, high: e.high, medium: e.medium }; }), compare: fmtCompare_(hist) };
}

var SUP_ROLES_ = ['Main supervisor', 'Co-supervisor', 'Second co-supervisor'];
function supHistoryAdd_(reg, role, fromId, fromName, toId, toName, reason, by) {
  try { appendRow_('SupervisorHistory', { regNumber: reg, role: role, fromId: fromId || '', fromName: fromName || '', toId: toId || '', toName: toName || '', reason: reason || '', changedBy: by || '', changedAt: nowIso_() }); }
  catch (e) { Logger.log('supervisor history: ' + e); }
}
function staffNameOf_(id) { var st = id ? findById_('Staff', id) : null; return st ? String(st.fullName || '') : ''; }
function api_getSupervisorHistory(token, reg) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot view supervision history.');
  var stu = threadStudent_(user, reg);
  var items = readTable_('SupervisorHistory').filter(function (r) { return String(r.regNumber) === String(stu.regNumber); }).map(stripRow_)
    .sort(function (a, b) { return String(a.changedAt).localeCompare(String(b.changedAt)); });
  return { regNumber: stu.regNumber, studentName: fullNameOf_(stu), programme: stu.programme || '', items: items,
    current: { main: staffNameOf_(stu.mainSupervisorId), co: staffNameOf_(stu.coSupervisorId), co2: staffNameOf_(co2IdFor_(stu)) } };
}

function processCompliance_(sub, silent) {
  var before = parseCompliance_(sub.compliance), res = runComplianceFor_(sub);
  if (res.status === 'Not checked' && before && before.source === 'pdf' && before.version >= FORMAT_CHECK_VERSION) return before;   // keep the in-browser PDF analysis
  updateRow_('Submissions', sub.id, { compliance: JSON.stringify(res), formatHistory: nextFormatHistory_(sub, res, before) });
  if (!silent && String(sub.status) !== 'Draft' && res.status === 'Flagged' && (!before || before.status !== 'Flagged')) { try { notifyInspectorsOfFlags_(sub, res); } catch (e) { Logger.log('notify flags: ' + e); } }
  return res;
}
function api_runComplianceCheck(token, subId) {
  var user = requireUser_(token), sub = findById_('Submissions', subId);
  if (!sub) throw new Error('Submission not found.');
  if (!canSeeSubmission_(user, sub)) throw new Error('You cannot check this submission.');
  var res = processCompliance_(sub);
  return user.role === 'Student' ? { ok: true } : res;
}
/** Safety net: checks submissions whose check has not run (e.g. the student closed the page too early). */
function checkPendingSubmissions() {
  var t0 = Date.now(), n = 0;
  readTable_('Submissions').forEach(function (sub) {
    if (n >= 5 || Date.now() - t0 > 240000) return;
    if (COMPLIANCE_TYPES.indexOf(sub.type) === -1 || String(sub.compliance || '').trim() !== '') return;
    if (['Submitted', 'Under Review', 'Changes Requested'].indexOf(sub.status) === -1) return;
    try { processCompliance_(sub); n++; } catch (e) { Logger.log('checkPending ' + sub.id + ': ' + e); }
  });
}
function installComplianceTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'checkPendingSubmissions') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('checkPendingSubmissions').timeBased().everyMinutes(10).create();
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (String(p.public) === 'announcements') return publicAnnouncementsJsonp_(p);
  if (String(p.public) === 'enquiry') return publicEnquiryJsonp_(p);
  if (String(p.public) === 'facdep') return publicFacDepJsonp_(p);
  var view = /^[A-Za-z0-9_-]{0,40}$/.test(String(p.view || '')) ? String(p.view || '') : '';
  var embed = p.embed === '1' || p.embed === 'true';
  var name = publicPageName_(p);
  var tpl = template_();
  tpl.page = name;   // single index.html branches its markup/script on this
  var brand = brand_();
  brand.execUrl = ScriptApp.getService().getUrl();   // absolute ?page= links (shared interceptor)
  tpl.brandJson = safeJson_(brand);
  tpl.initialViewJson = safeJson_(view);
  tpl.embedJson = safeJson_(embed);
  tpl.initialPageJson = safeJson_(name === 'login' ? 'home' : name);
  tpl.backJson = safeJson_(safeBackPath_(p.back));   // index.html view switcher
  var titles = {
    home: CFG.APP_NAME,
    about: 'About — ' + CFG.APP_NAME,
    programmes: 'Programmes — ' + CFG.APP_NAME,
    register: 'Register — ' + CFG.APP_NAME,
    contact: 'Contact — ' + CFG.APP_NAME,
    login: 'Login — ' + CFG.APP_NAME
  };
  return tpl.evaluate()
    .setTitle(titles[name] || CFG.APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(embedAllowed_(embed) ? HtmlService.XFrameOptionsMode.ALLOWALL : HtmlService.XFrameOptionsMode.DEFAULT);
}

/** Apps Script cannot name the sites allowed to frame a page (it is all or nothing), so framing is allowed only when the request asks for it
 *  (?embed=1) — that includes the static site's /login/ and /register/ wrappers, which must stay framable or Firefox shows its
 *  "cannot open this page" error. EMBED_ENABLED = no switches all framing off. */
function embedAllowed_(embed) {
  if (!embed) return false;
  return String(PropertiesService.getScriptProperties().getProperty('EMBED_ENABLED') || 'yes').toLowerCase() !== 'no';
}

/** Allowed public page names: '', home, about, programmes, register, contact, login. */
function publicPageName_(p) {
  if (p.login === '1' || p.login === 'true') return 'login';
  var page = /^[a-z_]{0,20}$/.test(String(p.page || '')) ? String(p.page || '') : '';
  var allowed = { '': 1, home: 1, about: 1, programmes: 1, register: 1, contact: 1, login: 1 };
  return allowed[page] ? (page || 'home') : 'home';
}

/** "Back to the public site" target, passed by the static site's iframe wrapper
 *  as ?back=/ (the public site's home). Same-origin paths only — a full URL,
 *  a protocol-relative "//host" or anything with a query is rejected, so the
 *  portal can never be bounced off to a third party. */
function safeBackPath_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  if (s.charAt(0) !== '/') return '';
  if (s.indexOf('//') === 0) return '';
  if (!/^\/[A-Za-z0-9\-._~\/]*$/.test(s)) return '';
  return s;
}

/** ONE combined template. GAS_Files/index.html holds the head + styles, the
 *  login view and the public-site views (branched on the `page` binding) and
 *  one shared common block — there are no include() files, so scriptlets only
 *  ever evaluate in a file GAS can see. Resolve case-insensitively; fail with
 *  an actionable message. */
function template_() {
  var candidates = ['index', 'Index', 'index.html'];
  for (var i = 0; i < candidates.length; i++) {
    try { return HtmlService.createTemplateFromFile(candidates[i]); } catch (err) {}
  }
  var fb = { msg: 'No HTML file found for "index". In the Apps Script editor: File → New → HTML file, name it exactly "index", then paste PG_Portal/GAS_Files/index.html.' };
  return {
    evaluate: function () {
      return HtmlService.createHtmlOutput(
        '<div style="font-family:sans-serif;padding:40px;max-width:560px;margin:auto">' +
        '<h2 style="color:#14532d">Setup needed</h2><p>' + fb.msg + '</p></div>'
      ).setTitle('Postgraduate Journey — Setup');
    }
  };
}

function publicAnnouncementsJsonp_(p) {
  var cb = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(String((p && p.callback) || '')) ? String(p.callback) : '';
  var payload = JSON.stringify({ ok: true, items: publicAnnouncementItems_(), updatedAt: nowIso_() });
  var out = cb ? (cb + '(' + payload + ');') : payload;
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/** JSONP wrapper of the faculty/department list for the static copy of the registration page. */
function publicFacDepJsonp_(p) {
  var cb = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(String((p && p.callback) || '')) ? String(p.callback) : '';
  var payload;
  try { var d = readFacDep_(); payload = { ok: true, faculties: d.faculties, map: d.map }; }
  catch (err) { payload = { ok: false, error: String((err && err.message) || err) }; }
  var json = JSON.stringify(payload);
  return ContentService.createTextOutput(cb ? (cb + '(' + json + ');') : json).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/** JSONP wrapper of api_publicEnquiry — lets the static (Cloudflare) copy of the
 *  public Contact page send enquiries cross-origin. Same validation, rate limit
 *  and portal-bell delivery; returns {ok:true,message} or {ok:false,error} in the callback. */
function publicEnquiryJsonp_(p) {
  var cb = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/.test(String((p && p.callback) || '')) ? String(p.callback) : '';
  var payload;
  try {
    payload = api_publicEnquiry(p.name, p.email, p.message, p.token);
  } catch (err) {
    payload = { ok: false, error: String((err && err.message) || err) };
  }
  var json = JSON.stringify(payload);
  var out = cb ? (cb + '(' + json + ');') : json;
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function onOpen() {
  try {
    var eff = Session.getEffectiveUser().getEmail(), act = Session.getActiveUser().getEmail();
    if (!eff || eff !== act) return;
    SpreadsheetApp.getUi().createMenu('Postgraduate Journey')
      .addItem('Set up tabs & seed', 'setUp')
      .addItem('Create Drive folders for uploads', 'setupDriveFolders')
      .addItem('Check Drive folders (report only)', 'checkDriveFolders')
      .addItem('Install scheduled jobs (reminders, digests, backup)', 'installAllTriggers')
      .addToUi();
  } catch (e) { /* not container-bound */ }
}

/* =========================== 16. EXAMINATION WORKFLOW (v2) =========================== */
/* Journey: 4 Title Approval -> 5 Proposal -> 6 Defence Readiness -> 7 Proposal Defence -> 8 Progress Report Intent ->
 * 9 Internal Examiner Assignment -> 10 Progress Presentation (PPTX, the first internal examination) ->
 * 10b Second Internal Examination (PhD only; the PG Coordinator records the outcome) ->
 * 11 Final Examination Intent -> 12 Thesis Submission -> 13 External Examiner Assignment -> 14 Examiners Comments ->
 * 15 Final Compliance -> 16 Signed Copies and Completion.
 * Existing students keep their stored stage labels: 10b was inserted without renumbering 11-16, so no data migration
 * is required for this change. migrateJourneyStagesV2() remains the run-once migration from the older 15-stage list. */

var RESTRICTED_TYPES = ['Proposal Defence Presentation (PPTX)', 'Progress Presentation (PPTX)', 'Progress Presentation (PPTX) (Second Internal)'];  // student + PG Coordinator + HoD + Submission Inspector only
var PAYMENT_TYPES = ['Receipt of Fees', 'Evidence of Payment for Examination'];   // student + PG Coordinator + HoD only
var RESTRICTED_VIEWERS = ['PG_Coordinator', 'Submission_Inspector', 'HoD'];
var PAYMENT_VIEWERS = ['PG_Coordinator', 'HoD'];
function isPaymentType_(type) { return PAYMENT_TYPES.indexOf(String(type || '')) !== -1; }
function isRestrictedType_(type) { return RESTRICTED_TYPES.indexOf(String(type || '')) !== -1 || isPaymentType_(type); }
function restrictedViewersFor_(type) { return isPaymentType_(type) ? PAYMENT_VIEWERS : RESTRICTED_VIEWERS; }
/** Documents an examiner may be given: the Progress Report (Internal Examiner) and the Final Thesis/Dissertation (External Examiner). Nothing else. */
var EXAMINER_DOC_TYPES = ['Progress Report', 'Progress Report (Second Internal)', 'Final Thesis/Dissertation'];
/** Files that must NEVER be "anyone with the link": the restricted/payment files, the Plagiarism Certificate and the examiner documents.
 *  They are private in Drive and shared only with named people (see accessPlanFor_ and the examiner grants). */
var LOCKED_EXTRA_TYPES = ['Plagiarism Certificate'].concat(EXAMINER_DOC_TYPES);
function isLockedFileType_(type) { return isRestrictedType_(type) || LOCKED_EXTRA_TYPES.indexOf(String(type || '')) !== -1; }
function lockFile_(file) { try { file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) { Logger.log('lockFile_: ' + e); } }
/** One place decides the format of every document type. Word = doc/docx, PowerPoint = pptx, PDF = pdf.
  * Legacy types keep their old permissive rule; the new spec-listed types are strict. */
var DOC_EXTS_ = ['doc', 'docx'], PDF_EXTS_ = ['pdf'], PPT_EXTS_ = ['pptx'];
/** Legacy rows keep their old permissive rule; every live type is derived from DOCUMENT_CONFIG.formats. */
var LEGACY_UPLOAD_EXTS_BY_TYPE_ = {
  'Internal Examiner and Other Observations': DOC_EXTS_,
  'Internal Examiner and Other Observations (Second Internal)': DOC_EXTS_,
  'External Examiner Comments': DOC_EXTS_, 'Examiner Report': DOC_EXTS_,
  'Research Plan Form': PDF_EXTS_, 'Seminar Presentation': PPT_EXTS_
};
function allowedUploadExts_(type) {
  var doc = documentByType_(type);
  if (doc && doc.formats && doc.formats.length) return doc.formats.slice();
  return LEGACY_UPLOAD_EXTS_BY_TYPE_[String(type || '')] || DOC_EXTS_;
}
function checkUploadKind_(type, ext) {
  ext = String(ext || '').toLowerCase();
  var allowed = allowedUploadExts_(type);
  if (allowed.indexOf(ext) === -1) {
    var want = allowed.length === 1 && allowed[0] === 'pptx' ? 'a PowerPoint (.pptx) file' :
      allowed.length === 1 && allowed[0] === 'pdf' ? 'a PDF (.pdf) file' :
      allowed.length && allowed.every(function (e) { return DOC_EXTS_.indexOf(e) > -1; }) ? 'a Word (.doc or .docx) file' :
      'a PDF, DOC or DOCX file';
    throw new Error('Upload ' + want + ' for \u201C' + String(type || 'this document') + '\u201D.');
  }
}
/** Pasted links must be real, readable Drive files with the format required by the catalogue. */
/** A pasted Drive link is opened and shared with supervisors by the portal's own authority, so the file must really be the student's:
 *  its name starts with their registration number (every file the portal stored for them does), or the Google account that owns it
 *  is the student's registered email. Every Drive link in the text is checked, not only the first. */
function assertDriveFileBelongsTo_(f, user) {
  var reg = String((user && user.regNumber) || '').replace(/[\/\\]/g, '-'), name = '', owner = '';
  try { name = String(f.getName() || ''); } catch (e) {}
  if (reg && name.toLowerCase().indexOf((reg + '_').toLowerCase()) === 0) return;
  try { var o = f.getOwner(); owner = o ? String(o.getEmail() || '').toLowerCase() : ''; } catch (e2) {}
  var mine = String((user && user.email) || '').trim().toLowerCase();
  if (owner && mine && owner === mine) return;
  throw new Error('That Drive file does not belong to you. Upload the file here instead, or paste a link to a file owned by the Google account that matches your registered email address.');
}
function assertUploadLinkKind_(type, url, user) {
  var id = parseDriveFileId_(url);
  if (!id) throw new Error('Paste a Google Drive file link (drive.google.com or docs.google.com).');
  if (user) fileIdsFromUrls_(url).forEach(function (fid) {
    var ff; try { ff = DriveApp.getFileById(fid); } catch (err0) { throw new Error('The Drive link could not be opened by the portal. Upload the file here instead.'); }
    assertDriveFileBelongsTo_(ff, user);
  });
  var f, name, mime;
  try { f = DriveApp.getFileById(id); name = f.getName(); mime = String(f.getMimeType() || ''); }
  catch (err) { throw new Error('The Drive link could not be opened by the portal. Upload the file here instead.'); }
  if (/^application\/vnd\.google-apps\./.test(mime) || mime === 'application/vnd.google-apps.folder')
    throw new Error('Upload a real file, not a Google Docs/Slides/Sheets item or folder. In Google Docs use File \u2192 Download, then upload the downloaded file.');
  var dot = name.lastIndexOf('.'), ext = dot > -1 ? name.slice(dot + 1).toLowerCase() : '';
  if (!ext) { for (var k in SUB_MIME_BY_EXT) if (SUB_MIME_BY_EXT[k] === mime) { ext = k; break; } }
  if (!ext) throw new Error('Upload a file with a recognisable extension (' + allowedUploadExts_(type).join(', ') + ').');
  checkUploadKind_(type, ext);
  var want = SUB_MIME_BY_EXT[ext];   // Drive's own MIME type must agree with the extension
  var family = { doc: ['application/msword', SUB_MIME_BY_EXT.docx], docx: [SUB_MIME_BY_EXT.docx, 'application/msword'] };
  var okMimes = (family[ext] || [want]).concat(['application/octet-stream']);
  if (want && okMimes.indexOf(mime) === -1) throw new Error('Upload a genuine ' + ext.toUpperCase() + ' file; the linked file is not one (it is ' + mime + ').');
}
/** The client-supplied MIME type is only a hint: check the actual bytes before creating a Drive file. */
function assertMagicBytes_(ext, bytes) {
  ext = String(ext || '').toLowerCase();
  var b = function (i) { return bytes && bytes.length > i ? bytes[i] & 255 : -1; }, hex = function (a) {
    return a.map(function (i) { var v = b(i); return v < 0 ? '' : ('0' + v.toString(16)).slice(-2); }).join('');
  }, sig = function (s) {
    var out = ''; for (var i = 0; i < s.length; i++) out += ('0' + s.charCodeAt(i).toString(16)).slice(-2); return out;
  };
  var ok = false;
  if (ext === 'pdf') ok = hex([0, 1, 2, 3, 4]) === sig('%PDF-');
  else if (ext === 'doc') ok = hex([0, 1, 2, 3, 4, 5, 6, 7]) === 'd0cf11e0a1b11ae1';
  else if (ext === 'docx' || ext === 'pptx') ok = hex([0, 1, 2, 3]) === '504b0304' || hex([0, 1, 2, 3]) === '504b0506';
  else if (ext === 'jpg' || ext === 'jpeg') ok = hex([0, 1, 2]) === 'ffd8ff';
  else if (ext === 'png') ok = hex([0, 1, 2, 3, 4, 5, 6, 7]) === '89504e470d0a1a0a';
  else ok = true;
  if (!ok) throw new Error('That file does not match its extension. Upload a genuine ' + ext.toUpperCase() + ' file.');
}
/** docx / pptx are zip packages: confirm the package holds the part that makes it a Word / PowerPoint file. */
function assertOfficePackage_(ext, bytes) {
  ext = String(ext || '').toLowerCase();
  var need = ext === 'docx' ? 'word/document.xml' : ext === 'pptx' ? 'ppt/presentation.xml' : '';
  if (!need) return;
  var names = [];
  try { names = Utilities.unzip(Utilities.newBlob(bytes, 'application/zip', 'x.zip')).map(function (b) { return String(b.getName()); }); }
  catch (e) { throw new Error('That ' + ext.toUpperCase() + ' file is damaged or is not a genuine Office file.'); }
  if (names.indexOf(need) === -1) throw new Error('That file is not a genuine ' + ext.toUpperCase() + ' document. Upload the original Word / PowerPoint file.');
}
function templatesFor_() {
  var t = {}; Object.keys(CFG.TEMPLATES).forEach(function (k) { t[k] = CFG.TEMPLATES[k]; });
  var d = String(getSetting_('TEMPLATE_PROPOSAL_DEFENCE_FORM', '') || '').trim(), p = String(getSetting_('TEMPLATE_PROGRESS_PPTX', '') || '').trim();
  if (d) t['Proposal Defence Form'] = d;
  t['Progress Presentation Template'] = p;   // no silent fallback: an unset key shows "not provided" in Downloads
  return t;
}

/* ---- stage helpers ---- */
/** PhD-only stages are identified by programme, never by the presence of an examiner or a submission type. */
function isPhd_(programme) { return /phd/i.test(String(programme || '')); }
function stageIdx_(s) { return CFG.JOURNEY_STAGES.indexOf(String(s || '')); }
function advanceStageTo_(stu, target, why) {
  if (!stu || stageIdx_(target) < 0 || stageIdx_(target) <= stageIdx_(stu.currentStage)) return '';
  updateRow_('Students', stu.id, { currentStage: target, updatedAt: nowIso_() });
  stu.currentStage = target;
  logAudit_('system', 'auto', 'AUTO_STAGE', stu.regNumber, target + (why ? ' (' + why + ')' : ''));
  try { stageEntered_(stu, target); } catch (e) { Logger.log('stageEntered_: ' + e); }
  return target;
}
function notifyHoDs_(subject, text) {
  noteRoleUsers_(['HoD'], subject, text);
}
/** Called whenever a student's stage moves forward (auto or by approval). */
function stageEntered_(stu, stage) {
  var who = fullNameOf_(stu) + ' (' + stu.regNumber + ')';
  if (stage === S_.INT_EXAM) {
    var t = who + ' has an approved progress-report intent. Assign an Internal Examiner (from another department) in Overview & Reports \u2192 Examiner assignment.';
    notifyCoordinators_('Assign Internal Examiner \u2014 ' + stu.regNumber, t, t); notifyHoDs_('Assign Internal Examiner \u2014 ' + stu.regNumber, t);
  } else if (stage === S_.EXT_EXAM) {
    var t2 = who + '\u2019s thesis/dissertation passed inspection. Assign an External Examiner (academic staff of another university) in Overview & Reports \u2192 Examiner assignment.';
    notifyCoordinators_('Assign External Examiner \u2014 ' + stu.regNumber, t2, t2); notifyHoDs_('Assign External Examiner \u2014 ' + stu.regNumber, t2);
  } else if (stage === S_.DEFENCE) {
    notifyCoordinators_('Proposal defence \u2014 ' + stu.regNumber, who + ' is cleared for the proposal defence. Record the outcome after the defence.', who + ' is cleared for the proposal defence. Record the outcome in Overview & Reports \u2192 Pipeline.');
  } else if (stage === S_.SECOND_INTERNAL) {
    notifyCoordinators_('Second internal examination \u2014 ' + stu.regNumber, who + ' has completed the first internal examination and is waiting for the PhD-only second internal examination. Record the outcome in the coordinator dashboard.', who + ' is waiting for the PhD-only second internal examination. Record the outcome in the PG Coordinator dashboard.');
  }
}

/* ---- alerts when key documents are uploaded ---- */
var ALERT_TYPES = { 'Research Proposal': 'Research Proposal', 'Signed Proposal Defence Form': 'Signed Proposal Defence Form', 'Final Thesis/Dissertation': 'Thesis/Dissertation for External Examination' };
function afterSubmissionSent_(sub) {
  try { notifyUploadRecipients_(sub); } catch (e) { Logger.log('upload alert: ' + e); }
  try { notifyPptxRecipients_(sub); } catch (e) { Logger.log('pptx alert: ' + e); }
  try { checkFinalPackage_(sub.regNumber); } catch (e) { Logger.log('final package: ' + e); }
}
/** PG Coordinator(s), Submission Inspector(s), Main + Co-supervisor: in-app notice and email. They also get Drive access (shareSubmissionFiles_). */
function notifyUploadRecipients_(sub) {
  if (!sub || !ALERT_TYPES[sub.type] || String(sub.status) === 'Draft') return;
  var stu = studentByReg_(sub.regNumber);
  var who = (stu ? fullNameOf_(stu) + ' ' : '') + '(' + sub.regNumber + ')', label = ALERT_TYPES[sub.type], targets = {};
  var add = function (u) { if (u && toBool_(u.active) && String(u.status) === 'Approved') targets[String(u.regNumber)] = { email: String(u.email || ''), name: u.fullName || '' }; };
  readTable_('Users').forEach(function (u) { if (u.role === 'PG_Coordinator' || u.role === 'Submission_Inspector') add(u); });
  if (stu) supervisorIdsFor_(stu).forEach(function (id) { if (id) add(staffUserFor_(id)); });
  Object.keys(targets).forEach(function (reg) {
    addNote_(reg, 'New upload: ' + label + ' \u2014 ' + who);
    var t = targets[reg];
    if (EMAIL_RE.test(t.email)) { try { sendPortalMail_({ to: t.email, subject: 'New upload: ' + label + ' \u2014 ' + sub.regNumber, body: 'Dear ' + (t.name || 'Colleague') + ',\n\n' + who + ' has uploaded: ' + label + '. Open it from your portal (Submissions) to view or download.\n\n' + CFG.APP_NAME }); } catch (e) { Logger.log(e); } }
  });
}
/** The progress-presentation PPTX alerts the Coordinator(s), HoD and Inspector(s) ONLY; receipt / proof of payment alerts the Coordinator(s) and HoD ONLY. */
function notifyPptxRecipients_(sub) {
  if (!sub || !isRestrictedType_(sub.type) || String(sub.status) === 'Draft') return;
  var stu = studentByReg_(sub.regNumber), who = (stu ? fullNameOf_(stu) + ' ' : '') + '(' + sub.regNumber + ')';
  var pay = isPaymentType_(sub.type), viewers = restrictedViewersFor_(sub.type);
  readTable_('Users').filter(function (u) { return viewers.indexOf(u.role) !== -1 && toBool_(u.active) && String(u.status) === 'Approved'; }).forEach(function (u) {
    addNote_(u.regNumber, (pay ? sub.type + ' uploaded: ' : 'Progress presentation (PPTX) uploaded for checking: ') + who);
    if (EMAIL_RE.test(String(u.email || ''))) { try { sendPortalMail_({ to: u.email, subject: (pay ? 'New upload: ' + sub.type : 'Progress presentation to check') + ' \u2014 ' + sub.regNumber,
      body: pay ? who + ' has uploaded: ' + sub.type + '. Open the portal Submissions page to view or download it.\n\n' + CFG.APP_NAME
        : who + ' has uploaded the progress presentation (PPTX). Open Submissions Review to view, download, and approve or return it against the standard.\n\n' + CFG.APP_NAME }); } catch (e) {} }
  });
}
/** Stage 14 -> 15: the External Examiner must have scored, and the student must supply the response and clean copy. */
var FINAL_PACKAGE_TYPES = ['Comment-by-Comment Response (External Examiner)', 'Final Correction', 'External Examiner Assessment'];
function finalPackageStatus_(reg) {
  var studentTypes = FINAL_PACKAGE_TYPES.slice(0, 2);
  var subs = filterWhere_('Submissions', function (s) { return String(s.regNumber) === String(reg) && String(s.status) !== 'Draft' && String(s.status) !== 'Rejected'; }), done = {};
  studentTypes.forEach(function (t) { done[t] = subs.some(function (s) { return s.type === t; }); });
  var fb = examinerFeedbackForStudent_(reg);
  done['External Examiner Assessment'] = !!(fb.external && (fb.external.submittedAt || fb.external.status === 'Feedback received'));
  return { required: FINAL_PACKAGE_TYPES, done: done, complete: FINAL_PACKAGE_TYPES.every(function (t) { return done[t]; }) };
}
function checkFinalPackage_(reg) {
  var stu = studentByReg_(reg);
  if (!stu || stageIdx_(stu.currentStage) !== stageIdx_(S_.COMMENTS) || !finalPackageStatus_(reg).complete) return;
  if (!advanceStageTo_(stu, S_.FINAL_COMPLIANCE, 'external assessment and all corrections submitted')) return;
  var t = fullNameOf_(stu) + ' (' + reg + ') has the External Examiner\u2019s assessment, the comment-by-comment response and the corrected clean copy. Final compliance check can start.';
  notifyCoordinators_('Final compliance \u2014 ' + reg, t, t);
  readTable_('Users').filter(function (u) { return u.role === 'Submission_Inspector' && toBool_(u.active); }).forEach(function (u) { addNote_(u.regNumber, 'Final compliance check: ' + fullNameOf_(stu) + ' (' + reg + ')'); });
  supervisorIdsFor_(stu).forEach(function (id) { var u = id && staffUserFor_(id); if (u) addNote_(u.regNumber, 'Please endorse the final corrections: ' + fullNameOf_(stu) + ' (' + reg + ')'); });
  notifyStudent_(reg, 'Final compliance check started', 'The External Examiner\u2019s assessment, your response and your corrected clean copy are in. Your supervisors, the Submission Inspector and the PG Coordinator now run the final compliance check.');
}

/* ---- title / readiness / intents: finishing an approval that needs no PG Coordinator step ---- */
function intentAutoComplete_(r, stu, user, now) {
  var applied = presentationIntentApplyStage_(stu, r.kind);
  var patch = { coordinatorStatus: 'Not Required' }; if (applied) patch.stageApplied = applied;
  updateRow_('PresentationIntents', r.id, patch);
  if (r.kind === 'Title Approval') {
    var main = stu.mainSupervisorId ? findById_('Staff', stu.mainSupervisorId) : null;
    var mainName = main ? main.fullName : 'Main Supervisor';
    updateRow_('Students', stu.id, { thesisTitle: r.title, titleStatus: 'Confirmed', titleConfirmedBy: 'Main Supervisor: ' + mainName, titleConfirmedAt: now, titleUpdatedAt: now });
    notifyStudent_(r.regNumber, 'Thesis title approved', 'Your title was approved by your Main Supervisor (' + mainName + '):\n' + r.title + '\nIt is now locked until the thesis stage.' + (applied ? '\nYour stage is now: ' + applied + '.' : ''));
    var t = fullNameOf_(stu) + ' (' + stu.regNumber + ') title approved by Main Supervisor (' + mainName + '): ' + r.title;
    notifyCoordinators_('Thesis title approved \u2014 ' + stu.regNumber, t, t); notifyHoDs_('Thesis title approved \u2014 ' + stu.regNumber, t);
  } else {
    notifyStudent_(r.regNumber, 'Request approved', 'Your ' + r.kind + ' request was approved by your Main Supervisor.' + (applied ? '\nYour stage is now: ' + applied + '.' : ''));
  }
  logAudit_(user.id, user.regNumber, 'INTENT_COMPLETE', r.id, r.kind + (applied ? ' -> ' + applied : ''));
}

/* ---- proposal defence outcome (PG Coordinator) ---- */
function api_recordProposalDefence_l(token, reg, outcome, note) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can record the defence outcome.');
  if (['Passed', 'Passed with corrections', 'Not passed'].indexOf(outcome) === -1) throw new Error('Choose an outcome.');
  var stu = studentByReg_(reg); if (!stu) throw new Error('Student not found.');
  if (String(stu.currentStage) !== S_.DEFENCE) throw new Error('This student is not at the Proposal Defence stage.');
  note = String(note || '').trim().slice(0, 800);
  if (outcome !== 'Passed' && !note) throw new Error('Add a note (corrections required, or reason).');
  var moved = outcome === 'Not passed' ? '' : advanceStageTo_(stu, S_.PROG_INTENT, 'proposal defence ' + outcome.toLowerCase());
  logAudit_(user.id, user.regNumber, 'PROPOSAL_DEFENCE', reg, outcome + (note ? ': ' + note : ''));
  notifyStudent_(reg, 'Proposal defence outcome: ' + outcome, 'The PG Coordinator recorded your proposal defence as \u201C' + outcome + '\u201D.' + (note ? '\n' + note : '') + (moved ? '\nYour stage is now: ' + moved + '.' : '\nYou remain at the Proposal Defence stage.'));
  supervisorIdsFor_(stu).forEach(function (id) { var u = id && staffUserFor_(id); if (u) addNote_(u.regNumber, 'Proposal defence ' + outcome + ': ' + fullNameOf_(stu) + ' (' + reg + ')'); });
  return { ok: true, stage: moved || stu.currentStage };
}
function api_recordProposalDefence() { return L_(api_recordProposalDefence_l, arguments); }

/* ---- Second internal examination outcome (PhD only, PG Coordinator) ----
 *  Stage 10b is a PhD-only gate between the shared first internal examination (stage 10) and stage 11.
 *  MSc/MPhil students never enter it: approving their progress presentation moves them straight to stage 11. */
function api_recordSecondInternal_l(token, reg, outcome, note) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can record the second internal examination outcome.');
  if (['Passed', 'Passed with corrections', 'Not passed'].indexOf(outcome) === -1) throw new Error('Choose an outcome.');
  var stu = studentByReg_(reg); if (!stu) throw new Error('Student not found.');
  if (!isPhd_(stu.programme)) throw new Error('The second internal examination is a PhD-only stage.');
  if (String(stu.currentStage) !== S_.SECOND_INTERNAL) throw new Error('This student is not at the Second Internal Examination stage.');
  note = String(note || '').trim().slice(0, 800);
  if (outcome !== 'Passed' && !note) throw new Error('Add a note (corrections required, or reason).');
  var moved = outcome === 'Not passed' ? '' : advanceStageTo_(stu, S_.FINAL_INTENT, 'second internal examination ' + outcome.toLowerCase());
  logAudit_(user.id, user.regNumber, 'SECOND_INTERNAL', reg, outcome + (note ? ': ' + note : ''));
  notifyStudent_(reg, 'Second internal examination outcome: ' + outcome, 'The PG Coordinator recorded your PhD second internal examination as \u201C' + outcome + '\u201D.' + (note ? '\n' + note : '') + (moved ? '\nYour stage is now: ' + moved + '.' : '\nYou remain at the Second Internal Examination stage.'));
  supervisorIdsFor_(stu).forEach(function (id) { var u = id && staffUserFor_(id); if (u) addNote_(u.regNumber, 'Second internal examination ' + outcome + ': ' + fullNameOf_(stu) + ' (' + reg + ')'); });
  return { ok: true, stage: moved || stu.currentStage };
}
function api_recordSecondInternal() { return L_(api_recordSecondInternal_l, arguments); }

/* ---- Examiners: assignment (Coordinator / HoD), login role, assessment ---- */
var HOME_DEPT_RE = /physics/i, HOME_UNI_RE = /(university of abuja|uniabuja)/i;
var ASSESSMENT_CRITERIA = {
  Internal: ['Clarity of research problem and objectives', 'Progress and results to date', 'Methodology and analysis', 'Quality of the presentation', 'Response to questions'],
  'Internal (Second)': ['Clarity of research problem and objectives', 'Progress and results to date', 'Methodology and analysis', 'Quality of the presentation', 'Response to questions'],
  External: ['Originality and contribution to knowledge', 'Literature review', 'Methodology and rigour', 'Results, analysis and conclusions', 'Presentation and referencing']
};
var RECOMMENDATIONS = ['Accept as submitted', 'Accept with minor corrections', 'Major corrections required', 'Re-examination required', 'Reject'];
var INTERNAL_RECS = ['Satisfactory', 'Satisfactory with recommendations', 'Needs improvement before proceeding', 'Unsatisfactory'];
function deptKey_(v) { return String(v || '').toLowerCase().replace(/department of|dept\.? of|[^a-z]/g, ''); }
function newExaminerLoginId_() {
  var max = 0; readTable_('Users').forEach(function (u) { var m = /^EXM(\d{4})$/.exec(String(u.regNumber || '')); if (m) max = Math.max(max, parseInt(m[1], 10)); });
  return 'EXM' + ('0000' + (max + 1)).slice(-4);
}
/** An assignment gives document access while it is Assigned, or when it was revoked/replaced but an authorised
 *  administrator has explicitly granted continued (read-only) access (extendedAccess = 'yes'). */
function examinerAccessActive_(x) {
  var st = String(x && x.status || '');
  return st === 'Assigned' || (st === 'Revoked' && String(x.extendedAccess || '') === 'yes');
}
function examinerRows_(user) { return readTable_('Examiners').filter(function (x) { return String(x.examLogin) === String(user.regNumber) && (['Declined', 'Revoked'].indexOf(String(x.status)) === -1 || examinerAccessActive_(x)); }); }
/** An examiner may open ONLY: the thesis/dissertation they were assigned to (External) or the student's Progress Report (Internal).
 *  Receipts, evidence of payment, the Plagiarism Certificate, the PPTX and every other upload are refused. */
function examinerMaySee_(user, sub) {
  if (isRestrictedType_(sub.type) || EXAMINER_DOC_TYPES.indexOf(String(sub.type)) === -1) return false;
  if (String(sub.status) === 'Draft') return false;
  return examinerRows_(user).some(function (x) {
    if (!examinerAccessActive_(x)) return false;
    if (x.type === 'External') return sub.type === 'Final Thesis/Dissertation' && String(x.submissionId) === String(sub.id);
    if (x.type === 'Internal (Second)') return sub.type === 'Progress Report (Second Internal)' && String(x.regNumber) === String(sub.regNumber);
    return x.type === 'Internal' && sub.type === 'Progress Report' && String(x.regNumber) === String(sub.regNumber);
  });
}
/** The submissions an examiner assignment gives access to (the same rule as examinerMaySee_). */
function examinerDocSubs_(ex) {
  if (!ex) return [];
  if (ex.type === 'External') { var s = ex.submissionId && findById_('Submissions', ex.submissionId); return s && s.type === 'Final Thesis/Dissertation' ? [s] : []; }
  var type = ex.type === 'Internal (Second)' ? 'Progress Report (Second Internal)' : 'Progress Report';
  return filterWhere_('Submissions', function (s) { return String(s.regNumber) === String(ex.regNumber) && s.type === type && String(s.status) !== 'Draft'; });
}
function examinerEachFileId_(ex, fn) { examinerDocSubs_(ex).forEach(function (s) { fileIdsFromUrls_(s.driveFileUrls).forEach(fn); }); }
function activeExaminer_(reg, type, subId) {
  return findWhere_('Examiners', function (x) { return String(x.regNumber) === String(reg) && x.type === type && (type === 'Internal' || String(x.submissionId) === String(subId)) && ['Declined', 'Revoked'].indexOf(String(x.status)) === -1; });
}
/** p = { type:'Internal'|'External', regNumber (Internal) | submissionId (External), fullName, email, rank, department, institution, dueDate }  (internal also: faculty) */
var EXAMINER_RANKS_ = ['Professor', 'Associate Professor', 'Senior Lecturer'];
function api_assignExaminer_l(token, p) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Only the PG Coordinator or HoD can assign examiners.');
  p = p || {}; if (['Internal', 'External'].indexOf(p.type) === -1) throw new Error('Choose Internal or External.');
  var sub = null, stu, replacing = p.replaceId ? findById_('Examiners', p.replaceId) : null;
  if (p.type === 'External') {
    sub = findById_('Submissions', p.submissionId); if (!sub) throw new Error('Thesis submission not found.');
    if (sub.type !== 'Final Thesis/Dissertation') throw new Error('An External Examiner is assigned to the thesis/dissertation.');
    if (String(sub.status) !== 'Approved') throw new Error('The thesis must pass the Coordinator/Inspector check (Approved) before an External Examiner is assigned.');
    stu = studentByReg_(sub.regNumber);
  } else {
    stu = studentByReg_(p.regNumber);
    if (stu && stageIdx_(stu.currentStage) < stageIdx_(S_.INT_EXAM)) throw new Error('The student\u2019s progress-report intent must be approved first (stage 9).');
  }
  if (!stu) throw new Error('Student not found.');
  if (replacing) {
    if (String(replacing.regNumber) !== String(stu.regNumber) || replacing.type !== p.type) throw new Error('The replacement does not match this assignment.');
    if (String(replacing.status) === 'Scored') throw new Error('A submitted assessment cannot be replaced.');
    if (['Revoked', 'Declined'].indexOf(String(replacing.status)) > -1) throw new Error('That assignment has already ended; it cannot be replaced again.');
    if (p.type === 'External' && String(replacing.submissionId) !== String(sub && sub.id)) throw new Error('The replacement does not match this thesis submission.');
  }
  var name = String(p.fullName || '').trim(), em = cleanEmail_(p.email), rank = String(p.rank || '').trim(), inst = String(p.institution || '').trim(), dept = String(p.department || '').trim();
  if (!validateName_(name.replace(/\./g, ''))) throw new Error('Enter the examiner\u2019s full name.');
  if (!validateEmail_(em)) throw new Error('Enter a valid email address.');
  if (EXAMINER_RANKS_.indexOf(rank) === -1) throw new Error('Choose the examiner\u2019s academic rank: Professor, Associate Professor or Senior Lecturer.');
  if (p.type === 'Internal') {
    var fac = String(p.faculty || '').trim(), fdList = readFacDep_();
    if (!fac || !fdList.map[fac]) throw new Error('Choose the examiner\u2019s faculty from the list.');
    if (fdList.map[fac].indexOf(dept) === -1) throw new Error('Choose the examiner\u2019s department from the list for that faculty.');
  }
  if (!dept) throw new Error('Enter the examiner\u2019s department.');
  if (p.type === 'Internal') {
    inst = 'University of Abuja';
    if (HOME_DEPT_RE.test(dept) || deptKey_(dept) === deptKey_(stu.department)) throw new Error('An Internal Examiner must come from a department other than ' + (stu.department || 'Physics') + '.');
  } else {
    if (!inst) throw new Error('Enter the examiner\u2019s university.');
    if (HOME_UNI_RE.test(inst) || /@uniabuja\.edu\.ng$/i.test(em)) throw new Error('An External Examiner must be an academic staff of another university.');
  }
  if (supervisorEmails_(supervisorIdsFor_(stu)).indexOf(em) !== -1) throw new Error('A supervisor of this student cannot be the examiner.');
  var active = activeExaminer_(stu.regNumber, p.type, sub && sub.id);
  if (active && (!replacing || String(active.id) !== String(replacing.id))) throw new Error('A ' + p.type + ' examiner is already assigned. Use Replace on the current assignment.');
  var login = findWhere_('Users', function (u) { return u.role === 'Examiner' && String(u.email).toLowerCase() === em; }), tempPw = '', loginId;
  if (login) { loginId = login.regNumber; updateRow_('Users', login.id, { active: true, status: 'Approved', fullName: name }); bumpSessionEpoch_(login.id); }
  else {
    if (findWhere_('Users', function (u) { return String(u.email).toLowerCase() === em; })) throw new Error('That email already belongs to a different portal account. Use another email for the examiner.');
    loginId = newExaminerLoginId_(); var salt = makeSalt_(); tempPw = genTempPassword_();
    appendRow_('Users', { regNumber: loginId, email: em, passwordHash: hashPassword_(tempPw, salt), salt: salt, role: 'Examiner', fullName: name, firstLogin: true, active: true, status: 'Approved', createdAt: nowIso_() });
  }
  var due = String(p.dueDate || '').trim();
  var r = appendRow_('Examiners', { regNumber: stu.regNumber, examinerName: name, type: p.type, email: em, score: '', comments: '', status: 'Assigned', createdAt: nowIso_(),
    submissionId: sub ? sub.id : '', institution: inst, department: dept, rank: rank, examLogin: loginId, assignedBy: user.fullName, dueDate: due, recommendation: '', scores: '', reportUrl: '', submittedAt: '', profileUrl: '', replacesId: replacing ? replacing.id : '' });
  if (replacing && p.type === 'Internal') {
    readTable_('Examiners').filter(function (x) {
      return String(x.regNumber) === String(stu.regNumber) && x.type === 'Internal (Second)' && String(x.status) === 'Assigned' && String(x.examLogin) === String(replacing.examLogin);
    }).forEach(function (x) {
      logAudit_(user.id, user.regNumber, 'EXAMINER_SECOND_CYCLE_CARRIED', stu.regNumber, 'Second-cycle assignment ' + x.id + ' moved from ' + x.examinerName + ' [' + x.examLogin + '] to ' + name + ' [' + loginId + '] by ' + user.fullName + ' on ' + nowIso_());
      updateRow_('Examiners', x.id, { examinerName: name, email: em, examLogin: loginId, institution: inst, department: dept, rank: rank });
      if (String(x.email).toLowerCase() !== em) examinerEachFileId_(x, function (fid) { revokeFileEmails_(fid, [x.email]); });
      try { examinerEachFileId_(x, function (fid) { grantFileRole_(fid, em, 'reader'); }); } catch (e) { Logger.log('second-cycle examiner share: ' + e); }
    });
  }
  if (replacing) {
    updateRow_('Examiners', replacing.id, { status: 'Revoked', revokedAt: nowIso_(), revokedBy: user.fullName, revokedByReg: user.regNumber, replacedById: r.id });
    if (String(replacing.email).toLowerCase() !== em) examinerEachFileId_(replacing, function (fid) { revokeFileEmails_(fid, [replacing.email]); });
    deactivateExaminerIfUnused_(replacing.examLogin);
  }
  try { examinerEachFileId_(r, function (id) { grantFileRole_(id, em, 'reader'); }); } catch (e) { Logger.log('examiner share: ' + e); }   // the thesis (External) or the Progress Report (Internal): nothing else
  var what = p.type === 'Internal' ? 'read the student\u2019s progress report (open it from My Assignments in the portal) and assess the progress presentation at the departmental seminar (the slides are not shared with examiners)' : 'read and assess the thesis/dissertation';
  var coordMail = coordinatorEmail_(), subj = 'Examiner appointment \u2014 ' + stu.programme + ' ' + p.type + ' examination';
  var body = 'Dear ' + name + ',\n\nYou have been appointed ' + p.type + ' Examiner for ' + fullNameOf_(stu) + ' (' + stu.programme + ', ' + DEPT_ADDRESS + '). Please ' + what + '.\n\n' +
    'Portal: ' + PORTAL_LOGIN_URL_ + '\nLogin ID: ' + loginId + '\n' + (tempPw ? 'Temporary password: ' + tempPw + '\n(You will be asked to set a new password at first login.)\n' : 'Use your existing examiner password.\n') +
    (due ? '\nPlease submit your assessment by ' + due + '.' : '') + '\n\nSign in, open "My Assignments" and submit your assessment.\n\nDO NOT REPLY to this email. For any question, write to the PG Coordinator at ' + coordMail + '.\n\n' + CFG.APP_NAME;
  var exRows = [['Portal', PORTAL_LOGIN_URL_], ['Login ID', loginId], [tempPw ? 'Temporary password' : 'Password', tempPw || 'Use your existing examiner password']];
  if (due) exRows.push(['Assessment due', due]);
  var exHtml = '<h2 style="color:#14532d;margin:0 0 4px;font-size:18px">' + escHtml_(CFG.APP_NAME) + '</h2>' +
    '<p style="color:#66756f;margin:0 0 16px;font-size:13px">' + escHtml_(p.type) + ' Examiner appointment</p>' +
    '<p style="margin:0 0 12px">Dear ' + escHtml_(name) + ', you have been appointed <strong>' + escHtml_(p.type) + ' Examiner</strong> for ' + escHtml_(fullNameOf_(stu)) + ' (' + escHtml_(stu.programme) + ', ' + escHtml_(DEPT_ADDRESS) + '). Please ' + escHtml_(what) + '.</p>' +
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:14px">' +
    exRows.map(function (r) {
      var val = r[0] === 'Portal' ? '<a href="' + escHtml_(r[1]) + '" style="color:#14532d;font-weight:600">' + escHtml_(r[1]) + '</a>' : escHtml_(String(r[1]));
      return '<tr><td style="padding:6px 8px;border:1px solid #e2e8e4;background:#f4f7f5;color:#14532d;white-space:nowrap"><strong>' + escHtml_(r[0]) + '</strong></td><td style="padding:6px 8px;border:1px solid #e2e8e4' + (r[0] === 'Login ID' || r[0] === 'Temporary password' ? ';font-family:monospace' : '') + '">' + val + '</td></tr>';
    }).join('') + '</table>' +
    '<p style="color:#66756f;font-size:13px;margin-top:12px">' + (tempPw ? 'You will be asked to set a new password at first login. ' : '') + 'Sign in, open &ldquo;My Assignments&rdquo; and submit your assessment.</p>' +
    '<p style="margin:12px 0 0;font-size:13px"><strong>Please do not reply to this email.</strong> For any question, write to the PG Coordinator at <a href="mailto:' + escHtml_(coordMail) + '" style="color:#14532d;font-weight:600">' + escHtml_(coordMail) + '</a>.</p>';
  try { sendPortalMail_({ to: em, subject: subj, body: body, htmlBody: exHtml, contactEmail: coordMail, contactLabel: 'the PG Coordinator' }); } catch (e) { Logger.log('examiner mail: ' + e); }
  var hadPrevious = readTable_('Examiners').some(function (x) {
    return String(x.regNumber) === String(stu.regNumber) && x.type === p.type && String(x.id) !== String(r.id);
  });
  notifyStudent_(stu.regNumber, hadPrevious ? 'Examiner reassigned' : 'Examiner assigned',
    (hadPrevious ? 'A new ' : 'An ') + p.type + ' examiner has been ' + (hadPrevious ? 'appointed in place of the previous one' : 'appointed for your examination') +
    (hadPrevious ? '. The previous examiner no longer has access' : '') + '. Examiner identities are kept confidential.');
  var t = user.fullName + ' assigned ' + name + ' (' + (p.type === 'External' ? inst + ', ' : '') + dept + ') as ' + p.type + ' examiner for ' + stu.regNumber + '.';
  notifyCoordinators_('Examiner assigned \u2014 ' + stu.regNumber, t, t); if (user.role !== 'HoD') notifyHoDs_('Examiner assigned \u2014 ' + stu.regNumber, t);
  supervisorIdsFor_(stu).forEach(function (id) { var u = id && staffUserFor_(id); if (u) addNote_(u.regNumber, p.type + ' examiner assigned to ' + fullNameOf_(stu) + ': ' + name); });
  if (p.type === 'Internal') advanceStageTo_(stu, S_.PRESENT, 'internal examiner assigned');
  logAudit_(user.id, user.regNumber, 'ASSIGN_EXAMINER', stu.regNumber, p.type + ': ' + name + ' [' + loginId + ']');
  if (replacing) logAudit_(user.id, user.regNumber, 'REPLACE_EXAMINER', stu.regNumber, p.type + ': ' + replacing.examinerName + ' [' + replacing.examLogin + '] (originally assigned ' + (replacing.createdAt || '?') + ' by ' + (replacing.assignedBy || '?') + ') replaced by ' + name + ' [' + loginId + '] on ' + nowIso_() + ' by ' + user.fullName + '; assignment ' + replacing.id + ' -> ' + r.id);
  return { id: r.id, loginId: loginId, newAccount: !!tempPw };
}
function api_assignExaminer() { return L_(api_assignExaminer_l, arguments); }
/** One-step replacement: revoke the current assignment and appoint the new examiner in the same locked call. */
function api_replaceExaminer_l(token, id, p) {
  var old = findById_('Examiners', id);
  if (!old) throw new Error('Examiner record not found.');
  p = p || {}; p.replaceId = id;
  return api_assignExaminer_l(token, p);
}
function api_replaceExaminer() { return L_(api_replaceExaminer_l, arguments); }
function deactivateExaminerIfUnused_(loginId) {
  if (!loginId || readTable_('Examiners').some(function (x) { return String(x.examLogin) === String(loginId) && examinerAccessActive_(x); })) return;
  var u = userByRegExact_(loginId); if (u) { updateRow_('Users', u.id, { active: false }); bumpSessionEpoch_(u.id); }
}

/** PhD second internal cycle: a separate assessment row (no new sheet columns) for the same Internal Examiner.
 *  It is created only at stage 10b and only after a first Internal Examiner assignment exists. */
function api_assignSecondInternal_l(token, reg) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator'], 'Only the PG Coordinator can open the second internal examination.');
  var stu = studentByReg_(reg); if (!stu) throw new Error('Student not found.');
  if (!isPhd_(stu.programme)) throw new Error('The second internal examination is PhD-only.');
  if (String(stu.currentStage) !== S_.SECOND_INTERNAL) throw new Error('This student is not at the second internal examination stage.');
  var existing = findWhere_('Examiners', function (x) { return String(x.regNumber) === String(stu.regNumber) && x.type === 'Internal (Second)' && ['Declined', 'Revoked'].indexOf(String(x.status)) === -1; });
  if (existing) throw new Error('The second internal examiner has already been assigned.');
  var first = readTable_('Examiners').filter(function (x) { return String(x.regNumber) === String(stu.regNumber) && x.type === 'Internal' && ['Declined', 'Revoked'].indexOf(String(x.status)) === -1; })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })[0];
  if (!first) throw new Error('Assign the first Internal Examiner before opening the second cycle.');
  var r = appendRow_('Examiners', {
    regNumber: stu.regNumber, examinerName: first.examinerName, type: 'Internal (Second)', email: first.email,
    score: '', comments: '', status: 'Assigned', createdAt: nowIso_(), submissionId: '', institution: first.institution || 'University of Abuja',
    department: first.department, rank: first.rank, examLogin: first.examLogin, assignedBy: user.fullName, dueDate: '',
    recommendation: '', scores: '', reportUrl: '', submittedAt: '', profileUrl: ''
  });
  examinerEachFileId_(r, function (id) { try { grantFileRole_(id, first.email, 'reader'); } catch (e) { Logger.log('second examiner share: ' + e); } });
  notifyStudent_(stu.regNumber, 'Second internal examiner assigned', 'An Internal Examiner has been assigned for your PhD second internal examination. Examiner identities are kept confidential. The second progress report is now available on your examiner\u2019s dashboard.');
  addNote_(first.examLogin, 'You have been assigned a PhD second internal examination for ' + fullNameOf_(stu) + ' (' + stu.regNumber + '). Open My Assignments to submit your assessment.');
  logAudit_(user.id, user.regNumber, 'ASSIGN_SECOND_INTERNAL', stu.regNumber, 'Cycle 2 opened from first internal assignment ' + first.id);
  return { id: r.id, loginId: first.examLogin };
}
function api_assignSecondInternal() { return L_(api_assignSecondInternal_l, arguments); }

function api_revokeExaminer_l(token, id) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'You cannot revoke examiners.');
  var ex = findById_('Examiners', id); if (!ex) throw new Error('Examiner record not found.');
  if (String(ex.status) === 'Scored') throw new Error('This examiner has already submitted an assessment.');
  updateRow_('Examiners', id, { status: 'Revoked', revokedAt: nowIso_(), revokedBy: user.fullName, revokedByReg: user.regNumber });
  examinerEachFileId_(ex, function (fid) { revokeFileEmails_(fid, [ex.email]); });
  deactivateExaminerIfUnused_(ex.examLogin);
  notifyStudent_(ex.regNumber, 'Examiner assignment changed', 'A previously assigned ' + ex.type + ' examiner has been withdrawn from your examination. Their access to your documents has ended; you will be told when a replacement is appointed.');
  logAudit_(user.id, user.regNumber, 'REVOKE_EXAMINER', ex.regNumber, ex.type + ': ' + ex.examinerName + ' [' + ex.examLogin + '] (originally assigned ' + (ex.createdAt || '?') + ' by ' + (ex.assignedBy || '?') + ') revoked by ' + user.fullName + ' on ' + nowIso_()); return { ok: true };
}
function api_revokeExaminer() { return L_(api_revokeExaminer_l, arguments); }

/** Full assignment history for one student (PG Coordinator / HoD): original assignment, every reassignment or revocation,
 *  who did it and when, and any continued-access decision. Rows are never deleted, so the chain is permanent. */
function api_getExaminerHistory(token, regNumber, kind) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Access denied.');
  var reg = String(regNumber || '').trim(); if (!studentByReg_(reg)) throw new Error('Student not found.');
  var k = String(kind || '');
  return readTable_('Examiners').filter(function (x) { return String(x.regNumber) === reg && (!k || String(x.type).indexOf(k) === 0); })
    .sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); })
    .map(function (x) {
      return { id: x.id, type: x.type, examinerName: x.examinerName, rank: x.rank || '', department: x.department || '', institution: x.institution || '',
        email: x.email || '', loginId: x.examLogin || '', status: x.status, assignedBy: x.assignedBy || '', assignedAt: x.createdAt || '',
        submittedAt: x.submittedAt || '', revokedAt: x.revokedAt || '', revokedBy: x.revokedBy || '', replacedById: x.replacedById || '', replacesId: x.replacesId || '',
        continuedAccess: String(x.extendedAccess || '') === 'yes', continuedBy: x.extendedBy || '', continuedAt: x.extendedAt || '', continuedNote: x.extendedNote || '',
        continuedEndedAt: x.extendedEndedAt || '', continuedEndedBy: x.extendedEndedBy || '', canChangeAccess: String(x.status) === 'Revoked' };
    });
}
/** Explicitly grant (or withdraw) continued READ-ONLY access for an examiner who was replaced or revoked. The default after any
 *  reassignment is no access; this is the only way to keep it, it needs a written reason, and every change is audited. */
function api_setExaminerContinuedAccess_l(token, id, grant, note) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Only the PG Coordinator or HoD can change examiner access.');
  var ex = findById_('Examiners', id); if (!ex) throw new Error('Examiner record not found.');
  if (String(ex.status) !== 'Revoked') throw new Error('Continued access applies only to an examiner who has been replaced or revoked.');
  var on = grant === true || grant === 'true' || grant === 1, reason = String(note || '').trim().slice(0, 500), stu = studentByReg_(ex.regNumber), now = nowIso_();
  if (!stu) throw new Error('Student not found.');
  var u = ex.examLogin ? userByRegExact_(ex.examLogin) : null;
  if (on) {
    if (String(ex.extendedAccess || '') === 'yes') throw new Error('Continued access is already granted.');
    if (reason.length < 10) throw new Error('Enter the reason for granting continued access (at least 10 characters).');
    updateRow_('Examiners', ex.id, { extendedAccess: 'yes', extendedBy: user.fullName, extendedByReg: user.regNumber, extendedAt: now, extendedNote: reason, extendedEndedAt: '', extendedEndedBy: '' });
    if (u) { updateRow_('Users', u.id, { active: true }); bumpSessionEpoch_(u.id); }
    try { examinerEachFileId_(ex, function (fid) { grantFileRole_(fid, ex.email, 'reader'); }); } catch (e) { Logger.log('continued access share: ' + e); }
    if (u) addNote_(ex.examLogin, 'Read-only access to the ' + ex.type + ' documents of ' + fullNameOf_(stu) + ' has been reinstated by ' + user.fullName + '. You cannot submit a new assessment.');
    notifyStudent_(ex.regNumber, 'Examiner access updated', 'An administrator has authorised a previously assigned ' + String(ex.type).replace(/ \(Second\)$/, '') + ' examiner to keep read-only access to the relevant document. Examiner identities remain confidential.');
    logAudit_(user.id, user.regNumber, 'EXAMINER_CONTINUED_ACCESS_GRANTED', ex.regNumber, ex.type + ': ' + ex.examinerName + ' [' + ex.examLogin + '] (assignment ' + ex.id + ', revoked ' + (ex.revokedAt || '?') + ') granted by ' + user.fullName + ' on ' + now + '. Reason: ' + reason);
  } else {
    if (String(ex.extendedAccess || '') !== 'yes') throw new Error('This examiner has no continued access to withdraw.');
    updateRow_('Examiners', ex.id, { extendedAccess: '', extendedEndedAt: now, extendedEndedBy: user.fullName });
    var em = String(ex.email || '').toLowerCase();
    var stillCovered = readTable_('Examiners').some(function (x) { return String(x.id) !== String(ex.id) && String(x.regNumber) === String(ex.regNumber) && String(x.email || '').toLowerCase() === em && examinerAccessActive_(x); });
    if (!stillCovered) examinerEachFileId_(ex, function (fid) { revokeFileEmails_(fid, [ex.email]); });
    deactivateExaminerIfUnused_(ex.examLogin);
    notifyStudent_(ex.regNumber, 'Examiner access updated', 'Continued access for a previously assigned ' + String(ex.type).replace(/ \(Second\)$/, '') + ' examiner has ended.');
    logAudit_(user.id, user.regNumber, 'EXAMINER_CONTINUED_ACCESS_ENDED', ex.regNumber, ex.type + ': ' + ex.examinerName + ' [' + ex.examLogin + '] (assignment ' + ex.id + ') ended by ' + user.fullName + ' on ' + now);
  }
  return { ok: true, continuedAccess: on };
}
function api_setExaminerContinuedAccess() { return L_(api_setExaminerContinuedAccess_l, arguments); }

/** Students waiting for an Internal / External examiner, with the current assignment if any (Coordinator + HoD). */
function api_listExaminerQueue(token) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Access denied.');
  var view = function (e) { return e ? { id: e.id, name: e.examinerName, email: e.email, institution: e.institution, department: e.department, rank: e.rank, status: e.status, dueDate: e.dueDate, recommendation: e.recommendation, score: e.score, loginId: e.examLogin, comments: e.comments || '', reportUrl: e.reportUrl || '', submittedAt: e.submittedAt || '', scores: e.scores ? safeParse_(e.scores) : null } : null; };
  var internal = readTable_('Students').filter(function (s) { var i = stageIdx_(s.currentStage); return i >= stageIdx_(S_.INT_EXAM) && i <= stageIdx_(S_.FINAL_INTENT) || !!activeExaminer_(s.regNumber, 'Internal'); })
    .map(function (s) {
      var second = findWhere_('Examiners', function (x) { return String(x.regNumber) === String(s.regNumber) && x.type === 'Internal (Second)' && ['Declined', 'Revoked'].indexOf(String(x.status)) === -1; });
      return { kind: 'Internal', regNumber: s.regNumber, studentName: fullNameOf_(s), programme: s.programme, department: s.department,
        stage: s.currentStage, submissionId: '', examiner: view(activeExaminer_(s.regNumber, 'Internal')), secondExaminer: view(second) };
    });
  var external = readTable_('Submissions').filter(function (s) { return s.type === 'Final Thesis/Dissertation' && String(s.status) === 'Approved'; })
    .map(function (s) { var st = studentByReg_(s.regNumber) || {};
      return { kind: 'External', regNumber: s.regNumber, studentName: st.regNumber ? fullNameOf_(st) : '', programme: st.programme || '', department: st.department || '', stage: st.currentStage || '', submissionId: s.id, examiner: view(activeExaminer_(s.regNumber, 'External', s.id)) }; });
  var past = {}; readTable_('Examiners').forEach(function (x) { if (['Revoked', 'Declined'].indexOf(String(x.status)) > -1) past[String(x.regNumber)] = 1; });
  internal.forEach(function (r) { r.hasHistory = !!past[String(r.regNumber)]; });
  external.forEach(function (r) { r.hasHistory = !!past[String(r.regNumber)]; });
  return { internal: internal, external: external };
}

/** Everything an examiner sees: only their own assignments; student name, programme and thesis title only. */
function api_getExaminerDashboard(token) {
  var user = requireUser_(token); assertRole_(user, ['Examiner'], 'Access denied.');
  return {
    criteria: ASSESSMENT_CRITERIA, recommendations: RECOMMENDATIONS, internalRecommendations: INTERNAL_RECS,
    documentCatalog: documentCatalogPayload_(),
    assignments: examinerRows_(user).map(function (x) {
      var stu = studentByReg_(x.regNumber);
      var docs = examinerDocSubs_(x).sort(function (a, b) { return String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)); });
      return { id: x.id, type: x.type, status: x.status, dueDate: x.dueDate, submittedAt: x.submittedAt, submissionId: docs.length ? docs[0].id : '',
        student: x.regNumber, programme: stu ? stu.programme : '', thesisTitle: stu ? (stu.thesisTitle || '') : '',
        document: x.type === 'External' ? 'Thesis / Dissertation' : x.type === 'Internal (Second)' ? 'Second Progress Report (PhD second internal cycle)' : 'Progress Report (the presentation is assessed at the seminar; the slides are not shared)',
        recommendation: x.recommendation, score: x.score, comments: x.comments, scores: x.scores ? safeParse_(x.scores) : null, reportUrl: x.reportUrl || '',
        readOnly: String(x.status) === 'Revoked' };
    })
  };
}
function safeParse_(v) { try { return JSON.parse(v); } catch (e) { return null; } }
/** a = { scores:{criterion:0-100}, recommendation, comments, reportUrl } */
function api_submitExaminerAssessment_l(token, id, a) {
  var user = requireUser_(token); assertRole_(user, ['Examiner'], 'Access denied.');
  var ex = findById_('Examiners', id); if (!ex || String(ex.examLogin) !== String(user.regNumber)) throw new Error('Assignment not found.');
  if (String(ex.status) !== 'Assigned') throw new Error('This assessment has already been submitted or withdrawn.');
  a = a || {}; var isSecond = ex.type === 'Internal (Second)', isExternal = ex.type === 'External';
  var crit = ASSESSMENT_CRITERIA[ex.type] || ASSESSMENT_CRITERIA.Internal || [], scores = {}, total = 0;
  crit.forEach(function (c) { var n = parseFloat((a.scores || {})[c]); if (isNaN(n) || n < 0 || n > 100) throw new Error('Enter a score (0\u2013100) for: ' + c); scores[c] = n; total += n; });
  if ((isExternal ? RECOMMENDATIONS : INTERNAL_RECS).indexOf(a.recommendation) === -1) throw new Error('Choose a recommendation.');
  var avg = Math.round((total / crit.length) * 10) / 10, rep = String(a.reportUrl || '').trim();
  if (rep && !/^https:\/\/(drive|docs)\.google\.com\//i.test(rep)) rep = '';
  var comments = String(a.comments || '').trim();
  /* The Word report and the dashboard comments are alternatives: at least one must carry the examiner's feedback. */
  if (!rep && !comments) throw new Error('Enter your comments in the text field, or link to your Word report (or both).');
  if (comments && comments.length < 30) throw new Error('Write your comments (a few sentences at least), or link to your Word report instead.');
  updateRow_('Examiners', id, { score: avg, scores: JSON.stringify(scores), recommendation: a.recommendation, comments: comments.slice(0, 8000), reportUrl: rep, status: 'Scored', submittedAt: nowIso_() });
  var stu = studentByReg_(ex.regNumber), who = (stu ? fullNameOf_(stu) + ' ' : '') + '(' + ex.regNumber + ')';
  var msg = ex.type + ' examiner ' + ex.examinerName + ' submitted an assessment for ' + who + ': ' + a.recommendation + ' (' + avg + '%).';
  notifyCoordinators_('Examiner assessment received \u2014 ' + ex.regNumber, msg, msg + '\nOpen Overview & Reports \u2192 Examiner assignment to read it.'); notifyHoDs_('Examiner assessment received \u2014 ' + ex.regNumber, msg);
  if (stu) [stu.mainSupervisorId, stu.coSupervisorId].forEach(function (sid) { var u = sid && staffUserFor_(sid); if (u) addNote_(u.regNumber, msg); });
  examinerEachFileId_(ex, function (fid) { revokeFileEmails_(fid, [ex.email]); });
  if (isExternal && stu) { var moved = advanceStageTo_(stu, S_.COMMENTS, 'external examiner assessment received'); notifyStudent_(ex.regNumber, 'External examiner comments available', 'Your External Examiner has submitted comments' + (moved ? '. Your stage is now: ' + moved + '.' : '.') + ' Open your dashboard, then upload your comment-by-comment response and corrected clean copy.'); try { checkFinalPackage_(stu.regNumber); } catch (e) { Logger.log('final package after assessment: ' + e); } }
  if (isSecond && stu) notifyStudent_(ex.regNumber, 'Second internal examiner comments available', 'Your second internal examiner has submitted comments. Open the PhD second-cycle documents section of your dashboard to read them and upload your response and corrected clean copy.');
  logAudit_(user.id, user.regNumber, 'EXAMINER_ASSESSMENT', ex.regNumber, ex.type + ': ' + a.recommendation + ' ' + avg);
  return { ok: true, average: avg };
}
function api_submitExaminerAssessment() { return L_(api_submitExaminerAssessment_l, arguments); }

/* ---- shown to the student ---- */
function studentExaminers_(reg) {
  return readTable_('Examiners').filter(function (x) { return String(x.regNumber) === String(reg) && ['Declined', 'Revoked'].indexOf(String(x.status)) === -1; })
    .map(function (x) { return { type: x.type === 'Internal (Second)' ? 'Internal' : x.type, cycle: x.type === 'Internal (Second)' ? 2 : 1,
      status: x.status === 'Scored' ? 'Assessment received' : 'Assigned' }; });   // identity is never sent to the student
}
function externalReportFor_(reg) {
  var x = readTable_('Examiners').filter(function (e) { return String(e.regNumber) === String(reg) && e.type === 'External' && String(e.status) === 'Scored'; }).pop();
  return x ? { recommendation: x.recommendation, comments: x.comments, reportUrl: x.reportUrl || '', submittedAt: x.submittedAt } : null;
}

/* ---- pipeline board (Coordinator + HoD): every process in one place ---- */
function api_getPipeline(token) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Access denied.');
  var intents = readTableSafe_('PresentationIntents'), subs = readTable_('Submissions').filter(function (s) { return String(s.status) !== 'Draft'; }), exams = readTable_('Examiners');
  var days = function (t) { return daysSince_(t); };
  return readTable_('Students').filter(function (s) { return stageIdx_(s.currentStage) >= stageIdx_(S_.TITLE) - 1 && s.currentStage !== STAGE_COMPLETE; }).map(function (s) {
    var reg = String(s.regNumber), waiting = '', since = '', detail = [];
    var act = intents.filter(function (r) { return String(r.regNumber) === reg && PRESENTATION_ACTIVE_STATUSES.indexOf(String(r.status)) > -1; })[0];
    if (act) {
      var m = presentationIntentMeta_(act.kind);
      detail.push(act.kind + ': ' + act.status);
      if (act.status === 'Pending Supervisors') {
        var w = [];
        if (String(act.mainStatus || 'Pending') === 'Pending') w.push(supRoleLabel_(s, 0));
        if (intentCoStatus_(act, s) === 'Pending') w.push(supRoleLabel_(s, 1));
        if (intentCo2Status_(act, s) === 'Pending') w.push(supRoleLabel_(s, 2));
        waiting = w.join(' + ') + ' (' + act.kind + ')';
      }
      else if (act.status === 'Pending Coordinator') waiting = 'PG Coordinator (' + act.kind + ')';
      else waiting = 'Student (returned: ' + act.kind + ')';
      since = days(act.updatedAt || act.createdAt);
    }
    var open = subs.filter(function (x) { return String(x.regNumber) === reg && ['Submitted', 'Under Review', 'Changes Requested', 'Rejected'].indexOf(String(x.status)) > -1; }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); })[0];
    if (open && !waiting) {
      detail.push(open.type + ': ' + open.status);
      waiting = (open.status === 'Submitted' || open.status === 'Under Review') ? (isRestrictedType_(open.type) ? 'Inspector / Coordinator' : 'Inspector / Coordinator') + ' (' + open.type + ')' : 'Student (' + open.type + ' ' + open.status.toLowerCase() + ')';
      since = days(open.updatedAt || open.createdAt);
    }
    var myEx = exams.filter(function (e) { return String(e.regNumber) === reg && ['Declined', 'Revoked'].indexOf(String(e.status)) === -1; });
    myEx.forEach(function (e) { detail.push(e.type + ' examiner ' + e.examinerName + ': ' + (e.status === 'Scored' ? 'assessed' : 'assigned')); });
    if (!waiting) {
      if (s.currentStage === S_.INT_EXAM && !myEx.some(function (e) { return e.type === 'Internal'; })) waiting = 'Coordinator / HoD: assign Internal Examiner';
      else if (s.currentStage === S_.EXT_EXAM && !myEx.some(function (e) { return e.type === 'External'; })) waiting = 'Coordinator / HoD: assign External Examiner';
      else if (s.currentStage === S_.EXT_EXAM) waiting = 'External Examiner (assessment)';
      else if (s.currentStage === S_.DEFENCE) waiting = 'PG Coordinator: record defence outcome';
      else if (s.currentStage === S_.SECOND_INTERNAL) waiting = myEx.some(function (e) { return e.type === 'Internal (Second)'; }) ? 'PG Coordinator: record second internal examination outcome' : 'PG Coordinator: assign second internal examiner';
      else if (s.currentStage === S_.PRESENT) waiting = 'Student: upload progress presentation (PPTX)';
      else if (s.currentStage === S_.COMMENTS) waiting = 'Student: comments file, response and final correction';
      else waiting = 'Student';
      since = days(s.updatedAt || s.createdAt);
    }
    var main = s.mainSupervisorId && findById_('Staff', s.mainSupervisorId);
    return { regNumber: reg, studentName: fullNameOf_(s), programme: s.programme, stage: s.currentStage, title: s.thesisTitle || '', titleStatus: titleState_(s).status,
      mainSupervisor: main ? main.fullName : '', waitingOn: waiting, waitingDays: since, detail: detail,
      secondInternal: myEx.some(function (e) { return e.type === 'Internal (Second)'; }) };
  });
}

/* ---- one-off maintenance (run from the Apps Script editor) ---- */
/** Maps every student's stage from the old 15-stage list to the new 16-stage list. Safe to run twice. */
var OLD_STAGE_MAP_ = { '4 - Proposal Submission': '5 - Proposal Submission', '5 - Proposal Defence Form': '6 - Defence Readiness', '6 - Proposal Defence': '7 - Proposal Defence',
  '7 - Progression Clearance': '8 - Progress Report Intent', '8 - Progress Report': '8 - Progress Report Intent', '9 - Compliance Inspection': '10 - Progress Presentation',
  '10 - Plagiarism Check': '11 - Final Examination Intent', '11 - External Defence': '12 - Thesis Submission', '12 - Examiners Comments': '14 - Examiners Comments',
  '13 - Final Compliance': '15 - Final Compliance', '14 - Signed Copies': '16 - Signed Copies and Completion', '15 - Completion': '16 - Signed Copies and Completion' };
/** Turns an old 15-stage name into its 16-stage equivalent; new-list names pass through unchanged. */
function normStage_(name) { name = String(name || '').trim(); return CFG.JOURNEY_STAGES.indexOf(name) !== -1 ? name : (OLD_STAGE_MAP_[name] || name); }
function migrateJourneyStagesV2() {
  var n = 0;
  readTable_('Students').forEach(function (s) {
    var cur = String(s.currentStage || ''); if (!OLD_STAGE_MAP_[cur]) return;
    if (CFG.JOURNEY_STAGES.indexOf(cur) !== -1) return;   // already a new-list label: nothing to do
    updateRow_('Students', s.id, { currentStage: OLD_STAGE_MAP_[cur], updatedAt: nowIso_() }); n++;
  });
  // pending / past stage-change requests still carry the old stage name
  readTable_('Requests').forEach(function (q) {
    if (q.type !== 'Stage change') return; var m = String(q.reason || '').match(/^\[Stage: ([^\]]+)\]/);
    if (m && normStage_(m[1]) !== m[1]) updateRow_('Requests', q.id, { reason: String(q.reason).replace('[Stage: ' + m[1] + ']', '[Stage: ' + normStage_(m[1]) + ']') });
  });
  readTable_('PresentationIntents').forEach(function (r) { if (r.kind === 'Proposal Presentation') updateRow_('PresentationIntents', r.id, { kind: 'Proposal Defence Readiness' }); });
  Logger.log('migrateJourneyStagesV2: ' + n + ' student(s) updated.');
}
/** One-off: make existing progress-presentation PPTX files private to the student, Coordinator(s) and Inspector(s). */
function lockdownRestrictedFiles() {
  readTable_('Submissions').filter(function (s) { return isRestrictedType_(s.type); }).forEach(function (sub) {
    var plan = accessPlanFor_(sub.regNumber, sub.type), stu = studentByReg_(sub.regNumber), drop = [];
    if (stu) drop = drop.concat(supervisorEmails_(supervisorIdsFor_(stu)));
    readTable_('Users').forEach(function (u) { if (u.role === 'HoD' || u.role === 'Examiner' || u.role === 'Submission_Inspector') drop.push(String(u.email).toLowerCase()); });
    drop = drop.filter(function (e) { return !plan[e]; });
    fileIdsFromUrls_(sub.driveFileUrls).forEach(function (id) { try { DriveApp.getFileById(id).setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) { Logger.log('unshare ' + id + ': ' + e); } revokeFileEmails_(id, drop); Object.keys(plan).forEach(function (em) { grantFileRole_(id, em, plan[em]); }); });
  });
}

/* =========================== 17. SUPERVISION ENHANCEMENTS =========================== */
/* New tabs (created automatically): Actions, Reviews, Concerns, CheckIns, SubComments.
 * New Config keys (added by ensureSettings_): SUPERVISOR_MAX_STUDENTS, FEEDBACK_DAYS. */
function supMaxStudents_() { var n = parseInt(getSetting_('SUPERVISOR_MAX_STUDENTS', '8'), 10); return n > 0 ? n : 8; }
function feedbackDays_() { var n = parseInt(getSetting_('FEEDBACK_DAYS', '7'), 10); return n > 0 ? n : 7; }
function today_() { return nowIso_().slice(0, 10); }
function stuByReg_(reg) { return studentByReg_(reg); }
function cleanText_(v, min, max, what) {
  var t = String(v === undefined || v === null ? '' : v).trim();
  if (t.length < min) throw new Error(what + ' is required.');
  if (t.length > max) throw new Error(what + ' is too long (max ' + max + ' characters).');
  return t;
}
function notifySupervisorsOf_(stu, text) {
  supervisorIdsFor_(stu).forEach(function (id) { var u = id && staffUserFor_(id); if (u) addNote_(u.regNumber, text); });
}

/* ---- action-item tracker ---- */
function api_addAction_l(token, reg, text, owner, dueDate, meetingId) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot add action items.');
  var stu = threadStudent_(user, reg);
  text = cleanText_(text, 3, 500, 'The action item');
  owner = owner === 'Supervisor' ? 'Supervisor' : 'Student';
  var due = String(dueDate || '').trim(); if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error('Enter the due date as a valid date.');
  var r = appendRow_('Actions', { regNumber: stu.regNumber, text: text, owner: owner, ownerName: owner === 'Student' ? fullNameOf_(stu) : user.fullName,
    ownerReg: owner === 'Student' ? stu.regNumber : user.regNumber, dueDate: due, status: 'Open', meetingId: String(meetingId || ''), createdBy: user.fullName, createdAt: nowIso_(), doneAt: '', lastRemindedAt: '' });
  if (owner === 'Student') notifyStudent_(stu.regNumber, 'New action item', user.fullName + ' added an action for you: ' + text + (due ? '\nDue: ' + due : ''));
  logAudit_(user.id, user.regNumber, 'ADD_ACTION', stu.regNumber, text.slice(0, 80));
  return { id: r.id };
}
function api_addAction() { return L_(api_addAction_l, arguments); }
function api_completeAction_l(token, id) {
  var user = requireUser_(token), a = findById_('Actions', id); if (!a) throw new Error('Action item not found.');
  var stu = threadStudent_(user, a.regNumber);
  if (user.role === 'Student' && a.owner !== 'Student') throw new Error('That action belongs to your supervisor.');
  if (String(a.status) === 'Done') return { ok: true };
  updateRow_('Actions', id, { status: 'Done', doneAt: nowIso_() });
  if (user.role === 'Student') notifySupervisorsOf_(stu, fullNameOf_(stu) + ' completed an action item: ' + String(a.text).slice(0, 100));
  logAudit_(user.id, user.regNumber, 'DONE_ACTION', a.regNumber, String(a.text).slice(0, 80));
  return { ok: true };
}
function api_completeAction() { return L_(api_completeAction_l, arguments); }

/* ---- student agenda for a scheduled meeting; co-supervisor "seen" marks ---- */
function api_saveMeetingAgenda_l(token, id, text) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only the student can add agenda points.');
  var m = findById_('Meetings', id);
  if (!m || String(m.regNumber) !== String(user.regNumber)) throw new Error('Meeting not found.');
  if ((m.status || 'Logged') !== 'Scheduled') throw new Error('Agenda points can only be added to a scheduled meeting.');
  var t = cleanText_(text, 0, 1000, 'The agenda');
  updateRow_('Meetings', id, { studentAgenda: t });
  var stu = stuByReg_(user.regNumber); if (stu && t) notifySupervisorsOf_(stu, fullNameOf_(stu) + ' added agenda points for the meeting on ' + m.date + '.');
  return { ok: true };
}
function api_saveMeetingAgenda() { return L_(api_saveMeetingAgenda_l, arguments); }
function api_markMeetingSeen_l(token, id) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'Only supervisors can mark meetings as seen.');
  var m = findById_('Meetings', id); if (!m) throw new Error('Meeting not found.');
  threadStudent_(user, m.regNumber);
  var seen = String(m.seenBy || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  if (seen.indexOf(user.fullName) === -1) seen.push(user.fullName);
  updateRow_('Meetings', id, { seenBy: seen.join(', ') });
  return { ok: true };
}
function api_markMeetingSeen() { return L_(api_markMeetingSeen_l, arguments); }

/* ---- monthly student check-in ---- */
var CHECKIN_STATUSES = ['On track', 'Slow', 'Blocked'];
function api_submitCheckIn_l(token, status, note) {
  var user = requireUser_(token); assertRole_(user, ['Student'], 'Only students can submit a check-in.');
  if (CHECKIN_STATUSES.indexOf(status) === -1) throw new Error('Choose how it is going.');
  var n = cleanText_(note, status === 'On track' ? 0 : 3, 800, 'Please say what is slowing you down. The note');
  var stu = stuByReg_(user.regNumber); if (!stu) throw new Error('Student profile not found.');
  var month = today_().slice(0, 7), ex = findWhere_('CheckIns', function (c) { return String(c.regNumber) === String(stu.regNumber) && String(c.month) === month; });
  if (ex) updateRow_('CheckIns', ex.id, { status: status, note: n, createdAt: nowIso_() });
  else appendRow_('CheckIns', { regNumber: stu.regNumber, month: month, status: status, note: n, createdAt: nowIso_() });
  if (status !== 'On track') {
    notifySupervisorsOf_(stu, fullNameOf_(stu) + ' reported progress as "' + status + '": ' + n.slice(0, 120));
    if (status === 'Blocked') notifyCoordinators_('Student reports being blocked — ' + stu.regNumber, fullNameOf_(stu) + ' (' + stu.regNumber + ') reports being blocked: ' + n.slice(0, 120), fullNameOf_(stu) + ' (' + stu.regNumber + ') says they are blocked in their research.\n\n' + n + '\n\nYou may want to follow up with the student and supervisors.');
  }
  return { ok: true, month: month };
}
function api_submitCheckIn() { return L_(api_submitCheckIn_l, arguments); }

/* ---- structured supervisor review (visible to the student and the coordinator) ---- */
var REVIEW_RECS = ['Continue', 'Concern', 'At risk'], REVIEW_RATINGS = ['Excellent', 'Good', 'Satisfactory', 'Unsatisfactory'];
function api_saveReview_l(token, reg, period, rating, recommendation, comments) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot write progress reviews.');
  var stu = threadStudent_(user, reg);
  if (REVIEW_RATINGS.indexOf(rating) === -1) throw new Error('Choose a progress rating.');
  if (REVIEW_RECS.indexOf(recommendation) === -1) throw new Error('Choose a recommendation.');
  var per = cleanText_(period, 3, 60, 'The review period'), c = cleanText_(comments, recommendation === 'Continue' ? 0 : 5, 1500, 'Comments');
  var r = appendRow_('Reviews', { regNumber: stu.regNumber, period: per, rating: rating, recommendation: recommendation, comments: c, createdBy: user.fullName, createdAt: nowIso_() });
  notifyStudent_(stu.regNumber, 'Progress review recorded', user.fullName + ' recorded your progress review (' + per + '): ' + rating + ' — ' + recommendation + '.' + (c ? '\n' + c : ''));
  if (recommendation !== 'Continue') { var t = user.fullName + ' flagged ' + fullNameOf_(stu) + ' (' + stu.regNumber + ') as "' + recommendation + '" in the ' + per + ' review.' + (c ? ' ' + c : ''); notifyCoordinators_('Progress review: ' + recommendation + ' — ' + stu.regNumber, t, t); }
  logAudit_(user.id, user.regNumber, 'SAVE_REVIEW', stu.regNumber, per + ': ' + recommendation);
  return { id: r.id };
}
function api_saveReview() { return L_(api_saveReview_l, arguments); }

/* ---- confidential concern flag (never shown to the student) ---- */
var CONCERN_CATEGORIES = ['Not responding / out of contact', 'Welfare or wellbeing', 'Academic progress', 'Funding or resources', 'Supervisor relationship', 'Other'];
function api_raiseConcern_l(token, reg, category, text) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot raise concerns.');
  var stu = threadStudent_(user, reg);
  if (CONCERN_CATEGORIES.indexOf(category) === -1) throw new Error('Choose a category.');
  var t = cleanText_(text, 5, 1500, 'The description');
  var r = appendRow_('Concerns', { regNumber: stu.regNumber, category: category, text: t, status: 'Open', createdBy: user.fullName, createdByReg: user.regNumber, createdAt: nowIso_(), resolvedBy: '', resolvedAt: '', note: '' });
  var msg = 'Confidential concern about ' + fullNameOf_(stu) + ' (' + stu.regNumber + ') raised by ' + user.fullName + ' — ' + category + ': ' + t;
  notifyCoordinators_('Confidential concern — ' + stu.regNumber, msg.slice(0, 280), msg + '\n\nThis is confidential and is not shown to the student.');
  logAudit_(user.id, user.regNumber, 'RAISE_CONCERN', stu.regNumber, category);
  return { id: r.id };
}
function api_raiseConcern() { return L_(api_raiseConcern_l, arguments); }
function api_resolveConcern_l(token, id, note) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Only the PG Coordinator or HoD can close concerns.');
  var c = findById_('Concerns', id); if (!c) throw new Error('Concern not found.');
  updateRow_('Concerns', id, { status: 'Resolved', resolvedBy: user.fullName, resolvedAt: nowIso_(), note: String(note || '').trim().slice(0, 800) });
  logAudit_(user.id, user.regNumber, 'RESOLVE_CONCERN', c.regNumber, String(note || '').slice(0, 80));
  return { ok: true };
}
function api_resolveConcern() { return L_(api_resolveConcern_l, arguments); }

/* ---- written feedback thread on a submission ---- */
function subCommentAccess_(user, sub) {
  if (!sub || String(sub.status) === 'Draft' && user.role !== 'Student') throw new Error('Submission not found.');
  if (user.role === 'Student') { if (String(sub.regNumber) !== String(user.regNumber)) throw new Error('Submission not found.'); return stuByReg_(sub.regNumber); }
  if (['Staff', 'PG_Coordinator', 'HoD', 'Submission_Inspector'].indexOf(user.role) === -1) throw new Error('You cannot view this feedback.');
  var stu = stuByReg_(sub.regNumber); if (!stu) throw new Error('Student not found.');
  // Inspectors keep review access to every submission; only plain Staff are limited to their own students here.
  if (user.role === 'Staff' && !supOf_(user, stu)) throw new Error('Not your student.');
  return stu;
}
function api_listSubComments(token, subId) {
  var user = requireUser_(token), sub = findById_('Submissions', subId); subCommentAccess_(user, sub);
  return readTable_('SubComments').filter(function (c) { return String(c.submissionId) === String(subId); }).map(stripRow_).sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
}
function api_addSubComment_l(token, subId, text) {
  var user = requireUser_(token), sub = findById_('Submissions', subId), stu = subCommentAccess_(user, sub);
  var t = cleanText_(text, 2, 1500, 'The comment');
  if (readTable_('SubComments').filter(function (c) { return String(c.submissionId) === String(subId); }).length >= 300) throw new Error('This thread is full.');
  var r = appendRow_('SubComments', { submissionId: subId, regNumber: sub.regNumber, byName: user.fullName, byRole: user.role, text: t, createdAt: nowIso_() });
  if (user.role === 'Student') notifySupervisorsOf_(stu, fullNameOf_(stu) + ' commented on ' + sub.type + ': ' + t.slice(0, 100));
  else notifyStudent_(stu.regNumber, 'Feedback on your ' + sub.type, user.fullName + ' wrote:\n' + t);
  return { id: r.id };
}
function api_addSubComment() { return L_(api_addSubComment_l, arguments); }

/* ---- handover summary for a (new) supervisor ---- */
function api_getHandover(token, reg) {
  var user = requireUser_(token); assertRole_(user, SUPERVISOR_ROLES_, 'You cannot view handover summaries.');
  var stu = threadStudent_(user, reg), r = String(stu.regNumber);
  var main = stu.mainSupervisorId && findById_('Staff', stu.mainSupervisorId), co = stu.coSupervisorId && findById_('Staff', stu.coSupervisorId);
  var co2 = co2IdFor_(stu) && findById_('Staff', co2IdFor_(stu));
  return {
    student: { regNumber: r, name: fullNameOf_(stu), programme: stu.programme, specialisation: stu.specialisation, stage: stu.currentStage, title: stu.thesisTitle || '', main: main ? main.fullName : '', co: co ? co.fullName : '', co2: co2 ? co2.fullName : '', daysAtStage: daysSince_(stu.updatedAt || stu.createdAt) },
    meetings: readTable_('Meetings').filter(function (m) { return String(m.regNumber) === r && (m.status || 'Logged') === 'Logged'; }).map(function (m) { return { date: m.date, by: m.createdBy, notes: m.notes, actions: m.actions }; }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); }).slice(0, 15),
    actions: readTable_('Actions').filter(function (a) { return String(a.regNumber) === r && String(a.status) === 'Open'; }).map(stripRow_),
    reviews: readTable_('Reviews').filter(function (x) { return String(x.regNumber) === r; }).map(stripRow_).reverse().slice(0, 6),
    checkIns: readTable_('CheckIns').filter(function (x) { return String(x.regNumber) === r; }).map(stripRow_).sort(function (a, b) { return String(b.month).localeCompare(String(a.month)); }).slice(0, 6),
    submissions: readTable_('Submissions').filter(function (s) { return String(s.regNumber) === r && String(s.status) !== 'Draft' && !isRestrictedType_(s.type); }).map(function (s) { return { type: s.type, status: s.status, createdAt: s.createdAt, notes: s.supervisorNotes || '' }; }).slice(-12)
  };
}

/* ---- dashboard extras (merged into the existing dashboard payloads) ---- */
function actionList_(regSet) {
  var names = {}; readTable_('Students').forEach(function (s) { if (regSet[s.regNumber]) names[s.regNumber] = fullNameOf_(s); });
  return readTable_('Actions').filter(function (a) { return regSet[a.regNumber]; }).map(function (a) { var o = stripRow_(a); o.studentName = names[a.regNumber] || ''; o.overdue = String(a.status) === 'Open' && !!a.dueDate && String(a.dueDate) < today_(); return o; })
    .sort(function (a, b) { return (String(a.status) === 'Open' ? 0 : 1) - (String(b.status) === 'Open' ? 0 : 1) || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')); }).slice(0, 200);
}
function studentHealth_(s, info) {
  if (s.currentStage === STAGE_COMPLETE) return 'done';
  if (isStalled_(s) || info.review === 'At risk' || info.checkIn === 'Blocked') return 'red';
  if (info.noContactDays > 30 || info.checkIn === 'Slow' || info.review === 'Concern' || info.overdueActions > 0) return 'amber';
  return 'green';
}
function api_getStaffDashboard(token) {
  var d = api_getStaffDashboardBase_(token);
  try {
    var user = requireUser_(token), my = filterWhere_('Students', function (s) { return supOf_(user, s); }), regs = {}, month = today_().slice(0, 7);
    my.forEach(function (s) { regs[s.regNumber] = s; });
    d.actions = actionList_(regs);
    var meets = readTable_('Meetings').filter(function (m) { return regs[m.regNumber]; });
    var checks = readTable_('CheckIns').filter(function (c) { return regs[c.regNumber]; }), reviews = readTable_('Reviews').filter(function (x) { return regs[x.regNumber]; });
    var latest = function (rows, reg, key) { var best = null; rows.forEach(function (x) { if (String(x.regNumber) === String(reg) && (!best || String(x[key]) > String(best[key]))) best = x; }); return best; };
    var byStage = {}, byProg = {}, red = 0;
    d.students.forEach(function (st) {
      var s = regs[st.regNumber]; if (!s) return;
      var lastMeet = latest(meets.filter(function (m) { return (m.status || 'Logged') === 'Logged'; }), s.regNumber, 'date');
      var ck = latest(checks, s.regNumber, 'month'), rv = latest(reviews, s.regNumber, 'createdAt');
      var od = d.actions.filter(function (a) { return a.regNumber === s.regNumber && a.overdue; }).length, open = d.actions.filter(function (a) { return a.regNumber === s.regNumber && a.status === 'Open'; }).length;
      st.lastContact = lastMeet ? lastMeet.date : '';
      st.noContactDays = lastMeet ? daysSince_(lastMeet.date) : daysSince_(s.createdAt);
      st.daysAtStage = daysSince_(s.updatedAt || s.createdAt);
      st.checkIn = ck ? { month: ck.month, status: ck.status, note: ck.note } : null;
      st.review = rv ? { period: rv.period, recommendation: rv.recommendation, rating: rv.rating } : null;
      st.openActions = open; st.overdueActions = od;
      st.health = studentHealth_(s, { review: rv && rv.recommendation, checkIn: ck && ck.status, noContactDays: st.noContactDays, overdueActions: od });
      if (st.health === 'red') red++;
      byStage[s.currentStage] = (byStage[s.currentStage] || 0) + 1; byProg[s.programme || 'Unknown'] = (byProg[s.programme || 'Unknown'] || 0) + 1;
    });
    var days = feedbackDays_();
    d.submissions.forEach(function (x) { x.awaitingMe = !!x.needsEndorsement && !x.endorsedBy && ['Submitted', 'Under Review'].indexOf(String(x.status)) > -1; x.dueIn = x.awaitingMe ? days - x.waitingDays : null; });
    d.capacity = { total: my.length, max: supMaxStudents_(), byStage: byStage, byProgramme: byProg };
    d.feedbackDays = days;
    d.deadlines = upcomingDeadlines_(); d.seminars = seminarList_(true);
    d.stats = { students: my.length, stalled: d.students.filter(function (s) { return s.stalled; }).length, atRisk: red,
      awaitingEndorsement: d.submissions.filter(function (x) { return x.awaitingMe; }).length, overdueFeedback: d.submissions.filter(function (x) { return x.awaitingMe && x.dueIn < 0; }).length,
      meetingsThisMonth: meets.filter(function (m) { return String(m.date).slice(0, 7) === month && String(m.status || 'Logged') !== 'Cancelled'; }).length,
      openActions: d.actions.filter(function (a) { return a.status === 'Open'; }).length, overdueActions: d.actions.filter(function (a) { return a.overdue; }).length };
  } catch (e) { Logger.log('staff dashboard extras: ' + e); }
  return d;
}
function api_getStudentDashboard(token) {
  var d = api_getStudentDashboardBase_(token);
  try {
    var user = requireUser_(token), reg = String(user.regNumber), month = today_().slice(0, 7), set = {}; set[reg] = 1;
    d.actions = actionList_(set);
    var ck = readTable_('CheckIns').filter(function (c) { return String(c.regNumber) === reg; }).map(stripRow_).sort(function (a, b) { return String(b.month).localeCompare(String(a.month)); });
    d.checkIn = ck.filter(function (c) { return c.month === month; })[0] || null; d.checkInMonth = month; d.checkInHistory = ck.slice(0, 6);
    d.reviews = readTable_('Reviews').filter(function (x) { return String(x.regNumber) === reg; }).map(stripRow_).reverse().slice(0, 6);
    d.feedbackDays = feedbackDays_();
  } catch (e) { Logger.log('student dashboard extras: ' + e); }
  return d;
}
function supervisionOverview_(user) {
  var showPii = user && ['PG_Coordinator', 'SuperAdmin'].indexOf(user.role) > -1;
  var students = readTable_('Students'), byReg = {}; students.forEach(function (s) { byReg[s.regNumber] = s; });
  var nm = function (reg) { return (showPii && byReg[reg]) ? fullNameOf_(byReg[reg]) : String(reg); }, month = today_().slice(0, 7), days = feedbackDays_(), max = supMaxStudents_();
  var concerns = readTable_('Concerns').map(function (c) { var o = stripRow_(c); o.studentName = nm(c.regNumber); return o; }).sort(function (a, b) { return (String(a.status) === 'Open' ? 0 : 1) - (String(b.status) === 'Open' ? 0 : 1) || String(b.createdAt).localeCompare(String(a.createdAt)); }).slice(0, 60);
  var overdue = readTable_('Submissions').filter(function (s) { return needsEndorsement_(s) && !String(s.endorsedBy || '').trim() && ['Submitted', 'Under Review'].indexOf(String(s.status)) > -1 && daysSince_(s.createdAt) > days; })
    .map(function (s) { var st = byReg[s.regNumber], m = st && st.mainSupervisorId && findById_('Staff', st.mainSupervisorId); return { id: s.id, studentName: nm(s.regNumber), regNumber: s.regNumber, type: s.type, waitingDays: daysSince_(s.createdAt), supervisor: m ? m.fullName : '—' }; })
    .sort(function (a, b) { return b.waitingDays - a.waitingDays; }).slice(0, 40);
  var flagged = readTable_('CheckIns').filter(function (c) { return String(c.month) === month && c.status !== 'On track'; }).map(function (c) { return { regNumber: c.regNumber, studentName: nm(c.regNumber), status: c.status, note: c.note }; });
  var latestRev = {}; readTable_('Reviews').forEach(function (r) { if (!latestRev[r.regNumber] || String(r.createdAt) > String(latestRev[r.regNumber].createdAt)) latestRev[r.regNumber] = r; });
  var atRisk = Object.keys(latestRev).filter(function (k) { return latestRev[k].recommendation !== 'Continue'; }).map(function (k) { return { regNumber: k, studentName: nm(k), recommendation: latestRev[k].recommendation, period: latestRev[k].period, by: latestRev[k].createdBy, comments: latestRev[k].comments }; });
  var load = {}; students.forEach(function (s) { if (s.currentStage === STAGE_COMPLETE) return; supervisorIdsFor_(s).forEach(function (id) { if (id) load[id] = (load[id] || 0) + 1; }); });
  var cap = Object.keys(load).map(function (id) { var st = findById_('Staff', id); return { name: st ? st.fullName : String(id), count: load[id], max: max, over: load[id] > max }; }).sort(function (a, b) { return b.count - a.count; });
  var acts = readTable_('Actions').filter(function (a) { return String(a.status) === 'Open'; });
  return { concerns: concerns, overdueFeedback: overdue, flaggedCheckIns: flagged, atRiskReviews: atRisk, capacity: cap, feedbackDays: days, maxStudents: max,
    openActions: acts.length, overdueActions: acts.filter(function (a) { return a.dueDate && String(a.dueDate) < today_(); }).length };
}
function api_getHoDStats(token) {
  var d = api_getHoDStatsBase_(token);
  try { d.supervision = supervisionOverview_(requireUser_(token)); } catch (e) { Logger.log('supervision overview: ' + e); }
  return d;
}

/* ---- daily reminders: overdue actions, monthly check-in nudge (runs from installAllTriggers) ---- */
function sendSupervisionReminders() {
  var t = today_(), sent = 0;
  readTable_('Actions').forEach(function (a) {
    if (String(a.status) !== 'Open' || !a.dueDate || String(a.dueDate) >= t) return;
    if (a.lastRemindedAt && daysSince_(a.lastRemindedAt) < 3) return;
    var msg = 'Action item overdue (due ' + a.dueDate + '): ' + String(a.text).slice(0, 150);
    if (a.owner === 'Student') notifyStudent_(a.regNumber, 'Action item overdue', msg); else addNote_(a.ownerReg, msg + ' — ' + a.studentName);
    updateRow_('Actions', a.id, { lastRemindedAt: nowIso_() }); sent++;
  });
  if (parseInt(t.slice(8, 10), 10) === 25) {
    var month = t.slice(0, 7), done = {}; readTable_('CheckIns').forEach(function (c) { if (String(c.month) === month) done[c.regNumber] = 1; });
    var ok = {}; readTable_('Users').forEach(function (u) { if (u.role === 'Student' && String(u.status) === 'Approved' && toBool_(u.active)) ok[u.regNumber] = 1; });
    readTable_('Students').forEach(function (s) { if (ok[s.regNumber] && !done[s.regNumber] && s.currentStage !== STAGE_COMPLETE) { notifyStudent_(s.regNumber, 'Monthly check-in', 'Please take a minute to tell your supervisors how your research is going this month. Open your dashboard and use "Monthly check-in".'); sent++; } });
  }
  Logger.log('Supervision reminders sent: ' + sent);
}

/* =========================== NOTIFICATION FOR EXTERNAL EXAMINATION (internal memo, .docx) ===========================
 * The HoD or PG Coordinator picks the students of one External Examiner, enters the date / time / venue and downloads the memo:
 * page 1 (portrait) = the letter to the Dean, School of Postgraduate Studies; page 2 (landscape) = the examiners annex.
 * Settings (Config tab): LETTER_REF_PREFIX, LETTER_REF_SERIAL (last number used), LETTER_REF_PAD, LETTER_REF_RESET_YEARLY,
 * HOD_NAME, HOD_TITLE, LETTER_LOGO_FILE_ID, LETTER_DEFAULT_TIME, LETTER_DEFAULT_VENUE. */
var NOTICE_LOGO_DEFAULT_ID = '1LDjsF_70W2BpttMyLxfmltABCyUSPeHl';
var NOTICE_MONTHS_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var NOTICE_DEGREE_ORDER_ = { PhD: 0, MPhil: 1, MSc: 2 };

function noticeTz_() { return getSetting_('PROGRAMME_TIMEZONE', 'Africa/Lagos'); }
function noticeToday_() { return Utilities.formatDate(new Date(), noticeTz_(), 'yyyy-MM-dd'); }
/** 'YYYY-MM-DD' -> { d, sfx, month, year } (e.g. 22, 'nd', 'September', '2026'), or null when it is not a real date. */
function noticeDateParts_(ymd) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); if (!m) return null;
  var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10), dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  var sfx = (d % 100 >= 11 && d % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th');
  return { d: d, sfx: sfx, month: NOTICE_MONTHS_[mo - 1], year: String(y) };
}
/** Next reference, e.g. UA/PHY/FPS/04. commit = true stores the number as used. */
function noticeNextRef_(commit) {
  var prefix = String(getSetting_('LETTER_REF_PREFIX', 'UA/PHY/FPS')).replace(/\/+$/, ''), pad = parseInt(getSetting_('LETTER_REF_PAD', '2'), 10) || 2;
  var yearly = String(getSetting_('LETTER_REF_RESET_YEARLY', 'no')).toLowerCase() === 'yes', yr = Utilities.formatDate(new Date(), noticeTz_(), 'yyyy');
  var serial = parseInt(getSetting_('LETTER_REF_SERIAL', '0'), 10) || 0;
  if (yearly && String(getSetting_('LETTER_REF_YEAR', '')) !== yr) serial = 0;
  serial++;
  if (commit) { setSetting_('LETTER_REF_SERIAL', serial); setSetting_('LETTER_REF_YEAR', yr); }
  var n = String(serial); while (n.length < pad) n = '0' + n;
  return prefix + '/' + n;
}
function noticeStudentName_(s) {
  var given = [s.firstName, s.otherNames].map(function (t) { return String(t || '').trim(); }).filter(Boolean).join(' ');
  return String(s.surname || '').trim().toUpperCase() + (given ? ', ' + given : '');
}
function noticeDept_(d) { d = String(d || '').trim(); if (!d) return ''; return /^(dep|school|faculty|centre|center|institute|college)/i.test(d) ? d : 'Department of ' + d; }
function noticeTitle_(name, rank) {
  if (/^(prof|professor|dr|engr|engineer|mr|mrs|ms|miss|rev|pastor|chief|alhaji|alhaja|hajia|barr|arc|sir)\b\.?/i.test(String(name || '').trim())) return '';   // the name already carries a title
  var r = String(rank || '').toLowerCase();
  if (/prof/.test(r)) return 'Prof.';
  if (/reader|senior lecturer|lecturer i\b|lecturer 1\b/.test(r)) return 'Dr.';
  return '';
}
/** "Prof. SALAKO, Kazeem Adeyinka, Department of Physics, Federal University of Technology, Minna" */
function noticeExaminerLine_(x, external) {
  var name = String(x.examinerName || '').trim(), t = noticeTitle_(name, x.rank), inst = String(x.institution || '').trim();
  return [(t ? t + ' ' : '') + name, noticeDept_(x.department), external ? inst : (inst || 'University of Abuja')].filter(Boolean).join(', ');
}

/** Students whose thesis is Approved and who have an External Examiner assigned, grouped by that examiner. */
function noticeBuildGroups_() {
  var students = {}; readTable_('Students').forEach(function (s) { students[String(s.regNumber)] = s; });
  var subs = {}; readTable_('Submissions').forEach(function (s) { if (String(s.status) !== 'Draft') (subs[String(s.regNumber)] = subs[String(s.regNumber)] || []).push(s); });
  var last = {}; readTable_('AuditLog').forEach(function (a) { if (String(a.action) === 'EXAM_NOTICE') last[String(a.target)] = a; });
  var groups = {}, order = [];
  readTable_('Examiners').forEach(function (x) {
    if (x.type !== 'External' || String(x.status) !== 'Assigned') return;
    var sub = x.submissionId && findById_('Submissions', x.submissionId);
    if (!sub || sub.type !== 'Final Thesis/Dissertation' || String(sub.status) !== 'Approved') return;
    var stu = students[String(x.regNumber)]; if (!stu) return;
    var internal = activeExaminer_(stu.regNumber, 'Internal'), mine = subs[String(stu.regNumber)] || [], issues = [], warnings = [];
    var has = function (t) { return mine.some(function (m) { return m.type === t; }); }, ok = function (t) { return mine.some(function (m) { return m.type === t && String(m.status) === 'Approved'; }); };
    if (!String(stu.thesisTitle || '').trim()) issues.push('no thesis title on record');
    if (!internal) issues.push('no Internal Examiner assigned');
    [['Receipt of Fees', 'receipt of fees'], ['Evidence of Payment for Examination', 'evidence of payment'], ['Plagiarism Certificate', 'plagiarism certificate']].forEach(function (p) {
      if (!has(p[0])) warnings.push('no ' + p[1] + ' uploaded'); else if (!ok(p[0])) warnings.push(p[1] + ' not yet approved');
    });
    var key = String(x.email || x.examinerName).toLowerCase(), g = groups[key];
    if (!g) { g = groups[key] = { key: key, examiner: { name: String(x.examinerName || ''), line: noticeExaminerLine_(x, true) }, students: [] }; order.push(key); }
    var lvl = programmeLevel_(stu.programme) || String(stu.programme || ''), a = last[String(stu.regNumber)];
    g.students.push({ regNumber: String(stu.regNumber), name: noticeStudentName_(stu), degree: lvl, specialisation: String(stu.specialisation || ''),
      title: String(stu.thesisTitle || '').trim(), internal: internal ? noticeExaminerLine_(internal, false) : '', issues: issues, warnings: warnings,
      notified: a ? { at: String(a.at), detail: String(a.detail || '') } : null });
  });
  return order.map(function (k) { return groups[k]; }).sort(function (a, b) { return a.examiner.name.localeCompare(b.examiner.name); }).map(function (g) {
    g.students.sort(function (a, b) { var da = NOTICE_DEGREE_ORDER_[a.degree], db = NOTICE_DEGREE_ORDER_[b.degree]; da = da === undefined ? 9 : da; db = db === undefined ? 9 : db; return da - db || a.name.localeCompare(b.name); });
    return g;
  });
}
function api_listExamNoticeCandidates(token) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Access denied.');
  return { groups: noticeBuildGroups_(), today: noticeToday_(), nextRef: noticeNextRef_(false),
    defaults: { time: getSetting_('LETTER_DEFAULT_TIME', '10.00 am'), venue: getSetting_('LETTER_DEFAULT_VENUE', 'Physics Conference Room') } };
}

/* ---- minimal .docx writer (WordprocessingML) ---- */
var DX_NS_ = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
function dxEsc_(s) { return String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function dxRun_(t, o) {
  o = o || {};
  var rpr = (o.b ? '<w:b/><w:bCs/>' : '') + (o.sz ? '<w:sz w:val="' + o.sz + '"/><w:szCs w:val="' + o.sz + '"/>' : '') + (o.u ? '<w:u w:val="single"/>' : '') + (o.sup ? '<w:vertAlign w:val="superscript"/>' : '');
  return '<w:r>' + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + dxEsc_(t) + '</w:t></w:r>';
}
function dxP_(runs, o) {
  o = o || {};
  return '<w:p><w:pPr>' + (o.keepNext ? '<w:keepNext/>' : '') + '<w:spacing w:before="' + (o.before || 0) + '" w:after="' + (o.after === undefined ? 120 : o.after) + '" w:line="' + (o.line || 264) + '" w:lineRule="auto"/>' +
    (o.jc ? '<w:jc w:val="' + o.jc + '"/>' : '') + (o.sect || '') + '</w:pPr>' + (runs || '') + '</w:p>';
}
function dxDateRuns_(p, o) {
  o = o || {}; var sup = {}, base = {}; for (var k in o) { sup[k] = o[k]; base[k] = o[k]; } sup.sup = true;
  return dxRun_(String(p.d), base) + dxRun_(p.sfx, sup) + dxRun_(' ' + p.month + ', ' + p.year, base);
}
function dxTbl_(widths, rows, headerFirst) {   // rows: array of arrays of cell INNER xml (paragraphs)
  var total = widths.reduce(function (a, b) { return a + b; }, 0);
  var borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(function (n) { return '<w:' + n + ' w:val="single" w:sz="4" w:space="0" w:color="000000"/>'; }).join('');
  var x = '<w:tbl><w:tblPr><w:tblW w:w="' + total + '" w:type="dxa"/><w:tblBorders>' + borders + '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' +
    widths.map(function (w) { return '<w:gridCol w:w="' + w + '"/>'; }).join('') + '</w:tblGrid>';
  rows.forEach(function (cells, ri) {
    var head = headerFirst && ri === 0;
    x += '<w:tr><w:trPr><w:cantSplit/>' + (head ? '<w:tblHeader/>' : '') + '</w:trPr>' + cells.map(function (c, i) {
      return '<w:tc><w:tcPr><w:tcW w:w="' + widths[i] + '" w:type="dxa"/>' + (head ? '<w:shd w:val="clear" w:color="auto" w:fill="D9D9D9"/>' : '') + '</w:tcPr>' + c + '</w:tc>';
    }).join('') + '</w:tr>';
  });
  return x + '</w:tbl>';
}
function dxCell_(text, o) { o = o || {}; return dxP_(dxRun_(text, { b: o.b, sz: o.sz }), { after: 0, jc: o.jc, line: 252 }); }
function dxTable_(widths, header, body, sz) {
  var rows = [header.map(function (h) { return dxCell_(h, { b: true, sz: sz }); })];
  body.forEach(function (r) { rows.push(r.map(function (t, i) { return dxCell_(t, { sz: sz }); })); });
  return dxTbl_(widths, rows, true);
}
function dxLogo_(logo) {
  return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + logo.cx + '" cy="' + logo.cy + '"/><wp:docPr id="1" name="University logo"/>' +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
    '<pic:nvPicPr><pic:cNvPr id="0" name="logo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + logo.cx + '" cy="' + logo.cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
}
/** d = { ref, today, exam, time, venue, specs, students:[{reg,name,degree,title,ext,int}], hodName, hodTitle }  (today / exam are noticeDateParts_ results) */
function noticeDocumentXml_(d, logo) {
  var B = { b: true }, body = '';
  if (logo) body += dxP_(dxLogo_(logo), { jc: 'center', after: 60 });
  body += dxP_(dxRun_('UNIVERSITY OF ABUJA', { b: true, sz: 30 }), { jc: 'center', after: 0 }) +
    dxP_(dxRun_('FACULTY OF PHYSICAL SCIENCES', { b: true, sz: 26 }), { jc: 'center', after: 0 }) +
    dxP_(dxRun_('DEPARTMENT OF PHYSICS', { b: true, sz: 26 }), { jc: 'center', after: 0 }) +
    dxP_(dxRun_('INTERNAL MEMO', { b: true, sz: 26, u: true }), { jc: 'center', before: 160, after: 160 });
  var left = dxP_(dxRun_('From: ', B) + dxRun_(d.hodTitle), { after: 360 }) + dxP_(dxRun_('Ref: ', B) + dxRun_(d.ref), { after: 120 });
  var right = dxP_(dxRun_('To: ', B) + dxRun_('Dean, School of Postgraduate Studies'), { after: 120 }) + dxP_(dxRun_('Through:', B), { after: 0 }) +
    dxP_(dxRun_('The Dean, Faculty of Physical Sciences'), { after: 120 }) + dxP_(dxRun_('Date: ', B) + dxDateRuns_(d.today), { after: 120 });
  body += dxTbl_([4900, 4910], [[left, right]], false) +
    dxP_('', { after: 60 }) + dxP_(dxRun_('Sir,'), { after: 120 }) + dxP_(dxRun_('NOTIFICATION FOR EXTERNAL EXAMINATION', { b: true, u: true }), { after: 120 }) +
    dxP_(dxRun_('I write to inform you that the following ' + d.specs + ' students will be examined by an external examiner on the ') + dxDateRuns_(d.exam) + dxRun_('.'), { jc: 'both' }) +
    dxP_(dxRun_('Also, I am, by this notice, requesting the appointment of a PG representative during the examination by the PG School.'), { jc: 'both' }) +
    dxP_(dxRun_('Venue: ', B) + dxRun_(d.venue), { after: 40 }) + dxP_(dxRun_('Time: ', B) + dxRun_(d.time), { after: 120 });
  body += dxTable_([630, 1980, 2465, 3565, 1170], ['S/N', 'REG. NO', 'NAME', 'TOPIC', 'DEGREE IN VIEW'],
    d.students.map(function (s, i) { return [(i + 1) + '.', s.reg, s.name, s.title, s.degree]; }), 21);
  body += dxP_(dxRun_('Attached are the evidence of payment for the examination and school fees, plagiarism test result, External Examiner appointment letter, and a copy of the Dissertation/Thesis.'), { before: 160, jc: 'both' }) +
    dxP_('', { after: 360 }) + dxP_(dxRun_(d.hodName), { after: 0, keepNext: true }) +
    dxP_(dxRun_(d.hodTitle), { after: 0, sect: '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="700" w:right="836" w:bottom="900" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>' });
  // annex: landscape
  body += dxP_(dxRun_('Ref: ' + d.ref + '   |   Examiners for the external examination of ', B) + dxDateRuns_(d.exam, B), { after: 160 });
  body += dxTable_([715, 2135, 1915, 1260, 3780, 2430, 2070], ['S/N', 'REG. NO', 'NAME', 'DEGREE IN VIEW', 'DISSERTATION/THESIS', 'EXTERNAL', 'INTERNAL'],
    d.students.map(function (s, i) { return [(i + 1) + '.', s.reg, s.name, s.degree, s.title, s.ext, s.int]; }), 21);
  body += dxP_('', { after: 360 }) + dxP_(dxRun_(d.hodName), { after: 0, keepNext: true }) + dxP_(dxRun_(d.hodTitle), { after: 0 });
  body += '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1080" w:right="806" w:bottom="835" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + DX_NS_ + '><w:body>' + body + '</w:body></w:document>';
}
function noticeStylesXml_() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>';
}
function noticeContentTypesXml_() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>';
}
function noticeRootRelsXml_() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
}
function noticeDocRelsXml_(logo) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    (logo ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.' + logo.ext + '"/>' : '') + '</Relationships>';
}
/** PNG / JPEG only: { ext, w, h } read from the file header, or null. bytes may be signed (Apps Script) or unsigned. */
function noticeImageInfo_(bytes) {
  var b = function (i) { return (bytes[i] & 255); };
  if (bytes.length > 24 && b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4E && b(3) === 0x47)
    return { ext: 'png', w: b(16) * 16777216 + b(17) * 65536 + b(18) * 256 + b(19), h: b(20) * 16777216 + b(21) * 65536 + b(22) * 256 + b(23) };
  if (bytes.length > 4 && b(0) === 0xFF && b(1) === 0xD8) {
    var i = 2;
    while (i + 9 < bytes.length) {
      if (b(i) !== 0xFF) { i++; continue; }
      var mk = b(i + 1);
      if (mk >= 0xC0 && mk <= 0xCF && mk !== 0xC4 && mk !== 0xC8 && mk !== 0xCC) return { ext: 'jpg', h: b(i + 5) * 256 + b(i + 6), w: b(i + 7) * 256 + b(i + 8) };
      i += 2 + b(i + 2) * 256 + b(i + 3);
    }
    return { ext: 'jpg', w: 0, h: 0 };
  }
  return null;
}
function noticeLogo_() {
  var id = String(getSetting_('LETTER_LOGO_FILE_ID', NOTICE_LOGO_DEFAULT_ID) || '').trim(); if (!id) return null;
  var blob = null;
  try { blob = DriveApp.getFileById(id).getBlob(); } catch (e) { Logger.log('notice logo (Drive): ' + e); }
  if (!blob) { try { var r = UrlFetchApp.fetch('https://drive.google.com/thumbnail?id=' + id + '&sz=w600', { muteHttpExceptions: true }); if (r.getResponseCode() === 200) blob = r.getBlob(); } catch (e2) { Logger.log('notice logo (thumbnail): ' + e2); } }
  if (!blob) return null;
  var bytes = blob.getBytes(), info = noticeImageInfo_(bytes); if (!info) return null;   // e.g. WebP / GIF / SVG are not embedded
  var cy = 777240, cx = (info.w && info.h) ? Math.min(Math.round(cy * info.w / info.h), 1800000) : cy;
  return { ext: info.ext, bytes: bytes, cx: cx, cy: cy };
}
function noticeDocxBlob_(d, fileName) {
  var logo = noticeLogo_(), parts = [
    Utilities.newBlob(noticeContentTypesXml_(), 'text/xml', '[Content_Types].xml'),
    Utilities.newBlob(noticeRootRelsXml_(), 'text/xml', '_rels/.rels'),
    Utilities.newBlob(noticeDocumentXml_(d, logo), 'text/xml', 'word/document.xml'),
    Utilities.newBlob(noticeStylesXml_(), 'text/xml', 'word/styles.xml'),
    Utilities.newBlob(noticeDocRelsXml_(logo), 'text/xml', 'word/_rels/document.xml.rels')];
  if (logo) parts.push(Utilities.newBlob(logo.bytes, logo.ext === 'png' ? 'image/png' : 'image/jpeg', 'word/media/logo.' + logo.ext));
  var z = Utilities.zip(parts, fileName); z.setContentType(DOCX_MIME); return { blob: z, hasLogo: !!logo };
}

/** p = { groupKey, regNumbers:[...], examDate:'YYYY-MM-DD', time, venue, ref (optional override) }. Returns { name, b64, ref, count, logo }. */
function api_generateExamNotice_l(token, p) {
  var user = requireUser_(token); assertRole_(user, ['PG_Coordinator', 'HoD'], 'Only the HoD or PG Coordinator can generate this notification.');
  p = p || {};
  var exam = noticeDateParts_(p.examDate); if (!exam) throw new Error('Choose the examination date.');
  if (String(p.examDate) < noticeToday_()) throw new Error('The examination date cannot be in the past.');
  var time = cleanText_(p.time, 1, 20, 'The time'), venue = cleanText_(p.venue, 1, 80, 'The venue');
  var regs = (Array.isArray(p.regNumbers) ? p.regNumbers : []).map(String);
  if (!regs.length) throw new Error('Tick at least one student.'); if (regs.length > 40) throw new Error('Select at most 40 students per letter.');
  var grp = noticeBuildGroups_().filter(function (g) { return g.key === String(p.groupKey); })[0];
  if (!grp) throw new Error('That examiner group is no longer available. Refresh the page and try again.');
  var chosen = grp.students.filter(function (s) { return regs.indexOf(s.regNumber) !== -1; });
  if (chosen.length !== regs.length) throw new Error('Some selected students no longer belong to this External Examiner. Refresh the page and try again.');
  chosen.forEach(function (s) { if (s.issues.length) throw new Error(s.name + ': ' + s.issues.join('; ') + '. Fix this first.'); });
  var refIn = String(p.ref || '').trim(), auto = !refIn, ref;
  if (refIn) { if (!/^[A-Za-z0-9\/\-. ]{3,60}$/.test(refIn)) throw new Error('The reference may contain only letters, digits, / - . and spaces.'); ref = refIn; } else ref = noticeNextRef_(false);
  var specs = []; chosen.forEach(function (s) { if (s.specialisation && specs.indexOf(s.specialisation) === -1) specs.push(s.specialisation); });
  var now = noticeDateParts_(noticeToday_());
  var d = { ref: ref, today: now, exam: exam, time: time, venue: venue, specs: specs.join('/') || 'Physics', hodName: getSetting_('HOD_NAME', 'Dr. Medina Umar'), hodTitle: getSetting_('HOD_TITLE', 'Ag. HOD, Physics'),
    students: chosen.map(function (s) { return { reg: s.regNumber, name: s.name, degree: s.degree, title: s.title, ext: grp.examiner.line, int: s.internal }; }) };
  var fileName = 'Notification_External_Examination_' + ref.replace(/[^A-Za-z0-9]+/g, '-') + '_' + p.examDate + '.docx';
  var out = noticeDocxBlob_(d, fileName);
  if (auto) noticeNextRef_(true);   // the number is used only once the letter has been built
  try {   // keep a private archive copy for the HoD and PG Coordinator(s)
    var folder = driveFolderOrRoot_('EXAM_NOTICES');
    var file = folder.createFile(out.blob); lockFile_(file);
    readTable_('Users').forEach(function (u) { if ((u.role === 'PG_Coordinator' || u.role === 'HoD') && toBool_(u.active) && String(u.status) === 'Approved') grantFileRole_(file.getId(), u.email, 'reader'); });
  } catch (e) { Logger.log('notice archive: ' + e); }
  chosen.forEach(function (s) { logAudit_(user.id, user.regNumber, 'EXAM_NOTICE', s.regNumber, 'Ref ' + ref + '; examination ' + p.examDate + ' ' + time); });
  return { name: fileName, b64: Utilities.base64Encode(out.blob.getBytes()), ref: ref, count: chosen.length, logo: out.hasLogo };
}
function api_generateExamNotice() { return L_(api_generateExamNotice_l, arguments); }


/* =========================== ONE-TIME MIGRATION: UPPERCASE SURNAMES ===========================
 * Run from the Apps Script editor (select the function, press Run, then open View > Execution log):
 *   1. previewSurnameUppercase()  - changes NOTHING; lists every student whose surname would change.
 *   2. applySurnameUppercase()    - makes the changes (Students.surname, the surname at the end of the student's
 *                                   Users.fullName, and name-only snapshot cells that match exactly).
 * Back up the spreadsheet first (File > Make a copy). Safe to run again: students already in uppercase are skipped.
 * Free-text history (messages bodies, audit log, submission history, notification text) is deliberately left untouched. */
var SURNAME_SNAPSHOT_COLUMNS_ = [   // sheet, column holding a name, column holding the student's reg number
  { sheet: 'Messages', nameCol: 'fromName', regCol: 'regNumber' },
  { sheet: 'SubComments', nameCol: 'byName', regCol: 'regNumber' },
  { sheet: 'Actions', nameCol: 'ownerName', regCol: 'ownerReg' },
  { sheet: 'Concerns', nameCol: 'createdBy', regCol: 'createdByReg' },
  { sheet: 'Submissions', nameCol: 'createdBy', regCol: 'regNumber' },
  { sheet: 'Meetings', nameCol: 'createdBy', regCol: 'regNumber' }
];
function previewSurnameUppercase() { return migrateSurnamesToUppercase_(true); }
function applySurnameUppercase() { return migrateSurnamesToUppercase_(false); }
function migrateSurnamesToUppercase_(dryRun) {
  var students = readTable_('Students'), users = readTable_('Users'), plan = [], review = [];
  var tailRe = function (s) { return new RegExp(String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i'); };
  students.forEach(function (s) {
    var oldSur = String(s.surname === undefined || s.surname === null ? '' : s.surname), newSur = toUpperName_(oldSur);
    if (!newSur || oldSur === newSur) return;
    var u = users.filter(function (x) { return String(x.regNumber) === String(s.regNumber) && x.role === 'Student'; })[0] || null;
    var oldFull = u ? String(u.fullName || '') : '', newFull = oldFull, fullNote = '';
    if (u && oldFull) {
      var trimmedSur = oldSur.replace(/\s+/g, ' ').trim();
      if (tailRe(trimmedSur).test(oldFull)) newFull = oldFull.replace(tailRe(trimmedSur), newSur);
      else { newFull = oldFull; fullNote = 'fullName does not end with the surname - left as is'; }
    }
    var oldDisplay = fullNameOf_(s), newDisplay = [s.firstName, s.otherNames, newSur].filter(Boolean).join(' ');
    plan.push({ reg: s.regNumber, student: s, user: u, oldSur: oldSur, newSur: newSur, oldFull: oldFull, newFull: newFull, oldDisplay: oldDisplay, newDisplay: newDisplay });
    if (fullNote) review.push(s.regNumber + ': ' + fullNote + ' (' + oldFull + ')');
  });
  var changedCells = 0;
  plan.forEach(function (p) {
    Logger.log((dryRun ? '[PREVIEW] ' : '[APPLY] ') + p.reg + '  surname: ' + p.oldSur + '  ->  ' + p.newSur + (p.user && p.newFull !== p.oldFull ? '   | login name: ' + p.oldFull + '  ->  ' + p.newFull : ''));
    if (dryRun) return;
    updateRow_('Students', p.student.id, { surname: p.newSur });
    if (p.user && p.newFull !== p.oldFull) updateRow_('Users', p.user.id, { fullName: p.newFull });
    var olds = {}; olds[p.oldFull] = p.newFull; olds[p.oldDisplay] = p.newDisplay;
    SURNAME_SNAPSHOT_COLUMNS_.forEach(function (c) {
      try {
        readTable_(c.sheet).forEach(function (r) {
          if (String(r[c.regCol]) !== String(p.reg)) return;
          var cur = String(r[c.nameCol] || '');
          if (cur && olds.hasOwnProperty(cur) && olds[cur] !== cur) { var patch = {}; patch[c.nameCol] = olds[cur]; updateRow_(c.sheet, r.id, patch); changedCells++; }
        });
      } catch (e) { Logger.log('Skipped ' + c.sheet + '.' + c.nameCol + ': ' + e); }
    });
    logAudit_('system', 'migration', 'SURNAME_UPPERCASE', p.reg, p.oldSur + ' -> ' + p.newSur);
  });
  var summary = (dryRun ? 'PREVIEW ONLY - nothing was changed. ' : 'DONE. ') + plan.length + ' student surname(s) ' + (dryRun ? 'would be' : 'were') + ' converted to uppercase out of ' + students.length + '.' +
    (dryRun ? '' : ' ' + changedCells + ' name-only cell(s) in other sheets were also updated.');
  Logger.log(summary);
  if (review.length) Logger.log('Needs a manual look:\n' + review.join('\n'));
  return summary;
}

/* ---- One-off migration: re-apply the Title field rules to titles already in the sheet ----
 * The Title field is stored with toTitleText_(): curly apostrophes straightened, runs of spaces collapsed, ends trimmed,
 * every word capitalised (small words such as "of", "and", "the" stay lowercase unless first or after a colon),
 * listed acronyms (FCT, NNPC, HIV, pH, NaCl ...), mixed-case words (ZnO, PhD) and words with a capital and a digit (CO2) kept as they are. Titles entered before that rule existed may be
 * ALL CAPS, all lowercase or irregularly spaced. Run previewThesisTitles() first and read the log (View > Logs),
 * then run applyThesisTitles(). Only the title text changes: titleStatus, who confirmed it and the dates are untouched,
 * so Confirmed titles stay Confirmed. Title Approval requests keep the same wording as the student's record. */
function previewThesisTitles() { return migrateThesisTitles_(true); }
function applyThesisTitles() { return migrateThesisTitles_(false); }
function migrateThesisTitles_(dryRun) {
  var students = readTable_('Students'), plan = [], skipped = [];
  students.forEach(function (s) {
    var oldT = String(s.thesisTitle === undefined || s.thesisTitle === null ? '' : s.thesisTitle);
    if (!oldT.trim()) return;
    // toTitleText_ converts an ALL-CAPS title itself: only listed acronyms, words with a digit and bracketed words keep their capitals.
    // An unlisted acronym outside brackets (e.g. NIWA) becomes Niwa, so flag those titles for a manual look.
    var allCaps = /[A-Z]/.test(oldT) && !/[a-z]/.test(oldT);
    var newT = toTitleText_(oldT);
    if (allCaps) skipped.push(s.regNumber + ': was ALL CAPS - check for acronyms that are not on the list in "' + newT + '"');
    if (newT === oldT) return;
    if (newT.length > 400) { skipped.push(s.regNumber + ': title is over 400 characters - left as is'); return; }
    plan.push({ student: s, reg: s.regNumber, oldT: oldT, newT: newT });
  });
  var intentCells = 0, hasIntentTitle = (HEADERS.PresentationIntents || []).indexOf('title') > -1;
  if (!dryRun) lockAcquire_(30000);
  try {
    plan.forEach(function (p) {
      Logger.log((dryRun ? '[PREVIEW] ' : '[APPLY] ') + p.reg + ':  ' + p.oldT + '  ->  ' + p.newT);
      if (dryRun) return;
      updateRow_('Students', p.student.id, { thesisTitle: p.newT });
      if (hasIntentTitle) {
        try {
          readTable_('PresentationIntents').forEach(function (r) {
            if (String(r.regNumber) === String(p.reg) && r.kind === 'Title Approval' && String(r.title || '') === p.oldT) {
              updateRow_('PresentationIntents', r.id, { title: p.newT }); intentCells++;
            }
          });
        } catch (e) { Logger.log('Skipped PresentationIntents for ' + p.reg + ': ' + e); }
      }
      logAudit_('system', 'migration', 'THESIS_TITLE_FORMAT', p.reg, (p.oldT + ' -> ' + p.newT).slice(0, 200));
    });
  } finally { if (!dryRun) lockRelease_(); }
  var summary = (dryRun ? 'PREVIEW ONLY - nothing was changed. ' : 'DONE. ') + plan.length + ' title(s) ' + (dryRun ? 'would be' : 'were') + ' reformatted out of ' +
    students.filter(function (s) { return String(s.thesisTitle || '').trim(); }).length + ' on record.' + (dryRun || !intentCells ? '' : ' ' + intentCells + ' matching Title Approval request(s) updated too.');
  Logger.log(summary);
  if (skipped.length) Logger.log('Needs a manual look:\n' + skipped.join('\n'));
  return summary;
}