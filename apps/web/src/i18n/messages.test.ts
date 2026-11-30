import { describe, expect, it, vi } from 'vitest';
import landingAr from '../../../../prototypes/landing/i18n/ar.json';
import landingEn from '../../../../prototypes/landing/i18n/en.json';
import landingTr from '../../../../prototypes/landing/i18n/tr.json';
import { DEFAULT_LOCALE, IS_DRAFT, LOCALES, MESSAGES, flatten, isLocale, type MessageKey } from './messages';
import { translate } from './translate';

const LANDING = { tr: flatten(landingTr), en: flatten(landingEn), ar: flatten(landingAr) };
const sortedKeys = (locale: (typeof LOCALES)[number]) => Object.keys(MESSAGES[locale]).sort();

describe('locale files', () => {
  it('support exactly TR, EN and AR, with TR as the default', () => {
    expect([...LOCALES]).toEqual(['tr', 'en', 'ar']);
    expect(DEFAULT_LOCALE).toBe('tr');
    expect(isLocale('en')).toBe(true);
    expect(isLocale('de')).toBe(false);
    expect(isLocale(null)).toBe(false);
  });

  it('have identical key sets in all three languages', () => {
    expect(sortedKeys('en')).toEqual(sortedKeys('tr'));
    expect(sortedKeys('ar')).toEqual(sortedKeys('tr'));
  });

  it('carry the reusable subset ported from the landing page (meta, lang, common)', () => {
    const keys = sortedKeys('tr');
    for (const key of ['meta.title', 'meta.description', 'lang.label', 'lang.tr', 'lang.en', 'lang.ar', 'common.loading', 'common.soon', 'common.skipToContent', 'common.backHome']) {
      expect(keys).toContain(key);
    }
  });

  it('have no empty string and no stray whitespace', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(MESSAGES[locale])) {
        expect(value.trim(), `${locale}:${key} is empty`).not.toBe('');
        expect(value, `${locale}:${key} has leading/trailing/double spaces`).toBe(value.replace(/\s{2,}/g, ' ').trim());
      }
    }
  });

  it('keep EN and AR flagged as drafts and TR as the reviewed reference', () => {
    expect(IS_DRAFT).toEqual({ tr: false, en: true, ar: true });
  });

  it('wrap Arabic strings that mix letters and digits in RLI…PDI (design-decisions §3)', () => {
    for (const [key, value] of Object.entries(MESSAGES.ar)) {
      if (/[؀-ۿ]/.test(value) && /[0-9]/.test(value)) {
        expect(value.startsWith('⁧') && value.endsWith('⁩'), `ar:${key} must be wrapped`).toBe(true);
      }
    }
  });

  it('stay identical to the landing page wherever both define the same key (no drift between P1 and the app)', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of Object.entries(MESSAGES[locale])) {
        const landing = LANDING[locale][key];
        if (landing === undefined) continue; // app-only key, listed below
        expect(value, `${locale}:${key} differs from the landing page`).toBe(landing);
      }
    }
  });

  it('keep the app-only keys on an explicit list (add a key here on purpose, never by accident)', () => {
    const appOnly = sortedKeys('tr').filter((key) => LANDING.tr[key] === undefined);
    expect(appOnly).toEqual([
      'account.activateLead',
      'account.activateLeadNoCompany',
      'account.activateSubmit',
      'account.activateTitle',
      'account.activating',
      'account.backToSignIn',
      'account.confirmPassword',
      'account.doneResetMember',
      'account.doneResetPlatform',
      'account.doneResetTitle',
      'account.errContainsIdentity',
      'account.errSameAsCurrent',
      'account.errTooCommon',
      'account.errTooLong',
      'account.errTooRepetitive',
      'account.errTooShort',
      'account.errWait',
      'account.forgot',
      'account.goSignIn',
      'account.invalidActivate',
      'account.invalidReset',
      'account.invalidTitle',
      'account.mismatch',
      'account.newPassword',
      'account.passwordHint',
      'account.requestAnother',
      'account.requestDone',
      'account.requestDoneTitle',
      'account.requestLead',
      'account.requestSubmit',
      'account.requestTitle',
      'account.resetLead',
      'account.resetSubmit',
      'account.resetTitle',
      'account.resetting',
      'account.sending',
      'area.be',
      'area.db',
      'area.fe',
      'area.ts',
      'audit.actActivated',
      'audit.actCompanyCreated',
      'audit.actCompanyStatus',
      'audit.actCompanyUpdated',
      'audit.actDeny',
      'audit.actInvitationFailed',
      'audit.actInvitationSent',
      'audit.actLogin',
      'audit.actLoginBlocked',
      'audit.actLoginFailed',
      'audit.actLogout',
      'audit.actMemberDisabled',
      'audit.actMemberEnabled',
      'audit.actMemberInvited',
      'audit.actPasswordChanged',
      'audit.actReset',
      'audit.actResetRequested',
      'audit.actorPlatform',
      'audit.actorSystem',
      'audit.actorUser',
      'audit.all',
      'audit.allCompanies',
      'audit.areaMember',
      'audit.areaPlatform',
      'audit.blockedExpired',
      'audit.blockedFrozen',
      'audit.blockedMissing',
      'audit.caption',
      'audit.clear',
      'audit.colAction',
      'audit.colActor',
      'audit.colCompany',
      'audit.colDetails',
      'audit.colTime',
      'audit.count',
      'audit.empty',
      'audit.emptyAll',
      'audit.filterAction',
      'audit.filterCompany',
      'audit.lead',
      'audit.loadMore',
      'audit.loadingMore',
      'audit.noCompany',
      'audit.title',
      'audit.unknownCompany',
      'auth.brandSide',
      'auth.brandTagline1',
      'auth.brandTagline2',
      'auth.email',
      'auth.errors.emailUnavailable',
      'auth.errors.generic',
      'auth.errors.invalidCredentials',
      'auth.errors.invalidEmail',
      'auth.errors.network',
      'auth.errors.required',
      'auth.errors.tooMany',
      'auth.errors.unavailable',
      'auth.hidePassword',
      'auth.inviteOnly',
      'auth.password',
      'auth.sessionEnded',
      'auth.showPassword',
      'auth.signIn',
      'auth.signInLead',
      'auth.signInTitle',
      'auth.signOut',
      'auth.signingIn',
      'auth.stepApproval',
      'auth.stepClient',
      'auth.stepDelivery',
      'auth.stepModule',
      'auth.stepTask',
      'blueprint.apply',
      'blueprint.applying',
      'blueprint.approve',
      'blueprint.back',
      'blueprint.blockedArchived',
      'blueprint.blockedNotDraft',
      'blueprint.blockedNotEmpty',
      'blueprint.blockedNotManager',
      'blueprint.counts',
      'blueprint.errUnknown',
      'blueprint.forProject',
      'blueprint.lead',
      'blueprint.legend',
      'blueprint.pickFirst',
      'blueprint.previewFailed',
      'blueprint.previewTitle',
      'blueprint.title',
      'chart.empty',
      'chart.total',
      'clients.caption',
      'clients.colContact',
      'clients.colEmail',
      'clients.colName',
      'clients.colProjects',
      'clients.createdOk',
      'clients.edit',
      'clients.editFor',
      'clients.editTitle',
      'clients.empty',
      'clients.emptyTitle',
      'clients.errNameTaken',
      'clients.fieldContact',
      'clients.fieldEmail',
      'clients.fieldName',
      'clients.fieldNote',
      'clients.lead',
      'clients.new',
      'clients.newTitle',
      'clients.noAccess',
      'clients.title',
      'clients.updatedOk',
      'combobox.empty',
      'combobox.results',
      'combobox.toggle',
      'companies.all',
      'companies.caption',
      'companies.clear',
      'companies.colCompany',
      'companies.colEnd',
      'companies.colOwner',
      'companies.colSeats',
      'companies.colStatus',
      'companies.count',
      'companies.countOne',
      'companies.emptyHint',
      'companies.lead',
      'companies.noMatchHint',
      'companies.noMatchTitle',
      'companies.noOwner',
      'companies.ownerActive',
      'companies.ownerDisabled',
      'companies.ownerInvited',
      'companies.search',
      'companies.status',
      'companies.title',
      'company.actCreated',
      'company.actStatus',
      'company.actUpdated',
      'company.actWithReason',
      'company.activityEmpty',
      'company.activityTitle',
      'company.back',
      'company.cancel',
      'company.confirmExpire',
      'company.confirmFreeze',
      'company.confirmReactivate',
      'company.created',
      'company.editTitle',
      'company.end',
      'company.errAlreadyActive',
      'company.errBelowMembers',
      'company.errDateOrder',
      'company.errInvalidDate',
      'company.errNotFound',
      'company.errResendWait',
      'company.errSeatCapRange',
      'company.errTooLong',
      'company.errUnchanged',
      'company.expire',
      'company.expireBody',
      'company.expireTitle',
      'company.freeze',
      'company.freezeBody',
      'company.freezeTitle',
      'company.inviteActive',
      'company.inviteDisabled',
      'company.inviteNotDelivered',
      'company.invitePending',
      'company.inviteSent',
      'company.inviteTitle',
      'company.language',
      'company.name',
      'company.noChanges',
      'company.noOwner',
      'company.notFoundHint',
      'company.notFoundTitle',
      'company.owner',
      'company.period',
      'company.periodValue',
      'company.reactivate',
      'company.reactivateBody',
      'company.reactivateTitle',
      'company.reason',
      'company.reasonHint',
      'company.reasonLabel',
      'company.resend',
      'company.save',
      'company.saved',
      'company.saving',
      'company.seatCap',
      'company.seatCapHint',
      'company.seats',
      'company.sending',
      'company.start',
      'company.statusChanged',
      'company.statusNow',
      'company.statusTitle',
      'company.statusUpdated',
      'company.summary',
      'company.working',
      'dash.actAdded',
      'dash.actComment',
      'dash.actMove',
      'dash.actRemoved',
      'dash.activityNone',
      'dash.activityTitle',
      'dash.areaLine',
      'dash.areaNone',
      'dash.areasAside',
      'dash.areasNote',
      'dash.areasTitle',
      'dash.chartApprovalsAlt',
      'dash.chartApprovalsFailed',
      'dash.chartApprovalsNone',
      'dash.chartApprovalsTitle',
      'dash.chartPeak',
      'dash.chartStatusAlt',
      'dash.chartStatusAside',
      'dash.chartStatusNone',
      'dash.chartStatusTitle',
      'dash.colDev',
      'dash.colDone',
      'dash.colDue',
      'dash.colProgress',
      'dash.colProject',
      'dash.colTask',
      'dash.colWait',
      'dash.dateLine',
      'dash.greetDev',
      'dash.greetDevNone',
      'dash.greetReview',
      'dash.greetReviewNone',
      'dash.healthAside',
      'dash.healthNone',
      'dash.healthTitle',
      'dash.kpiMyReview',
      'dash.kpiMyReviewNote',
      'dash.kpiOpen',
      'dash.kpiOpenNote',
      'dash.kpiOverdue',
      'dash.kpiOverdueNone',
      'dash.kpiOverdueNote',
      'dash.kpiProgress',
      'dash.kpiProgressNone',
      'dash.kpiProgressNote',
      'dash.kpiProjects',
      'dash.kpiProjectsNote',
      'dash.kpiProjectsNoteOk',
      'dash.kpiReturned',
      'dash.kpiReturnedNote',
      'dash.kpiReview',
      'dash.kpiReviewNote',
      'dash.kpiReviewNoteNone',
      'dash.kpiWeek',
      'dash.kpiWeekSame',
      'dash.late',
      'dash.myAside',
      'dash.myNone',
      'dash.myTitle',
      'dash.noDue',
      'dash.open',
      'dash.openFor',
      'dash.periodDay',
      'dash.periodGroup',
      'dash.periodMonth',
      'dash.periodWeek',
      'dash.progressFor',
      'dash.queueAside',
      'dash.queueEmpty',
      'dash.queueTitle',
      'dash.rangeDay',
      'dash.rangeMonth',
      'dash.rangeWeek',
      'dash.returnedAside',
      'dash.returnedNone',
      'dash.returnedTitle',
      'dash.viewAll',
      'dash.viewMine',
      'delivery.add',
      'delivery.addTitle',
      'delivery.added',
      'delivery.checklistTitle',
      'delivery.empty',
      'delivery.errClosed',
      'delivery.errModule',
      'delivery.errTooMany',
      'delivery.fieldKind',
      'delivery.fieldModule',
      'delivery.fieldRequired',
      'delivery.fieldTitle',
      'delivery.kindDocument',
      'delivery.kindFile',
      'delivery.kindOther',
      'delivery.kindTest',
      'delivery.lead',
      'delivery.notReady',
      'delivery.notReadyNote',
      'delivery.noteClosed',
      'delivery.noteManagerOnly',
      'delivery.noteManual',
      'delivery.optional',
      'delivery.ready',
      'delivery.readyNote',
      'delivery.reasonMissing',
      'delivery.reasonNoChecklist',
      'delivery.reasonNoTasks',
      'delivery.reasonTasksOpen',
      'delivery.reasonsTitle',
      'delivery.remove',
      'delivery.removeItem',
      'delivery.removed',
      'delivery.reqSummary',
      'delivery.required',
      'delivery.tasksSummary',
      'delivery.tickedBy',
      'delivery.tickedMsg',
      'delivery.title',
      'delivery.untickedMsg',
      'delivery.wholeProject',
      'dialog.close',
      'editor.add',
      'editor.addModule',
      'editor.addModuleTitle',
      'editor.addTask',
      'editor.addTaskTo',
      'editor.adding',
      'editor.assigned',
      'editor.assigneeFor',
      'editor.catalogueNone',
      'editor.catalogueTasks',
      'editor.colActions',
      'editor.colAssignee',
      'editor.confirmRemove',
      'editor.depsHint',
      'editor.depsNone',
      'editor.edit',
      'editor.editModuleTitle',
      'editor.editTask',
      'editor.editTaskTitle',
      'editor.emptyPlan',
      'editor.errAssigneeDisabled',
      'editor.errAtEdge',
      'editor.errCycle',
      'editor.errIncomplete',
      'editor.errManagerHasTasks',
      'editor.errMemberHasTasks',
      'editor.errNotOnTeam',
      'editor.errTooManyDeps',
      'editor.errTooManyModules',
      'editor.errTooManyTasks',
      'editor.errUnknownModule',
      'editor.errUnknownTask',
      'editor.errUnknownUser',
      'editor.fieldArea',
      'editor.fieldCatalogue',
      'editor.fieldCriteria',
      'editor.fieldDeps',
      'editor.fieldDescription',
      'editor.fieldModuleDescription',
      'editor.fieldModuleName',
      'editor.fieldPriority',
      'editor.fieldTitle',
      'editor.modeCatalogue',
      'editor.modeCustom',
      'editor.moduleAdded',
      'editor.moduleRemoved',
      'editor.moduleSaved',
      'editor.moveDown',
      'editor.moveModuleDown',
      'editor.moveModuleUp',
      'editor.moveTaskDown',
      'editor.moveTaskUp',
      'editor.moveUp',
      'editor.needs',
      'editor.newTaskTitle',
      'editor.noTasks',
      'editor.remove',
      'editor.removeModule',
      'editor.removeModuleBody',
      'editor.removeModuleTitle',
      'editor.removeTask',
      'editor.removeTaskBody',
      'editor.removeTaskTitle',
      'editor.rename',
      'editor.renameModule',
      'editor.taskAdded',
      'editor.taskRemoved',
      'editor.taskSaved',
      'editor.unassigned',
      'editor.unassignedOk',
      'form.optional',
      'hub.tabBoard',
      'hub.tabDelivery',
      'hub.tabOverview',
      'hub.tabPlan',
      'hub.tabReleases',
      'hub.tabTasks',
      'hub.tabsLabel',
      'member.navClients',
      'member.navMyTasks',
      'member.navProjects',
      'member.navRecords',
      'member.navReview',
      'member.navSettings',
      'member.navTeam',
      'member.navWork',
      'member.roleDeveloper',
      'member.roleOwner',
      'member.rolePm',
      'myTasks.caption',
      'myTasks.colProject',
      'myTasks.empty',
      'myTasks.emptyFiltered',
      'myTasks.emptyTitle',
      'myTasks.filterProject',
      'myTasks.lead',
      'myTasks.title',
      'newCompany.another',
      'newCompany.cancel',
      'newCompany.companySection',
      'newCompany.create',
      'newCompany.creating',
      'newCompany.cta',
      'newCompany.doneNotDelivered',
      'newCompany.doneSent',
      'newCompany.doneTitle',
      'newCompany.lead',
      'newCompany.openCompany',
      'newCompany.ownerEmail',
      'newCompany.ownerEmailHint',
      'newCompany.ownerName',
      'newCompany.ownerSection',
      'newCompany.title',
      'notFound.back',
      'notFound.title',
      'overview.active',
      'overview.attention',
      'overview.byStatus',
      'overview.companies',
      'overview.daysLeft',
      'overview.daysLeftOne',
      'overview.emptyHint',
      'overview.emptyTitle',
      'overview.endingEmpty',
      'overview.endingTitle',
      'overview.endsToday',
      'overview.expired',
      'overview.frozen',
      'overview.lead',
      'overview.loadFailed',
      'overview.notActivated',
      'overview.notActivatedNone',
      'overview.refresh',
      'overview.retry',
      'overview.seats',
      'overview.seatsFill',
      'overview.seatsOf',
      'overview.statusTitle',
      'overview.title',
      'pagination.label',
      'pagination.next',
      'pagination.page',
      'pagination.prev',
      'plan.applied',
      'plan.choose',
      'plan.colArea',
      'plan.colPriority',
      'plan.colTask',
      'plan.criteria',
      'plan.empty',
      'plan.emptyNoAccess',
      'plan.moduleLabel',
      'plan.priorityHigh',
      'plan.priorityLow',
      'plan.priorityMedium',
      'plan.summary',
      'plan.title',
      'projectPage.add',
      'projectPage.addLabel',
      'projectPage.addNone',
      'projectPage.addPick',
      'projectPage.archive',
      'projectPage.archiveBody',
      'projectPage.archiveTitle',
      'projectPage.archivedNote',
      'projectPage.archivedOk',
      'projectPage.back',
      'projectPage.confirmArchive',
      'projectPage.crumb',
      'projectPage.detailsTitle',
      'projectPage.edit',
      'projectPage.editLead',
      'projectPage.editTitle',
      'projectPage.errArchived',
      'projectPage.errMember',
      'projectPage.labelClient',
      'projectPage.labelCreated',
      'projectPage.labelCreatedBy',
      'projectPage.labelDescription',
      'projectPage.labelDue',
      'projectPage.labelKey',
      'projectPage.labelManager',
      'projectPage.labelStatus',
      'projectPage.memberAdded',
      'projectPage.memberRemoved',
      'projectPage.noDescription',
      'projectPage.notFoundBody',
      'projectPage.notFoundTitle',
      'projectPage.nothingChanged',
      'projectPage.onlyManager',
      'projectPage.remove',
      'projectPage.removeFor',
      'projectPage.reopen',
      'projectPage.reopenedOk',
      'projectPage.save',
      'projectPage.saved',
      'projectPage.saving',
      'projectPage.teamEmpty',
      'projectPage.teamManager',
      'projectPage.teamTitle',
      'projects.caption',
      'projects.colClient',
      'projects.colDue',
      'projects.colKey',
      'projects.colManager',
      'projects.colName',
      'projects.colStatus',
      'projects.colTeam',
      'projects.create',
      'projects.createdOk',
      'projects.creating',
      'projects.emptyCanCreate',
      'projects.emptyFiltered',
      'projects.emptyMember',
      'projects.emptyTitle',
      'projects.errClient',
      'projects.errKey',
      'projects.errKeyTaken',
      'projects.errManager',
      'projects.fieldClient',
      'projects.fieldClientNone',
      'projects.fieldDescription',
      'projects.fieldDue',
      'projects.fieldKey',
      'projects.fieldKeyHint',
      'projects.fieldManager',
      'projects.fieldName',
      'projects.filterActive',
      'projects.filterAll',
      'projects.filterArchived',
      'projects.filterDraft',
      'projects.filterLabel',
      'projects.filterOpen',
      'projects.lead',
      'projects.new',
      'projects.newLead',
      'projects.newTitle',
      'projects.noClient',
      'projects.noDue',
      'projects.optionsFailed',
      'projects.seeOwn',
      'projects.seeOwnDev',
      'projects.statusActive',
      'projects.statusArchived',
      'projects.statusDraft',
      'projects.title',
      'publish.by',
      'publish.checkFailed',
      'publish.checking',
      'publish.confirm',
      'publish.confirmBody',
      'publish.confirmTitle',
      'publish.locked',
      'publish.notReady',
      'publish.pEmptyModules',
      'publish.pNoAssignee',
      'publish.pNoCriteria',
      'publish.pNoModules',
      'publish.publish',
      'publish.published',
      'publish.publishing',
      'publish.ready',
      'publish.title',
      'publish.version',
      'release.back',
      'release.capturedAt',
      'release.confirm',
      'release.create',
      'release.created',
      'release.discard',
      'release.discarded',
      'release.docFooter',
      'release.draftBadge',
      'release.draftHeading',
      'release.editTitle',
      'release.empty',
      'release.errClosed',
      'release.errDraftExists',
      'release.errFile',
      'release.errNotReady',
      'release.errPublished',
      'release.fieldNotes',
      'release.fieldTitle',
      'release.filesNote',
      'release.filesPickNote',
      'release.filesPickTitle',
      'release.filesTitle',
      'release.frozen',
      'release.gateAction',
      'release.gateLink',
      'release.gateNotReady',
      'release.gateReady',
      'release.gateTitle',
      'release.lead',
      'release.metaCaptured',
      'release.metaProject',
      'release.metaPublishedAt',
      'release.metaPublisher',
      'release.moduleNone',
      'release.newTitle',
      'release.noCandidates',
      'release.noFiles',
      'release.notFound',
      'release.noteClosed',
      'release.noteDraftExists',
      'release.noteManagerOnly',
      'release.notesTitle',
      'release.onlyManager',
      'release.open',
      'release.passportHeading',
      'release.printAction',
      'release.printHint',
      'release.publish',
      'release.publishedBadge',
      'release.publishedBy',
      'release.publishedMsg',
      'release.reqDone',
      'release.reqNone',
      'release.reqOpen',
      'release.reqTitle',
      'release.save',
      'release.saved',
      'release.snapshotTitle',
      'release.statFiles',
      'release.statRequirements',
      'release.statTasks',
      'release.summary',
      'release.taskLine',
      'release.tasksTitle',
      'release.title',
      'review.by',
      'review.caption',
      'review.empty',
      'review.emptyTitle',
      'review.lead',
      'review.noAccess',
      'review.since',
      'review.title',
      'shell.account',
      'shell.audit',
      'shell.bell',
      'shell.bellMine',
      'shell.bellNone',
      'shell.bellReview',
      'shell.breadcrumb',
      'shell.companies',
      'shell.crumbCompany',
      'shell.mainNav',
      'shell.menu',
      'shell.overview',
      'shell.platform',
      'shell.roleAdmin',
      'shell.search',
      'shell.searchPlaceholder',
      'shell.sectionPlatform',
      'shell.sectionRecords',
      'state.backHome',
      'state.forbiddenCode',
      'state.forbiddenTitle',
      'status.done',
      'status.inProgress',
      'status.inReview',
      'status.todo',
      'taskPage.back',
      'taskPage.closedNote',
      'taskPage.commentLabel',
      'taskPage.commentPosted',
      'taskPage.commentSend',
      'taskPage.commentSending',
      'taskPage.commentTitle',
      'taskPage.depLine',
      'taskPage.download',
      'taskPage.downloadFor',
      'taskPage.errEmpty',
      'taskPage.errMismatch',
      'taskPage.errName',
      'taskPage.errTooLarge',
      'taskPage.errTooMany',
      'taskPage.errType',
      'taskPage.eventAdded',
      'taskPage.eventComment',
      'taskPage.eventReason',
      'taskPage.eventRemoved',
      'taskPage.eventStatus',
      'taskPage.factsTitle',
      'taskPage.fileBy',
      'taskPage.fileRemoved',
      'taskPage.fileUploaded',
      'taskPage.filesChoose',
      'taskPage.filesEmpty',
      'taskPage.filesHint',
      'taskPage.filesTitle',
      'taskPage.filesUploading',
      'taskPage.labelArea',
      'taskPage.labelAssignee',
      'taskPage.labelCriteria',
      'taskPage.labelDeps',
      'taskPage.labelDescription',
      'taskPage.labelModule',
      'taskPage.labelPriority',
      'taskPage.labelStatus',
      'taskPage.noCriteria',
      'taskPage.noDeps',
      'taskPage.noDescription',
      'taskPage.notFound',
      'taskPage.removeFile',
      'taskPage.removeFileFor',
      'taskPage.sizeKb',
      'taskPage.sizeMb',
      'taskPage.timelineEmpty',
      'taskPage.timelineTitle',
      'tasks.actionFor',
      'tasks.approve',
      'tasks.approveBody',
      'tasks.approveTitle',
      'tasks.approvedBy',
      'tasks.closedNote',
      'tasks.colModule',
      'tasks.colMove',
      'tasks.columnEmpty',
      'tasks.count',
      'tasks.criteria',
      'tasks.emptyAll',
      'tasks.emptyFiltered',
      'tasks.errAlreadyChanged',
      'tasks.errBoardClosed',
      'tasks.errDependency',
      'tasks.errInvalidTransition',
      'tasks.errNotAllowed',
      'tasks.fieldReason',
      'tasks.filterAll',
      'tasks.filterArea',
      'tasks.filterAssignee',
      'tasks.filterMine',
      'tasks.filterModule',
      'tasks.filterStatus',
      'tasks.filterUnassigned',
      'tasks.goPlan',
      'tasks.moved',
      'tasks.notPublished',
      'tasks.notPublishedMember',
      'tasks.notPublishedTitle',
      'tasks.putBack',
      'tasks.returned',
      'tasks.sendBack',
      'tasks.sendBackBody',
      'tasks.sendBackTitle',
      'tasks.start',
      'tasks.submit',
      'team.actions',
      'team.actionsFor',
      'team.caption',
      'team.colEmail',
      'team.colLast',
      'team.colName',
      'team.colRole',
      'team.colState',
      'team.confirmDisable',
      'team.disable',
      'team.disableBody',
      'team.disableTitle',
      'team.disabledOk',
      'team.emptyHint',
      'team.enable',
      'team.enabledOk',
      'team.errOwner',
      'team.errRole',
      'team.errSeatCap',
      'team.fieldEmail',
      'team.fieldName',
      'team.fieldRole',
      'team.invite',
      'team.inviteLead',
      'team.inviteTitle',
      'team.invitedNotDelivered',
      'team.invitedOk',
      'team.lead',
      'team.neverSignedIn',
      'team.noAccess',
      'team.onlyOwner',
      'team.resend',
      'team.resentNotDelivered',
      'team.resentOk',
      'team.seatsFill',
      'team.seatsFull',
      'team.seatsFullNote',
      'team.seatsTitle',
      'team.send',
      'team.sending',
      'team.stateActive',
      'team.stateDisabled',
      'team.stateInvited',
      'team.title',
      'timeline.current',
      'timeline.done',
      'timeline.upcoming',
      'toast.dismiss',
      'toast.region',
    ]);
  });

  it('reuse the landing page wording verbatim for task statuses and technical areas (TR / EN / AR)', () => {
    const source: Record<string, string> = {
      'status.todo': 'story.s4.visual.step.todo',
      'status.inProgress': 'story.s4.visual.step.doing',
      'status.inReview': 'story.s4.visual.step.review',
      'status.done': 'story.s4.visual.step.done',
      'area.fe': 'story.s3.visual.area.fe',
      'area.be': 'story.s3.visual.area.be',
      'area.db': 'story.s3.visual.area.db',
      'area.ts': 'mock.modules.m6.name',
    };
    for (const locale of LOCALES) {
      for (const [appKey, landingKey] of Object.entries(source)) {
        expect(MESSAGES[locale][appKey], `${locale}:${appKey}`).toBe(LANDING[locale][landingKey]);
      }
    }
  });

  it('use the same wording as the landing form for «optional» (TR / EN / AR)', () => {
    expect(MESSAGES.tr['form.optional']).toBe('isteğe bağlı');
    expect(MESSAGES.en['form.optional']).toBe('optional');
    expect(MESSAGES.ar['form.optional']).toBe('اختياري');
  });
});

describe('flatten', () => {
  it('turns nested objects into dotted keys and skips top-level underscore flags', () => {
    expect(flatten({ _draft: true, a: { b: 'x', c: { d: 'y' } }, e: 'z' })).toEqual({ 'a.b': 'x', 'a.c.d': 'y', e: 'z' });
  });
});

describe('translate', () => {
  it('returns the text of the chosen language', () => {
    expect(translate('tr', 'common.loading')).toBe(MESSAGES.tr['common.loading']);
    expect(translate('en', 'common.loading')).toBe('Loading…');
    expect(translate('ar', 'common.loading')).toBe(MESSAGES.ar['common.loading']);
  });

  it('falls back to the key itself, and warns only once, when no language has it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = 'nope.never' as MessageKey;
    expect(translate('en', missing)).toBe('nope.never');
    expect(translate('ar', missing)).toBe('nope.never');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('replaces {name} placeholders and leaves unknown ones as written', () => {
    const original = MESSAGES.tr['common.loading'];
    MESSAGES.tr['common.loading'] = 'Üyeler: {n} / {max} ({x})';
    try {
      expect(translate('tr', 'common.loading', { n: 7, max: 15 })).toBe('Üyeler: 7 / 15 ({x})');
      expect(translate('tr', 'common.loading')).toBe('Üyeler: {n} / {max} ({x})');
    } finally {
      MESSAGES.tr['common.loading'] = original ?? '';
    }
  });
});

describe('plural messages (Intl.PluralRules)', () => {
  const bidi = (text: string) => text.replace(/[⁧⁩]/g, ''); // RLI / PDI isolates are for the display, not for the words
  const plurals = (locale: (typeof LOCALES)[number]) => Object.entries(MESSAGES[locale]).filter(([, value]) => /\{\w+,\s*plural,/.test(value));

  it('English: «1 task», «2 tasks»; a missing or unusable number takes the `other` form', () => {
    expect(translate('en', 'shell.bellReview', { n: 1 })).toBe('1 task waiting for review');
    expect(translate('en', 'shell.bellReview', { n: 2 })).toBe('2 tasks waiting for review');
    expect(translate('en', 'tasks.count', { count: 0 })).toBe('0 tasks');
    expect(translate('en', 'tasks.count')).toBe('{count} tasks');
    expect(translate('en', 'tasks.count', { count: '' })).toBe(' tasks');
  });

  it('a number that is already formatted still picks the right form (only its digits count)', () => {
    expect(translate('en', 'tasks.count', { count: '1' })).toBe('1 task');
    expect(translate('en', 'tasks.count', { count: '1.001' })).toBe('1.001 tasks');
    expect(translate('en', 'tasks.count', { count: '1,001' })).toBe('1,001 tasks');
  });

  it('Arabic uses all its forms: one, two, 3–10 (few), 11–99 (many), 100 and more (other), and 103 is «few» again', () => {
    const bell = (n: number) => bidi(translate('ar', 'shell.bellReview', { n }));
    expect(bell(1)).toBe('مهمة واحدة بانتظار المراجعة');
    expect(bell(2)).toBe('مهمتان بانتظار المراجعة');
    expect(bell(3)).toBe('3 مهام بانتظار المراجعة');
    expect(bell(10)).toBe('10 مهام بانتظار المراجعة');
    expect(bell(11)).toBe('11 مهمة بانتظار المراجعة');
    expect(bell(99)).toBe('99 مهمة بانتظار المراجعة');
    expect(bell(100)).toBe('100 مهمة بانتظار المراجعة');
    expect(bell(103)).toBe('103 مهام بانتظار المراجعة');
    const days = (n: number) => bidi(translate('ar', 'overview.daysLeft', { n }));
    expect([1, 2, 3, 11, 100].map(days)).toEqual(['بقي يوم واحد', 'بقي يومان', 'بقيت 3 أيام', 'بقي 11 يوماً', 'بقي 100 يوم']);
  });

  it('Turkish keeps one plain form: the noun does not change after a number', () => {
    expect(translate('tr', 'shell.bellReview', { n: 1 })).toBe('İncelemede bekleyen 1 görev');
    expect(translate('tr', 'shell.bellReview', { n: 5 })).toBe('İncelemede bekleyen 5 görev');
  });

  it('a message may hold several plural expressions, each with its own number', () => {
    expect(translate('en', 'plan.summary', { modules: 1, tasks: 5 })).toBe('1 module · 5 tasks');
    expect(translate('en', 'plan.summary', { modules: 3, tasks: 1 })).toBe('3 modules · 1 task');
    expect(bidi(translate('ar', 'plan.summary', { modules: 2, tasks: 1 }))).toBe('وحدتان · مهمة واحدة');
  });

  it('a broken expression is left exactly as written', () => {
    const original = MESSAGES.en['common.loading'];
    MESSAGES.en['common.loading'] = 'x {n, plural, one {a} other {b';
    try {
      expect(translate('en', 'common.loading', { n: 1 })).toBe('x {n, plural, one {a} other {b');
    } finally {
      MESSAGES.en['common.loading'] = original ?? '';
    }
  });

  it('every plural expression in the app parses, has an `other` form, and English and Arabic convert the same messages', () => {
    for (const locale of LOCALES) {
      for (const [key, value] of plurals(locale)) {
        const name = /\{(\w+),\s*plural,/.exec(value)![1]!;
        expect(translate(locale, key as MessageKey, { [name]: 7 }), `${locale}:${key}`).not.toMatch(/plural,/);
        expect(translate(locale, key as MessageKey, { [name]: 7 }), `${locale}:${key} has no «other» form`).not.toBe('');
      }
    }
    // the one English message Arabic words without a counted noun («…ومهامها وعددها {count}») needs no plural there
    expect(plurals('ar').map(([key]) => key).sort()).toEqual(plurals('en').map(([key]) => key).filter((key) => key !== 'editor.removeModuleBody').sort());
    expect(plurals('tr')).toEqual([]);
  });

  it('every Arabic plural message spells out one, two and few differently from each other', () => {
    for (const [key, value] of plurals('ar')) {
      const name = /\{(\w+),\s*plural,/.exec(value)![1]!;
      const forms = [1, 2, 5].map((n) => translate('ar', key as MessageKey, { [name]: n }));
      expect(new Set(forms).size, `ar:${key}`).toBe(3);
    }
  });
});

describe('Arabic interface text (system text is Arabic; names, titles and comments are user data and are never translated)', () => {
  const OWN_NAME = new Set(['lang.tr', 'lang.en']); // a language is named in its own language
  const TECHNICAL = new Set(['Blueprint', 'CODR', 'PDF', 'ATL', 'png', 'jpg', 'gif', 'webp', 'pdf', 'txt', 'md', 'csv', 'json']);
  const withoutSyntax = (text: string) =>
    text
      .replace(/\{\w+,\s*plural,/g, ' ')
      .replace(/\b(zero|one|two|few|many|other)\s*\{/g, ' ')
      .replace(/\{\w+\}/g, ' ');

  it('contain no Turkish letters (a Turkish word such as «Yapılacak» must never leak into the Arabic UI)', () => {
    for (const [key, value] of Object.entries(MESSAGES.ar)) {
      if (OWN_NAME.has(key)) continue;
      expect(/[çğıöşüÇĞİÖŞÜ]/.test(value), `ar:${key} has a Turkish letter`).toBe(false);
    }
  });

  it('contain no Latin word except a product or file-format term', () => {
    for (const [key, value] of Object.entries(MESSAGES.ar)) {
      if (OWN_NAME.has(key)) continue;
      const stray = (withoutSyntax(value).match(/[A-Za-z]{2,}/g) ?? []).filter((word) => !TECHNICAL.has(word));
      expect(stray, `ar:${key} has Latin words`).toEqual([]);
    }
  });

  it('name each role once: «مالك الشركة» is the owner, and «صاحب الشركة» is not used', () => {
    for (const [key, value] of Object.entries(MESSAGES.ar)) {
      expect(value.includes('صاحب الشركة'), `ar:${key}`).toBe(false);
    }
  });

  it('keep «Put back» on the exact Arabic label of the «To do» status', () => {
    expect(MESSAGES.ar['tasks.putBack']).toContain(MESSAGES.ar['status.todo']);
  });

  it('never conjugate a verb for a person whose name is user data (their gender is unknown): activity lines are passive', () => {
    const GENDERED_VERB = '(?:نقل|أضاف|أزال|علّق|حذف|اعتمد|نشر|أشّر|أنشأ|رفع)';
    const verbBeside = new RegExp(`${GENDERED_VERB}\s+\{name\}|\{name\}\s+${GENDERED_VERB}`);
    for (const key of ['dash.actMove', 'dash.actComment', 'dash.actAdded', 'dash.actRemoved', 'taskPage.eventStatus', 'taskPage.eventAdded', 'taskPage.eventRemoved', 'taskPage.eventComment', 'tasks.approvedBy', 'publish.by', 'release.publishedBy', 'delivery.tickedBy']) {
      const value = MESSAGES.ar[key];
      expect(value, `ar:${key} exists`).toBeTruthy();
      expect(verbBeside.test(value!), `ar:${key} puts a verb next to the person's name`).toBe(false);
      expect(value, `ar:${key} still shows who did it`).toContain('{name}');
    }
  });

  it('read an activity line in Arabic with the data inserted untouched', () => {
    const line = translate('ar', 'taskPage.eventStatus', { name: 'Elif Kaya', from: 'للتنفيذ', to: 'قيد التنفيذ' });
    expect(line.replace(/[⁦-⁩]/g, '')).toBe('نُقلت المهمة من «للتنفيذ» إلى «قيد التنفيذ» بواسطة Elif Kaya.');
    const feed = translate('ar', 'dash.actComment', { name: 'Mert Aydın', task: 'Parola sıfırlama' });
    expect(feed.replace(/[⁦-⁩]/g, '')).toBe('تعليق جديد من Mert Aydın على المهمة «Parola sıfırlama».');
  });

  it('give each Latin-script value a person typed its own bidi isolate (FSI…PDI), and leave Arabic text, numbers and the other languages alone', () => {
    const FSI = '⁨';
    const PDI = '⁩';
    const reason = 'Kabul ölçütündeki hata durumu karşılanmıyor; lütfen düzeltip tekrar incelemeye gönderin.';
    const RLI = '⁧'; // the whole Arabic message is already wrapped in RLI…PDI
    expect(translate('ar', 'taskPage.eventReason', { reason })).toBe(`${RLI}السبب: ${FSI}${reason}${PDI}${PDI}`);
    expect(translate('ar', 'taskPage.eventReason', { reason: 'المعيار غير مستوفى.' })).toBe(`${RLI}السبب: المعيار غير مستوفى.${PDI}`);
    expect(translate('ar', 'dash.kpiReviewNote', { age: '12 د' })).toBe('انتظار أقدمها: 12 د');
    expect(translate('en', 'taskPage.eventReason', { reason })).toBe(`Reason: ${reason}`);
    expect(translate('tr', 'taskPage.eventReason', { reason })).not.toContain(FSI);
  });
});
