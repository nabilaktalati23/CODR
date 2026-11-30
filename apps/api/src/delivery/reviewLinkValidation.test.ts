import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../http/errors.js';
import { DEFAULT_REVIEW_DAYS, parseReviewLinkCreate, parseReviewLinkPath, parseReviewLinkReleasePath, parseReviewLinkRevoke, REVIEW_DAYS } from './reviewLinkValidation.js';

/* RC-2, phase 1: the request rules of the team API for client review links. No database, no server: only the functions that check what arrives. */

function refusal(run: () => unknown): ApiHttpError {
  try {
    run();
  } catch (error) {
    if (error instanceof ApiHttpError) return error;
    throw error;
  }
  throw new Error('the input was accepted, a refusal was expected');
}
const fieldsOf = (run: () => unknown) => refusal(run).fields ?? [];

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const OTHER = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('the duration of a link (D-06)', () => {
  it('is 3, 7 or 14 days, 7 by default, and never more than the database\'s own 30-day limit', () => {
    expect([...REVIEW_DAYS]).toEqual([3, 7, 14]);
    expect(DEFAULT_REVIEW_DAYS).toBe(7);
    expect(Math.max(...REVIEW_DAYS)).toBeLessThanOrEqual(30);
  });

  it.each([[3], [7], [14]])('accepts %j days', (days) => {
    expect(parseReviewLinkCreate({ days })).toEqual({ days });
  });

  it('takes 7 days when nothing is sent: no body at all, or an empty object', () => {
    expect(parseReviewLinkCreate(undefined)).toEqual({ days: 7 });
    expect(parseReviewLinkCreate({})).toEqual({ days: 7 });
  });

  it('answers with a new object and leaves the body alone', () => {
    const body = { days: 14 };
    const out = parseReviewLinkCreate(body);
    expect(out).toEqual({ days: 14 });
    expect(out).not.toBe(body);
    expect(body).toEqual({ days: 14 });
  });

  it.each([[0], [1], [2], [4], [5], [6], [8], [10], [13], [15], [21], [29], [30], [31], [60], [365], [-3], [-7], [7.5], [3.0000001], [14.0001], [1e9]])('refuses %j days: not one of the three durations', (days) => {
    const error = refusal(() => parseReviewLinkCreate({ days }));
    expect(error.status).toBe(400);
    expect(error.code).toBe('validation_failed');
    expect(error.fields).toEqual([{ field: 'days', code: 'invalid_days' }]);
  });

  it.each([['7'], ['07'], [' 7'], ['7 '], ['seven'], [''], [null], [true], [false], [[]], [[7]], [{}], [{ days: 7 }]])('refuses %j as the duration: it must be a number', (days) => {
    expect(fieldsOf(() => parseReviewLinkCreate({ days }))).toEqual([{ field: 'days', code: 'invalid_type' }]);
  });

  it.each([[Number.NaN], [Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY]])('refuses %j as the duration', (days) => {
    const fields = fieldsOf(() => parseReviewLinkCreate({ days }));
    expect(fields).toHaveLength(1);
    expect(fields[0]?.field).toBe('days');
  });
});

describe('what a creation request may carry', () => {
  it.each([
    [{ days: 7, extra: 1 }],
    [{ extra: 1 }],
    [{ days: 7, expiresAt: '2030-01-01T00:00:00Z' }],
    [{ days: 7, createdById: ID }],
    [{ days: 7, revokedById: ID }],
    [{ days: 7, token: 'x'.repeat(43) }],
    [{ days: 7, tokenHash: 'ab'.repeat(32) }],
    [{ days: 7, releaseId: ID }],
    [{ days: 7, projectId: ID }],
    [{ days: 7, companyId: ID }],
    [{ days: 7, id: ID }],
    [{ days: 7, Days: 7 }],
  ])('refuses an unknown field instead of ignoring it: %j', (body) => {
    expect(fieldsOf(() => parseReviewLinkCreate(body))).toEqual([{ field: '(body)', code: 'unrecognized_keys' }]);
  });

  it('refuses a poisoned key sent as JSON (the strict shape sees it as an own key)', () => {
    const poisoned: unknown = JSON.parse('{"days":7,"__proto__":{"admin":true}}');
    expect(fieldsOf(() => parseReviewLinkCreate(poisoned))).toEqual([{ field: '(body)', code: 'unrecognized_keys' }]);
  });

  it.each([[null], ['text'], [''], [7], [0], [true], [[]], [[{ days: 7 }]]])('refuses the wrong kind of body %j', (body) => {
    expect(fieldsOf(() => parseReviewLinkCreate(body))).toEqual([{ field: '(body)', code: 'invalid_type' }]);
  });

  it('never repeats what was sent: the refusal holds fixed text, field names and codes only', () => {
    for (const body of [{ days: 7, token: 'SECRET-TOKEN-VALUE' }, { days: 'SECRET-DAYS-VALUE' }, { days: 99, note: 'SECRET-NOTE-VALUE' }]) {
      const error = refusal(() => parseReviewLinkCreate(body));
      const shown = JSON.stringify({ message: error.message, code: error.code, fields: error.fields });
      expect(shown).not.toMatch(/SECRET/);
    }
  });
});

describe('revoking a link', () => {
  it('takes no body at all: none, or an empty object', () => {
    expect(parseReviewLinkRevoke(undefined)).toBeUndefined();
    expect(parseReviewLinkRevoke({})).toBeUndefined();
  });

  it.each([
    [{ revokedBy: 'someone' }],
    [{ revokedById: ID }],
    [{ revoked_by_id: ID }],
    [{ userId: ID }],
    [{ revokedAt: '2030-01-01T00:00:00Z' }],
    [{ days: 7 }],
    [{ reason: 'because' }],
    [{ linkId: ID }],
  ])('refuses any field, in particular who revokes and when: %j', (body) => {
    expect(fieldsOf(() => parseReviewLinkRevoke(body))).toEqual([{ field: '(body)', code: 'unrecognized_keys' }]);
  });

  it.each([[null], ['text'], [7], [true], [[]]])('refuses the wrong kind of body %j', (body) => {
    expect(fieldsOf(() => parseReviewLinkRevoke(body))).toEqual([{ field: '(body)', code: 'invalid_type' }]);
  });
});

describe('the ids in the path', () => {
  it('accepts well-formed UUIDs in any letter case, for the project, the release and the link', () => {
    expect(parseReviewLinkReleasePath({ id: ID, releaseId: OTHER })).toEqual({ projectId: ID, releaseId: OTHER });
    expect(parseReviewLinkPath({ id: ID, releaseId: OTHER, linkId: ID })).toEqual({ projectId: ID, releaseId: OTHER, linkId: ID });
    expect(parseReviewLinkPath({ id: ID.toUpperCase(), releaseId: OTHER.toUpperCase(), linkId: ID.toUpperCase() })).toEqual({ projectId: ID.toUpperCase(), releaseId: OTHER.toUpperCase(), linkId: ID.toUpperCase() });
  });

  it('keeps only the three ids: any other parameter is left out of the answer', () => {
    expect(parseReviewLinkPath({ id: ID, releaseId: OTHER, linkId: ID, extra: 'x' })).toEqual({ projectId: ID, releaseId: OTHER, linkId: ID });
    expect(parseReviewLinkReleasePath({ id: ID, releaseId: OTHER, linkId: 'not-checked-here' })).toEqual({ projectId: ID, releaseId: OTHER });
  });

  const BAD: unknown[] = [
    undefined,
    null,
    5,
    true,
    {},
    [],
    [ID],
    '',
    ' ',
    'abc',
    'project-1',
    ID.replaceAll('-', ''),
    `${ID}a`,
    `${ID} `,
    ` ${ID}`,
    `${ID}\n`,
    `\n${ID}`,
    `${ID.slice(0, 35)}g`,
    `${ID.slice(0, 8)}_${ID.slice(9)}`,
    `${ID};select 1`,
    `${ID}/../${ID}`,
    `{${ID}}`,
    '00000000-0000-0000-0000-00000000000',
  ];

  it.each(BAD.map((value) => [value]))('answers 404 not_found for the project id %j', (value) => {
    const error = refusal(() => parseReviewLinkReleasePath({ id: value, releaseId: OTHER }));
    expect([error.status, error.code, error.message]).toEqual([404, 'not_found', 'Not found.']);
  });

  it.each(BAD.map((value) => [value]))('answers 404 not_found for the release id %j', (value) => {
    const error = refusal(() => parseReviewLinkReleasePath({ id: ID, releaseId: value }));
    expect([error.status, error.code, error.message]).toEqual([404, 'not_found', 'Not found.']);
  });

  it.each(BAD.map((value) => [value]))('answers 404 not_found for the link id %j', (value) => {
    const error = refusal(() => parseReviewLinkPath({ id: ID, releaseId: OTHER, linkId: value }));
    expect([error.status, error.code, error.message]).toEqual([404, 'not_found', 'Not found.']);
  });

  it('a missing id and a malformed one are indistinguishable, and so is every position', () => {
    const answers = [
      refusal(() => parseReviewLinkPath({ releaseId: OTHER, linkId: ID })),
      refusal(() => parseReviewLinkPath({ id: 'x', releaseId: OTHER, linkId: ID })),
      refusal(() => parseReviewLinkPath({ id: ID, releaseId: 'x', linkId: ID })),
      refusal(() => parseReviewLinkPath({ id: ID, releaseId: OTHER })),
      refusal(() => parseReviewLinkPath({ id: ID, releaseId: OTHER, linkId: 'x' })),
    ].map((error) => ({ status: error.status, code: error.code, message: error.message, fields: error.fields }));
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it.each([[undefined], [null], ['text'], [5], [[]], [{}]])('answers 404 when there are no usable parameters at all: %j', (params) => {
    expect(refusal(() => parseReviewLinkReleasePath(params)).status).toBe(404);
    expect(refusal(() => parseReviewLinkPath(params)).status).toBe(404);
  });

  it('never repeats the malformed id it was given', () => {
    const error = refusal(() => parseReviewLinkPath({ id: ID, releaseId: OTHER, linkId: 'SECRET-LINK-ID' }));
    expect(JSON.stringify({ message: error.message, code: error.code, fields: error.fields })).not.toMatch(/SECRET/);
  });
});
